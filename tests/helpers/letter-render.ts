import type { Page } from "playwright";
import { waitForFonts } from "../../src/render/browser.js";
import { PX_PER_PT, type LetterSettings } from "../../src/letter/settings.js";
import { letterCss, pageSvgOpen, wordElement } from "../../src/letter/svg.js";

/** Render an SVG page in Chromium at its physical size and screenshot it. */
export async function svgToPng(page: Page, svg: string, settings: LetterSettings): Promise<Buffer> {
  await page.setViewportSize({ width: Math.ceil(settings.page.width * PX_PER_PT), height: Math.ceil(settings.page.height * PX_PER_PT) });
  await page.goto("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), { waitUntil: "load" });
  await waitForFonts(page);
  await page.evaluate(() => document.querySelectorAll(".guides").forEach((g) => g.setAttribute("display", "none")));
  return page.screenshot({ animations: "disabled" });
}

/**
 * Reference rendering: the whole line as ONE text element (Chromium shapes it
 * as running text), on the same page geometry and stylesheet, at the given origin.
 */
export function referenceSvg(settings: LetterSettings, text: string, x: number, y: number): string {
  return pageSvgOpen(settings) + `<style>${letterCss(settings)}</style><rect width="100%" height="100%" fill="#ffffff"/>` + wordElement(text, null, x, y) + `</svg>`;
}

/** An installed font other than Olicana Rough, for checks that only need some real face. */
export const STAND_IN_FACES = [
  { fullName: "Helvetica", postScriptName: "Helvetica" },
  { fullName: "Arial", postScriptName: "ArialMT" },
  { fullName: "DejaVu Sans", postScriptName: "DejaVuSans" },
  { fullName: "Liberation Sans", postScriptName: "LiberationSans" },
];
