import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser } from "playwright";
import { launchChromium, openPage, waitForFonts } from "../render/browser.js";
import { verifyRenderedFace, type NodeFontReport } from "../render/font-check.js";
import { inkBounds } from "../render/ink.js";
import { auditInk, InkCollisionError, type InkAudit } from "./audit.js";
import { wrapLetter, type InkBox, type Measurer, type WrappedLetter } from "./layout.js";
import { ChromiumMeasurer } from "./measure-chromium.js";
import { paginate, type Page, type PaginationNote } from "./paginate.js";
import { contentBox, PX_PER_PT, resolveLetterSettings, type LetterSettingsInput } from "./settings.js";
import { LETTER_FAMILY, renderPageSvg, type SvgOptions } from "./svg.js";
import { decodeUtf8 } from "./text.js";

export interface RenderLetterOptions extends SvgOptions {
  browser?: Browser;
  /** Inject a measurer (tests); defaults to Chromium with the installed face. */
  measurer?: Measurer;
}

export interface RenderedLetter {
  letter: WrappedLetter;
  pages: Page[];
  notes: PaginationNote[];
  /** One complete SVG document per page, in order. */
  svgs: string[];
  /** Final ink check of the paginated geometry (margins, neighbours, adjacent lines). */
  inkAudit: InkAudit;
}

/** Text in, paginated SVG pages out, measured with the installed face in local Chromium. */
export async function renderLetter(
  text: string,
  settingsInput: LetterSettingsInput = {},
  options: RenderLetterOptions = {},
): Promise<RenderedLetter> {
  const settings = resolveLetterSettings(settingsInput);
  const build = async (measurer: Measurer) => {
    const letter = await wrapLetter(text, settings, measurer);
    const { pages, notes } = paginate(letter);
    const inkAudit = auditInk(pages, letter.settings);
    if (inkAudit.problems.length) throw new InkCollisionError(inkAudit);
    const svgs = pages.map((p) => renderPageSvg(p, pages.length, settings, options));
    return { letter, pages, notes, svgs, inkAudit };
  };
  if (options.measurer) return build(options.measurer);
  const browser = options.browser ?? (await launchChromium());
  try {
    const measurer = await ChromiumMeasurer.open(browser, settings);
    try {
      return await build(measurer);
    } finally {
      await measurer.close();
    }
  } finally {
    if (!options.browser) await browser.close();
  }
}

export interface PageVerification {
  path: string;
  fonts: NodeFontReport[];
  /** Ink of the whole page in points (guides hidden). */
  ink: InkBox | null;
  /** Rendered size of the page in CSS px (96 per inch). */
  cssSize: { width: number; height: number };
  wordCount: number;
  problems: string[];
}

/**
 * Open each SVG page file in Chromium, as a user would, and check: the page
 * renders at its physical size, the installed face drew every run, and all
 * visible ink stays inside the content area (the margins).
 */
export async function verifyLetterPages(browser: Browser, paths: readonly string[], rendered: RenderedLetter): Promise<PageVerification[]> {
  const s = rendered.letter.settings;
  const box = contentBox(s);
  const scale = 2;
  const results: PageVerification[] = [];
  for (const [i, path] of paths.entries()) {
    const page = await openPage(browser, { width: s.page.width * PX_PER_PT, height: s.page.height * PX_PER_PT, scale });
    try {
      await page.goto(pathToFileURL(resolve(path)).href, { waitUntil: "load" });
      await waitForFonts(page);
      const cssSize = await page.evaluate(() => {
        const r = document.documentElement.getBoundingClientRect();
        return { width: r.width, height: r.height };
      });
      const wordCount = await page.locator("text.word").count();
      const fonts = wordCount
        ? await verifyRenderedFace(page, s.face, { family: LETTER_FAMILY, selector: "text.word", what: "letter text" })
        : [];
      // Guides are not ink: hide them before measuring.
      await page.evaluate(() => document.querySelectorAll(".guides").forEach((g) => g.setAttribute("display", "none")));
      const png = await page.screenshot({ scale: "device", animations: "disabled" });
      const px = inkBounds(png, scale);
      const ink = px && {
        left: px.x / PX_PER_PT,
        right: (px.x + px.width) / PX_PER_PT,
        top: px.y / PX_PER_PT,
        bottom: (px.y + px.height) / PX_PER_PT,
      };
      const problems: string[] = [];
      const tol = 0.5;
      const expectW = s.page.width * PX_PER_PT;
      const expectH = s.page.height * PX_PER_PT;
      if (Math.abs(cssSize.width - expectW) > 0.01 || Math.abs(cssSize.height - expectH) > 0.01) {
        problems.push(`Page renders at ${cssSize.width}×${cssSize.height} CSS px, expected ${expectW}×${expectH}.`);
      }
      if (ink) {
        if (ink.left < box.left - tol) problems.push(`Ink crosses the left margin by ${(box.left - ink.left).toFixed(2)}pt.`);
        if (ink.right > box.right + tol) problems.push(`Ink crosses the right margin by ${(ink.right - box.right).toFixed(2)}pt.`);
        if (ink.top < box.top - tol) problems.push(`Ink crosses the top margin by ${(box.top - ink.top).toFixed(2)}pt.`);
        if (ink.bottom > box.bottom + tol) problems.push(`Ink crosses the bottom margin by ${(ink.bottom - box.bottom).toFixed(2)}pt.`);
      }
      const expected = rendered.pages[i]!.lines.reduce((n, l) => n + l.line.runs.length, 0);
      if (wordCount !== expected) problems.push(`SVG has ${wordCount} runs; the layout has ${expected}.`);
      results.push({ path, fonts, ink, cssSize, wordCount, problems: problems.map((p) => `page ${i + 1}: ${p}`) });
    } finally {
      await page.context().close();
    }
  }
  return results;
}

export interface LetterFileResult extends RenderedLetter {
  /** The text exactly as read for this layout (the editable draft), and its file name. */
  source: { name: string; text: string };
  paths: string[];
  removed: string[];
  verification?: PageVerification[];
}

export function defaultOutPath(inputPath: string): string {
  return join("output", "letters", `${basename(inputPath, extname(inputPath))}.svg`);
}

/**
 * Output names: a one-page letter is written to `<out>.svg`; a longer one to
 * `<out>-p01.svg`, `<out>-p02.svg`, … (two digits, more past 99 pages).
 */
export function pagePaths(outPath: string, pageCount: number): string[] {
  if (pageCount === 0) return [];
  if (pageCount === 1) return [outPath];
  const base = outPath.replace(/\.svg$/i, "");
  const width = Math.max(2, String(pageCount).length);
  return Array.from({ length: pageCount }, (_, i) => `${base}-p${String(i + 1).padStart(width, "0")}.svg`);
}

/** Numbered pages from an earlier, longer run of the same output name. */
async function stalePages(outPath: string, keep: readonly string[]): Promise<string[]> {
  const dir = dirname(outPath);
  const base = basename(outPath).replace(/\.svg$/i, "");
  const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-p\\d{2,}\\.svg$`);
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const keepNames = new Set(keep.map((p) => basename(p)));
  return names.filter((n) => pattern.test(n) && !keepNames.has(n)).map((n) => join(dir, n));
}

/**
 * Read a UTF-8 text file, lay it out, paginate it and write the SVG pages.
 * Nothing is written if layout fails (missing face, fallback glyphs, a
 * grapheme or line that cannot fit).
 */
export async function renderLetterFile(
  inputPath: string,
  outPath: string = defaultOutPath(inputPath),
  settingsInput: LetterSettingsInput = {},
  options: SvgOptions & { verify?: boolean; browser?: Browser } = {},
): Promise<LetterFileResult> {
  const text = decodeUtf8(await readFile(inputPath), inputPath);
  const browser = options.browser ?? (await launchChromium());
  try {
    const rendered = await renderLetter(text, settingsInput, { ...options, browser, title: options.title ?? basename(inputPath) });
    const paths = pagePaths(outPath, rendered.svgs.length);
    await mkdir(dirname(outPath), { recursive: true });
    for (const [i, p] of paths.entries()) await writeFile(p, rendered.svgs[i]!);
    const removed = await stalePages(outPath, paths);
    for (const p of removed) await rm(p);
    const verification = options.verify === false ? undefined : await verifyLetterPages(browser, paths, rendered);
    return { ...rendered, source: { name: basename(inputPath), text }, paths, removed, verification };
  } finally {
    if (!options.browser) await browser.close();
  }
}
