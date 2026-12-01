import { inflateSync } from "node:zlib";
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream } from "pdf-lib";
import { PNG } from "pngjs";
import { PAGE } from "../specimen/config.js";

export interface PdfMetadata {
  title: string;
  subject: string;
  keywords: string[];
}

/**
 * Wrap the rasterised page in a one-page US Letter PDF. The PDF contains a
 * single image and no font resources, so the font file is never embedded.
 */
export async function pngToLetterPdf(png: Uint8Array, meta: PdfMetadata): Promise<Uint8Array> {
  return pngPagesToPdf([{ png, widthPt: PAGE.widthPt, heightPt: PAGE.heightPt }], { ...meta, creator: "handwritten-letters specimen generator" });
}

export interface PngPage {
  /** A lossless PNG of the whole page. */
  png: Uint8Array;
  /** Physical page size in PDF points (72 per inch). */
  widthPt: number;
  heightPt: number;
}

/**
 * One PDF page per PNG, in order. Each page box is the given physical size
 * and its only content is the image, drawn at the page origin at the full
 * page size (`w 0 0 h 0 0 cm /Im Do`). pdf-lib stores the pixels losslessly
 * (Flate) without resampling; no fonts or text are added.
 */
export async function pngPagesToPdf(
  pages: readonly PngPage[],
  meta: PdfMetadata & { creator?: string; date?: Date },
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(meta.title);
  pdf.setSubject(meta.subject);
  pdf.setKeywords(meta.keywords);
  pdf.setCreator(meta.creator ?? "handwritten-letters");
  pdf.setProducer("pdf-lib");
  if (meta.date) {
    pdf.setCreationDate(meta.date);
    pdf.setModificationDate(meta.date);
  }
  for (const p of pages) {
    const image = await pdf.embedPng(opaquePng(p.png));
    const page = pdf.addPage([p.widthPt, p.heightPt]);
    page.drawImage(image, { x: 0, y: 0, width: p.widthPt, height: p.heightPt });
    // pdf-lib starts every page with empty /Font and /ExtGState dictionaries; drop empty ones so
    // the page's resources list only what it uses (the image).
    const resources = page.node.Resources();
    if (resources) {
      for (const key of resources.keys()) {
        const value = pdf.context.lookup(resources.get(key));
        if (value instanceof PDFDict && value.keys().length === 0) resources.delete(key);
      }
    }
  }
  return pdf.save();
}

/**
 * Re-encode a PNG without its alpha channel when every pixel is opaque, so
 * each page is one RGB image (no soft mask). Lossless: pixels are copied.
 */
function opaquePng(png: Uint8Array): Uint8Array {
  const img = PNG.sync.read(Buffer.from(png));
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 255) return png;
  return PNG.sync.write(img, { colorType: 2, inputColorType: 6, inputHasAlpha: true });
}

export interface PdfInspection {
  pageCount: number;
  pageSizesPt: { width: number; height: number }[];
  fontObjects: string[];
  images: { width: number; height: number }[];
  keywords: string;
  title: string;
}

const FONT_TYPES = new Set(["/Font", "/FontDescriptor"]);
const FONT_FILE_KEYS = ["FontFile", "FontFile2", "FontFile3"];

/** Structural inspection used by tests and by the generator's self-check. */
export async function inspectPdf(bytes: Uint8Array): Promise<PdfInspection> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const fontObjects: string[] = [];
  const images: { width: number; height: number }[] = [];
  for (const [ref, obj] of pdf.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFStream ? obj.dict : undefined;
    if (!dict) continue;
    const type = dict.get(PDFName.of("Type"))?.toString();
    const subtype = dict.get(PDFName.of("Subtype"))?.toString();
    if ((type && FONT_TYPES.has(type)) || FONT_FILE_KEYS.some((k) => dict.has(PDFName.of(k)))) {
      fontObjects.push(`${ref.toString()} ${type ?? ""} ${dict.get(PDFName.of("BaseFont"))?.toString() ?? ""}`.trim());
    }
    if (obj instanceof PDFRawStream && subtype === "/Image") {
      const w = Number(dict.get(PDFName.of("Width"))?.toString());
      const h = Number(dict.get(PDFName.of("Height"))?.toString());
      images.push({ width: w, height: h });
    }
  }
  return {
    pageCount: pdf.getPageCount(),
    pageSizesPt: pdf.getPages().map((p) => p.getSize()),
    fontObjects,
    images,
    keywords: pdf.getKeywords() ?? "",
    title: pdf.getTitle() ?? "",
  };
}

/** One image XObject used on a page. */
export interface PageImage {
  name: string;
  width: number;
  height: number;
  filter: string;
  colorSpace: string;
  bitsPerComponent: number;
  hasSoftMask: boolean;
}

export interface PdfPageInspection {
  /** MediaBox. */
  box: { x: number; y: number; width: number; height: number };
  images: PageImage[];
  /** Resource categories on the page (/XObject, /Font, …). */
  resourceKinds: string[];
  /** Text-showing or text-state operators in the content stream (BT, Tj, TJ, Tf, …). */
  textOperators: string[];
  /** Every XObject drawn, with the transformation matrix in effect when drawn. */
  draws: { name: string; matrix: [number, number, number, number, number, number] }[];
  /** All content-stream operators, in order. */
  operators: string[];
}

const TEXT_OPS = new Set(["BT", "ET", "Tj", "TJ", "'", '"', "Tf", "Td", "TD", "Tm", "T*", "Tr", "Tc", "Tw", "Tz", "TL", "Ts", "d0", "d1"]);

/** Decode a stream's data (Flate etc.), as stored. */
function streamBytes(stream: PDFStream): Uint8Array {
  if (stream instanceof PDFRawStream) return decodePDFRawStream(stream).decode();
  return (stream as unknown as { getContents(): Uint8Array }).getContents();
}

function contentStreams(pdf: PDFDocument, contents: unknown): PDFStream[] {
  const resolve = (o: unknown) => (o instanceof PDFRef ? pdf.context.lookup(o) : o);
  const c = resolve(contents);
  if (c instanceof PDFStream) return [c];
  if (c instanceof PDFArray) return c.asArray().map(resolve).filter((x): x is PDFStream => x instanceof PDFStream);
  return [];
}

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];

/**
 * Page-by-page inspection of the actual PDF objects: page boxes, the image
 * XObjects in each page's resources, every operator in the content streams,
 * and where each image is drawn.
 */
export async function inspectPdfPages(bytes: Uint8Array): Promise<PdfPageInspection[]> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const lookup = (o: unknown) => (o instanceof PDFRef ? pdf.context.lookup(o) : o);
  return pdf.getPages().map((page) => {
    const mb = page.getMediaBox();
    const resources = lookup(page.node.Resources()) as PDFDict | undefined;
    const resourceKinds = resources ? resources.keys().map((k) => k.toString()) : [];
    const images: PageImage[] = [];
    const xobjects = resources ? (lookup(resources.get(PDFName.of("XObject"))) as PDFDict | undefined) : undefined;
    if (xobjects) {
      for (const key of xobjects.keys()) {
        const obj = lookup(xobjects.get(key));
        if (!(obj instanceof PDFStream)) continue;
        const d = obj.dict;
        if (d.get(PDFName.of("Subtype"))?.toString() !== "/Image") continue;
        images.push({
          name: key.toString(),
          width: Number(d.get(PDFName.of("Width"))?.toString()),
          height: Number(d.get(PDFName.of("Height"))?.toString()),
          filter: d.get(PDFName.of("Filter"))?.toString() ?? "",
          colorSpace: d.get(PDFName.of("ColorSpace"))?.toString() ?? "",
          bitsPerComponent: Number(d.get(PDFName.of("BitsPerComponent"))?.toString()),
          hasSoftMask: d.has(PDFName.of("SMask")),
        });
      }
    }
    const text = contentStreams(pdf, page.node.Contents())
      .map((s) => Buffer.from(streamBytes(s)).toString("latin1"))
      .join("\n");
    const tokens = text.match(/\/[^\s/\[\]()<>{}%]+|\((?:\\.|[^\\)])*\)|<[^>]*>|\[|\]|[^\s/\[\]()<>{}%]+/g) ?? [];
    const operators: string[] = [];
    const textOperators: string[] = [];
    const draws: PdfPageInspection["draws"] = [];
    let ctm: M = [1, 0, 0, 1, 0, 0];
    const stack: M[] = [];
    let operands: string[] = [];
    for (const t of tokens) {
      if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t) || t.startsWith("/") || t.startsWith("(") || t.startsWith("<") || t === "[" || t === "]") {
        operands.push(t);
        continue;
      }
      operators.push(t);
      if (TEXT_OPS.has(t)) textOperators.push(t);
      if (t === "q") stack.push(ctm);
      else if (t === "Q") ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      else if (t === "cm") ctm = mul(operands.slice(-6).map(Number) as M, ctm);
      else if (t === "Do") draws.push({ name: operands.at(-1) ?? "", matrix: ctm });
      operands = [];
    }
    return { box: mb, images, resourceKinds, textOperators, draws, operators };
  });
}

/**
 * Raw 8-bit RGB pixels of the image drawn on a page, as stored in the PDF
 * (Flate-decoded, no predictor; the form pdf-lib writes for PNG input).
 */
export async function pageImagePixels(bytes: Uint8Array, pageIndex: number): Promise<{ width: number; height: number; rgb: Buffer }> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const lookup = (o: unknown) => (o instanceof PDFRef ? pdf.context.lookup(o) : o);
  const page = pdf.getPage(pageIndex);
  const resources = lookup(page.node.Resources()) as PDFDict;
  const xobjects = lookup(resources.get(PDFName.of("XObject"))) as PDFDict;
  const stream = lookup(xobjects.get(xobjects.keys()[0]!)) as PDFRawStream;
  const d = stream.dict;
  const width = Number(d.get(PDFName.of("Width"))?.toString());
  const height = Number(d.get(PDFName.of("Height"))?.toString());
  if (d.get(PDFName.of("Filter"))?.toString() !== "/FlateDecode" || d.has(PDFName.of("DecodeParms"))) {
    throw new Error("Unexpected image encoding");
  }
  return { width, height, rgb: inflateSync(Buffer.from(stream.contents)) };
}
