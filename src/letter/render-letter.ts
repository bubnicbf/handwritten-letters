import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser } from "playwright";
import { launchChromium, openPage, waitForFonts } from "../render/browser.js";
import { verifyRenderedFace, type NodeFontReport } from "../render/font-check.js";
import { inkBounds } from "../render/ink.js";
import { layoutLetter, type InkBox, type LetterLayout, type Measurer } from "./layout.js";
import { ChromiumMeasurer } from "./measure-chromium.js";
import { resolveLetterSettings, type LetterSettingsInput } from "./settings.js";
import { LETTER_FAMILY, renderLetterSvg, type SvgOptions } from "./svg.js";
import { decodeUtf8 } from "./text.js";

export interface RenderLetterOptions extends SvgOptions {
  browser?: Browser;
  /** Inject a measurer (tests); defaults to Chromium with the installed face. */
  measurer?: Measurer;
}

export interface RenderedLetter {
  layout: LetterLayout;
  svg: string;
}

/** Text in, SVG out, measured with the installed face in local Chromium. */
export async function renderLetter(
  text: string,
  settingsInput: LetterSettingsInput = {},
  options: RenderLetterOptions = {},
): Promise<RenderedLetter> {
  const settings = resolveLetterSettings(settingsInput);
  if (options.measurer) {
    const layout = await layoutLetter(text, settings, options.measurer);
    return { layout, svg: renderLetterSvg(layout, options) };
  }
  const browser = options.browser ?? (await launchChromium());
  try {
    const measurer = await ChromiumMeasurer.open(browser, settings);
    try {
      const layout = await layoutLetter(text, settings, measurer);
      return { layout, svg: renderLetterSvg(layout, options) };
    } finally {
      await measurer.close();
    }
  } finally {
    if (!options.browser) await browser.close();
  }
}

export interface SvgVerification {
  fonts: NodeFontReport[];
  /** Ink of the whole drawing in SVG px (guides hidden). */
  ink: InkBox | null;
  problems: string[];
  wordCount: number;
}

/**
 * Open the SVG file itself in Chromium (as a user would), confirm the
 * installed face drew every word, and check that the visible ink stays inside
 * the left and right margins and inside the canvas.
 */
export async function verifyLetterSvg(browser: Browser, svgPath: string, layout: LetterLayout): Promise<SvgVerification> {
  const scale = 2;
  const page = await openPage(browser, { width: layout.width, height: layout.height, scale });
  try {
    await page.goto(pathToFileURL(resolve(svgPath)).href, { waitUntil: "load" });
    await waitForFonts(page);
    const wordCount = await page.locator("text.word").count();
    const fonts = wordCount
      ? await verifyRenderedFace(page, layout.settings.face, { family: LETTER_FAMILY, selector: "text.word", what: "letter text" })
      : [];
    // Guides are not ink: hide them before measuring.
    await page.evaluate(() => document.querySelectorAll(".guides").forEach((g) => g.setAttribute("display", "none")));
    const png = await page.screenshot({ scale: "device", animations: "disabled" });
    const box = inkBounds(png, scale);
    const ink = box && { left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height };
    const problems: string[] = [];
    const s = layout.settings;
    const tol = 0.5;
    if (ink) {
      if (ink.left < s.margins.left - tol) problems.push(`Ink crosses the left margin by ${(s.margins.left - ink.left).toFixed(1)}px.`);
      const right = s.margins.left + s.contentWidth;
      if (ink.right > right + tol) problems.push(`Ink crosses the right margin by ${(ink.right - right).toFixed(1)}px.`);
      if (ink.top <= 0 || ink.bottom >= layout.height) problems.push("Ink touches the top or bottom edge of the SVG.");
    }
    const expected = layout.lines.reduce((n, l) => n + l.words.length, 0);
    if (wordCount !== expected) problems.push(`SVG has ${wordCount} words; the layout has ${expected}.`);
    return { fonts, ink, problems, wordCount };
  } finally {
    await page.context().close();
  }
}

export interface LetterFileResult extends RenderedLetter {
  outPath: string;
  verification?: SvgVerification;
}

export function defaultOutPath(inputPath: string): string {
  return join("output", "letters", `${basename(inputPath, extname(inputPath))}.svg`);
}

/** Read a UTF-8 text file, lay it out, write the SVG and (optionally) verify it. */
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
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, rendered.svg);
    const verification = options.verify === false ? undefined : await verifyLetterSvg(browser, outPath, rendered.layout);
    return { ...rendered, outPath, verification };
  } finally {
    if (!options.browser) await browser.close();
  }
}
