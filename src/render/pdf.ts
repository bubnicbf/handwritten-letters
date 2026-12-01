import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFStream } from "pdf-lib";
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
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(meta.title);
  pdf.setSubject(meta.subject);
  pdf.setKeywords(meta.keywords);
  pdf.setCreator("handwritten-letters specimen generator");
  pdf.setProducer("pdf-lib");
  const image = await pdf.embedPng(png);
  const page = pdf.addPage([PAGE.widthPt, PAGE.heightPt]);
  page.drawImage(image, { x: 0, y: 0, width: PAGE.widthPt, height: PAGE.heightPt });
  return pdf.save();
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
