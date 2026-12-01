import type { Page } from "playwright";
import { OLICANA_ROUGH, SAMPLE_STYLE, type InstalledFace } from "../specimen/config.js";
import { SPECIMEN_FAMILY } from "../specimen/html.js";
import { loadHtml } from "./browser.js";
import { verifyRenderedFace } from "./font-check.js";

export interface ProbeVariant {
  id: string;
  fontFeatureSettings: string;
}

/**
 * Render the same short text once per variant, each in an identical fixed box
 * (same size, position, colour and spacing), and return one PNG per variant.
 * Only `font-feature-settings` differs, so any pixel change is a shaping change.
 */
export async function renderProbe(
  page: Page,
  text: string,
  variants: readonly ProbeVariant[],
  face: InstalledFace = OLICANA_ROUGH,
  sizePt = 40,
): Promise<Map<string, Buffer>> {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const boxes = variants
    .map(
      (v) =>
        `<div class="probe" data-variant="${esc(v.id)}" data-case="probe-${esc(v.id)}" data-specimen-text style="font-feature-settings: ${esc(v.fontFeatureSettings)}"><span class="line" data-line="1">${esc(text)}</span></div>`,
    )
    .join("");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @font-face { font-family: "${SPECIMEN_FAMILY}"; src: local("${face.fullName}"), local("${face.postScriptName}"); font-display: block; }
    body { margin: 0; background: #fff; }
    .probe {
      font-family: "${SPECIMEN_FAMILY}"; font-size: ${sizePt}pt; line-height: 1.6; color: ${SAMPLE_STYLE.ink};
      width: 760px; height: ${Math.ceil(sizePt * 1.6 * 1.34) + 24}px; padding: 12px 20px; box-sizing: border-box;
      white-space: nowrap; overflow: hidden; font-kerning: normal; font-synthesis: none;
    }
  </style></head><body>${boxes}</body></html>`;
  await loadHtml(page, html);
  // Never compare pixels drawn by a fallback font.
  await verifyRenderedFace(page, face);
  const out = new Map<string, Buffer>();
  for (const v of variants) {
    const el = page.locator(`[data-variant="${v.id}"]`);
    out.set(v.id, await el.screenshot({ animations: "disabled" }));
  }
  return out;
}

/** Screenshot each specimen sample (same box size across rows) on a loaded specimen page. */
export async function sampleImages(
  page: Page,
  caseIds: readonly string[],
  face: InstalledFace = OLICANA_ROUGH,
): Promise<Map<string, Buffer>> {
  await verifyRenderedFace(page, face);
  const out = new Map<string, Buffer>();
  for (const id of caseIds) {
    out.set(id, await page.locator(`[data-case="${id}"]`).screenshot({ animations: "disabled" }));
  }
  return out;
}
