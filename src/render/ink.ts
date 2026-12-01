import { PNG } from "pngjs";
import type { Page } from "playwright";
import type { Box } from "./layout.js";

/** Bounding box of non-white pixels in a PNG, in CSS px (scale-corrected). */
export function inkBounds(png: Buffer, scale = 1, threshold = 245): Box | null {
  const img = PNG.sync.read(png);
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const a = img.data[i + 3]!;
      const lum = Math.min(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!);
      if (a > 0 && lum < threshold) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX / scale, y: minY / scale, width: (maxX - minX + 1) / scale, height: (maxY - minY + 1) / scale };
}

/** Count pixels that differ between two same-sized PNGs. */
export function pixelDifference(a: Buffer, b: Buffer, tolerance = 8): { changed: number; total: number } {
  const ia = PNG.sync.read(a);
  const ib = PNG.sync.read(b);
  if (ia.width !== ib.width || ia.height !== ib.height) {
    throw new Error(`Image sizes differ: ${ia.width}x${ia.height} vs ${ib.width}x${ib.height}`);
  }
  let changed = 0;
  for (let i = 0; i < ia.data.length; i += 4) {
    const d = Math.max(
      Math.abs(ia.data[i]! - ib.data[i]!),
      Math.abs(ia.data[i + 1]! - ib.data[i + 1]!),
      Math.abs(ia.data[i + 2]! - ib.data[i + 2]!),
      Math.abs(ia.data[i + 3]! - ib.data[i + 3]!),
    );
    if (d > tolerance) changed++;
  }
  return { changed, total: ia.width * ia.height };
}

/**
 * Ink extents of each specimen sample as drawn on the full page, found by
 * rendering the page with only that sample visible.
 */
export async function sampleInkBounds(page: Page): Promise<Map<string, Box | null>> {
  const ids = await page.$$eval("[data-specimen-text]", (els) => els.map((e) => (e as HTMLElement).dataset.case!));
  const result = new Map<string, Box | null>();
  const style = await page.addStyleTag({ content: "/* ink probe */" });
  try {
    for (const id of ids) {
      await style.evaluate(
        (el, caseId) => {
          el.textContent = `body * { visibility: hidden !important; } [data-case="${caseId}"], [data-case="${caseId}"] * { visibility: visible !important; }`;
        },
        id,
      );
      const png = await page.screenshot({ scale: "css", animations: "disabled" });
      result.set(id, inkBounds(png, 1));
    }
  } finally {
    await style.evaluate((el) => (el as Element).remove());
  }
  return result;
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
