/**
 * PDF export with the installed Olicana Rough face. These tests fail (rather
 * than skip) without the font.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";
import { PNG } from "pngjs";
import type { Browser } from "playwright";
import { exportLetterPdf, letterSnapshot, pdfProblems, PDF_DPI } from "../../src/letter/pdf-export.js";
import { renderLetterFile } from "../../src/letter/render-letter.js";
import { PX_PER_PT, type LetterSettingsInput } from "../../src/letter/settings.js";
import { launchChromium, openPage, waitForFonts } from "../../src/render/browser.js";
import { inspectPdfPages, pageImagePixels } from "../../src/render/pdf.js";
import { OLICANA_ROUGH } from "../../src/specimen/config.js";

const note = fileURLToPath(new URL("../fixtures/letter-sample.txt", import.meta.url));
const long = fileURLToPath(new URL("../fixtures/letter-long.txt", import.meta.url));

describe("letter PDF export with Olicana Rough", () => {
  let browser: Browser;
  before(async () => {
    browser = await launchChromium();
  });
  after(async () => {
    await browser?.close();
  });

  async function previewRgb(path: string, s: { page: { width: number; height: number } }) {
    const page = await openPage(browser, { width: s.page.width * PX_PER_PT, height: s.page.height * PX_PER_PT, scale: PDF_DPI / 96 });
    try {
      await page.goto(pathToFileURL(path).href, { waitUntil: "load" });
      await waitForFonts(page);
      const png = PNG.sync.read(await page.screenshot({ scale: "device", animations: "disabled" }));
      const rgb = Buffer.alloc(png.width * png.height * 3);
      for (let i = 0; i < png.width * png.height; i++) png.data.copy(rgb, i * 3, i * 4, i * 4 + 3);
      return rgb;
    } finally {
      await page.context().close();
    }
  }

  for (const [label, input, settings, minPages] of [
    ["a short note, Natural seed 3", note, { variation: { preset: "natural", seed: "3" } }, 1],
    ["a multi-page letter, zero variation", long, { variation: { preset: "zero" } }, 3],
    ["a multi-page letter, Natural seed 7", long, { variation: { preset: "natural", seed: "7" } }, 3],
  ] as const) {
    it(`exports ${label}: Olicana Rough drawn, 2550 × 3300 images on 612 × 792pt pages, matching the preview`, async () => {
      const dir = mkdtempSync(join(tmpdir(), "letter-pdf-"));
      const result = await renderLetterFile(input, join(dir, "letter.svg"), settings as LetterSettingsInput, { browser });
      assert.deepEqual(result.verification!.flatMap((v) => v.problems), []);
      assert.ok(result.paths.length >= minPages);
      const pdf = await exportLetterPdf(browser, letterSnapshot(result, result.source), join(dir, "letter.pdf"));
      for (const r of pdf.fonts) for (const f of r.fonts) assert.equal(f.postScriptName, OLICANA_ROUGH.postScriptName, r.text);
      const bytes = readFileSync(pdf.path);
      assert.deepEqual(await pdfProblems(bytes, { width: 612, height: 792 }, result.paths.length), []);
      assert.doesNotMatch(bytes.toString("latin1"), /\/Font\b|\/FontFile|\/FontDescriptor|\/BaseFont/);
      const pages = await inspectPdfPages(bytes);
      for (const [i, p] of pages.entries()) {
        assert.deepEqual([p.box.width, p.box.height, p.images[0]!.width, p.images[0]!.height], [612, 792, 2550, 3300]);
        const px = await pageImagePixels(bytes, i);
        const prev = await previewRgb(result.paths[i]!, result.letter.settings);
        let differing = 0;
        for (let k = 0; k < prev.length; k += 3) if (Math.abs(px.rgb[k]! - prev[k]!) + Math.abs(px.rgb[k + 1]! - prev[k + 1]!) + Math.abs(px.rgb[k + 2]! - prev[k + 2]!) > 24) differing++;
        assert.equal(differing, 0, `page ${i + 1} matches its SVG preview`);
      }
    });
  }
});
