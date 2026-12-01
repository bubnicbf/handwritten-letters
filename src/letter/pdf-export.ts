import { createHash, randomBytes } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Browser } from "playwright";
import { openPage, waitForFonts } from "../render/browser.js";
import { verifyRenderedFace, type NodeFontReport } from "../render/font-check.js";
import { inkBounds } from "../render/ink.js";
import { inspectPdf, inspectPdfPages, pngPagesToPdf } from "../render/pdf.js";
import type { RenderedLetter } from "./render-letter.js";
import { contentBox, PX_PER_PT, type LetterSettings, type PageSize } from "./settings.js";
import { LETTER_FAMILY } from "./svg.js";

/**
 * Print-ready PDF export.
 *
 * The PDF holds one static, lossless 300 dpi image per page: the same SVG
 * pages the preview shows, drawn by Chromium with the installed Olicana
 * Rough face. The font is never embedded and there is no text layer (G-Type
 * desktop licence §4.3 allows fonts converted to bitmap images inside PDFs;
 * embedding the font itself, §4.1, has separate conditions). The source text
 * file stays the editable draft.
 */

export const PDF_DPI = 300;

/** Pixel size of a page rasterised at `dpi`, from its physical size in points. */
export function rasterSize(page: PageSize, dpi = PDF_DPI): { width: number; height: number } {
  return { width: Math.round((page.width * dpi) / 72), height: Math.round((page.height * dpi) / 72) };
}

/**
 * Everything one export is made from, captured together and frozen: the
 * source text's hash, the resolved settings (seed included) and the exact SVG
 * page documents the preview was written from. Rasterising reads only this,
 * so an edit to the text file or settings during an export cannot mix drafts.
 */
export interface LetterSnapshot {
  readonly sourceName: string;
  readonly sourceSha256: string;
  readonly settings: LetterSettings;
  readonly settingsSha256: string;
  readonly svgs: readonly string[];
  /** Text runs per page, from the layout (checked against each rendered page). */
  readonly runsPerPage: readonly number[];
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

export function letterSnapshot(rendered: RenderedLetter, source: { name: string; text: string }): LetterSnapshot {
  const settings = deepFreeze(structuredClone(rendered.letter.settings));
  return deepFreeze({
    sourceName: source.name,
    sourceSha256: sha256(source.text),
    settings,
    settingsSha256: sha256(JSON.stringify(settings)),
    svgs: [...rendered.svgs],
    runsPerPage: rendered.pages.map((p) => p.lines.reduce((n, l) => n + l.line.runs.length, 0)),
  });
}

export class LetterPdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LetterPdfError";
  }
}

export interface RasterPage {
  png: Buffer;
  width: number;
  height: number;
  fonts: NodeFontReport[];
  /** Ink bounds on the page, in points, from the 300 dpi capture. */
  ink: { left: number; right: number; top: number; bottom: number } | null;
}

/**
 * Rasterise every page of the snapshot at 300 dpi, after the installed face
 * has loaded and Chromium confirms every word was drawn with it. Each capture
 * is the whole page, margins included, at exactly the page's physical size.
 * Throws FontUnavailableError or LetterPdfError; returns only when every page
 * passed.
 */
export async function rasterizeLetterPages(browser: Browser, snap: LetterSnapshot): Promise<RasterPage[]> {
  const s = snap.settings;
  const css = { width: s.page.width * PX_PER_PT, height: s.page.height * PX_PER_PT };
  const scale = PDF_DPI / 96;
  const expected = rasterSize(s.page);
  const box = contentBox(s);
  const out: RasterPage[] = [];
  for (const [i, svg] of snap.svgs.entries()) {
    const page = await openPage(browser, { ...css, scale });
    try {
      await page.goto("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), { waitUntil: "load" });
      await waitForFonts(page);
      const wordCount = await page.locator("text.word").count();
      // Throws FontUnavailableError if any word was drawn with another font.
      const fonts = wordCount
        ? await verifyRenderedFace(page, s.face, { family: LETTER_FAMILY, selector: "text.word", what: `letter text on page ${i + 1}` })
        : [];
      const problems: string[] = [];
      if (wordCount !== snap.runsPerPage[i]) problems.push(`the page has ${wordCount} text runs; the layout has ${snap.runsPerPage[i]}`);
      const rendered = await page.evaluate(() => {
        const r = document.documentElement.getBoundingClientRect();
        return { width: r.width, height: r.height };
      });
      if (Math.abs(rendered.width - css.width) > 0.01 || Math.abs(rendered.height - css.height) > 0.01) {
        problems.push(`the page renders at ${rendered.width}×${rendered.height} CSS px, expected ${css.width}×${css.height}`);
      }
      const clip = { x: 0, y: 0, width: css.width, height: css.height };
      const png = await page.screenshot({ type: "png", scale: "device", clip, animations: "disabled" });
      const width = png.readUInt32BE(16);
      const height = png.readUInt32BE(20);
      if (width !== expected.width || height !== expected.height) {
        problems.push(`the capture is ${width}×${height} px, expected ${expected.width}×${expected.height} at ${PDF_DPI} dpi`);
      }
      // Margin check on the captured pixels (guides, if drawn, are not ink).
      let inkPng = png;
      if (await page.locator(".guides").count()) {
        await page.evaluate(() => document.querySelectorAll(".guides").forEach((g) => g.setAttribute("display", "none")));
        inkPng = await page.screenshot({ type: "png", scale: "device", clip, animations: "disabled" });
      }
      const px = inkBounds(inkPng, scale);
      const ink = px && {
        left: px.x / PX_PER_PT,
        right: (px.x + px.width) / PX_PER_PT,
        top: px.y / PX_PER_PT,
        bottom: (px.y + px.height) / PX_PER_PT,
      };
      const tol = 0.5;
      if (ink) {
        if (ink.left < box.left - tol) problems.push(`ink crosses the left margin by ${(box.left - ink.left).toFixed(2)}pt`);
        if (ink.right > box.right + tol) problems.push(`ink crosses the right margin by ${(ink.right - box.right).toFixed(2)}pt`);
        if (ink.top < box.top - tol) problems.push(`ink crosses the top margin by ${(box.top - ink.top).toFixed(2)}pt`);
        if (ink.bottom > box.bottom + tol) problems.push(`ink crosses the bottom margin by ${(ink.bottom - box.bottom).toFixed(2)}pt`);
      }
      if (problems.length) throw new LetterPdfError(`Page ${i + 1} failed the export check: ${problems.join("; ")}.`);
      out.push({ png, width, height, fonts, ink });
    } finally {
      await page.context().close();
    }
  }
  return out;
}

export function defaultPdfPath(svgOutPath: string): string {
  return svgOutPath.replace(/\.svg$/i, "") + ".pdf";
}

/** Assemble the page images into one PDF and check the result's actual objects. */
export async function buildLetterPdf(snap: LetterSnapshot, pages: readonly RasterPage[], date = new Date()): Promise<Uint8Array> {
  const s = snap.settings;
  const v = s.variation;
  const bytes = await pngPagesToPdf(
    pages.map((p) => ({ png: p.png, widthPt: s.page.width, heightPt: s.page.height })),
    {
      title: `${snap.sourceName} — handwritten letter`,
      subject:
        `${pages.length} page${pages.length === 1 ? "" : "s"} of static ${PDF_DPI} dpi images of a letter set in ${s.face.fullName}. ` +
        `No font is embedded and there is no text layer; revise ${snap.sourceName} and export again.`,
      keywords: [
        `source=${snap.sourceName}`,
        `source-sha256=${snap.sourceSha256}`,
        `variation=${v.preset}`,
        ...(v.preset === "zero" ? [] : [`seed=${v.seed}`]),
        `settings-sha256=${snap.settingsSha256}`,
        `pages=${pages.length}`,
        `dpi=${PDF_DPI}`,
      ],
      creator: "handwritten-letters letter export",
      date,
    },
  );
  const problems = await pdfProblems(bytes, s.page, pages.length);
  if (problems.length) throw new LetterPdfError(`The assembled PDF failed its check: ${problems.join("; ")}.`);
  return bytes;
}

/** What a letter PDF must be: N pages of the given size, each exactly one full-page lossless image, no fonts, no text. */
export async function pdfProblems(bytes: Uint8Array, size: PageSize, pageCount: number): Promise<string[]> {
  const problems: string[] = [];
  const expected = rasterSize(size);
  const pages = await inspectPdfPages(bytes);
  const fonts = (await inspectPdf(bytes)).fontObjects;
  if (fonts.length) problems.push(`font objects present: ${fonts.join(", ")}`);
  if (pages.length !== pageCount) problems.push(`${pages.length} pages, expected ${pageCount}`);
  for (const [i, p] of pages.entries()) {
    const n = `page ${i + 1}`;
    if (p.box.x !== 0 || p.box.y !== 0 || Math.abs(p.box.width - size.width) > 1e-6 || Math.abs(p.box.height - size.height) > 1e-6) {
      problems.push(`${n} box is ${p.box.width}×${p.box.height}pt at (${p.box.x}, ${p.box.y})`);
    }
    if (p.resourceKinds.some((k) => k !== "/XObject" && k !== "/ProcSet")) problems.push(`${n} has resources ${p.resourceKinds.join(", ")}`);
    if (p.textOperators.length) problems.push(`${n} has text operators ${p.textOperators.join(" ")}`);
    if (p.images.length !== 1) problems.push(`${n} has ${p.images.length} images`);
    const img = p.images[0];
    if (img && (img.width !== expected.width || img.height !== expected.height)) problems.push(`${n} image is ${img.width}×${img.height} px`);
    if (img && (img.filter !== "/FlateDecode" || img.hasSoftMask)) problems.push(`${n} image is stored as ${img.filter || "raw"}${img.hasSoftMask ? " with a soft mask" : ""}`);
    const full = [size.width, 0, 0, size.height, 0, 0];
    if (p.draws.length !== 1 || p.draws[0]!.matrix.some((m, k) => Math.abs(m - full[k]!) > 1e-6)) {
      problems.push(`${n} does not draw its image once at the origin at full page size (${JSON.stringify(p.draws)})`);
    }
  }
  return problems;
}

export interface FileOps {
  mkdir: typeof mkdir;
  writeFile: typeof writeFile;
  rename: typeof rename;
  rm: typeof rm;
}
const realFs: FileOps = { mkdir, writeFile, rename, rm };

/**
 * Write `bytes` to `path` without ever exposing a partial file: write a
 * temporary file beside it, then rename over the destination. On failure the
 * temporary file is removed and an existing destination is left unchanged.
 */
export async function writeFileAtomically(path: string, bytes: Uint8Array, fs: FileOps = realFs): Promise<void> {
  const dir = dirname(path);
  const tmp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(tmp, bytes);
    await fs.rename(tmp, path);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw new LetterPdfError(`Could not write ${path}: ${(err as Error).message}. Any existing file there was left unchanged.`);
  }
}

export interface LetterPdfResult {
  path: string;
  pages: number;
  pageSizePt: PageSize;
  imageSizePx: { width: number; height: number };
  bytes: number;
  fonts: NodeFontReport[];
}

/**
 * Rasterise, assemble, check and only then write the PDF. Nothing is written
 * if any page fails (missing face, fallback font, size or margin check) or
 * the assembled PDF fails its own inspection.
 */
export async function exportLetterPdf(
  browser: Browser,
  snap: LetterSnapshot,
  outPath: string,
  options: { date?: Date; fs?: FileOps } = {},
): Promise<LetterPdfResult> {
  if (snap.svgs.length === 0) throw new LetterPdfError("The letter has no pages; no PDF was written.");
  const pages = await rasterizeLetterPages(browser, snap);
  const bytes = await buildLetterPdf(snap, pages, options.date);
  await writeFileAtomically(outPath, bytes, options.fs);
  return {
    path: outPath,
    pages: pages.length,
    pageSizePt: { ...snap.settings.page },
    imageSizePx: rasterSize(snap.settings.page),
    bytes: bytes.length,
    fonts: pages.flatMap((p) => p.fonts),
  };
}
