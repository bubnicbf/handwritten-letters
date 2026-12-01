import type { Page } from "playwright";
import { waitForFonts } from "../../src/render/browser.js";
import type { LetterSettings } from "../../src/letter/settings.js";
import { letterCss, wordElement } from "../../src/letter/svg.js";

/** Render an SVG document in Chromium and screenshot it at its own size. */
export async function svgToPng(page: Page, svg: string, width: number, height: number): Promise<Buffer> {
  await page.setViewportSize({ width: Math.ceil(width), height: Math.ceil(height) });
  await page.goto("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), { waitUntil: "load" });
  await waitForFonts(page);
  await page.evaluate(() => document.querySelectorAll(".guides").forEach((g) => g.setAttribute("display", "none")));
  return page.screenshot({ animations: "disabled" });
}

/**
 * Reference rendering: the whole line as ONE text element (Chromium shapes it
 * as running text), using the letter stylesheet, at the given origin.
 */
export function referenceSvg(settings: LetterSettings, text: string, x: number, y: number, width: number, height: number): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<style>${letterCss(settings)}</style><rect width="100%" height="100%" fill="#ffffff"/>` +
    wordElement(text, null, x, y) +
    `</svg>`
  );
}
