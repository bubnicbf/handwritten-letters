/**
 * PDF export end to end in Chromium, with an installed stand-in face (these
 * tests do not need Olicana Rough; tests/browser/letter-pdf-olicana.test.ts
 * repeats the key checks with it).
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { wrapLetter } from "../../src/letter/layout.js";
import { ChromiumMeasurer } from "../../src/letter/measure-chromium.js";
import { paginate } from "../../src/letter/paginate.js";
import { exportLetterPdf, letterSnapshot, LetterPdfError, pdfProblems, PDF_DPI, type LetterSnapshot } from "../../src/letter/pdf-export.js";
import { renderLetterFile } from "../../src/letter/render-letter.js";
import { PX_PER_PT, resolveLetterSettings, type LetterSettingsInput } from "../../src/letter/settings.js";
import { renderPageSvg } from "../../src/letter/svg.js";
import { openPage } from "../../src/render/browser.js";
import { launchChromium } from "../../src/render/browser.js";
import { FontUnavailableError } from "../../src/render/font-check.js";
import { inspectPdfPages, pageImagePixels } from "../../src/render/pdf.js";
import { PNG } from "pngjs";
import { FakeMeasurer } from "../helpers/fake-measurer.js";
import { STAND_IN_FACES } from "../helpers/letter-render.js";

const MISSING = { fullName: "Olicana Rough Missing Test Face", postScriptName: "OlicanaRough-MissingTestFace" };
const note = fileURLToPath(new URL("../fixtures/letter-sample.txt", import.meta.url));
const long = fileURLToPath(new URL("../fixtures/letter-long.txt", import.meta.url));

/** Render the written SVG preview file at 300 dpi, independently of the exporter, as RGB. */
async function previewRgb(browser: Browser, path: string, s: { page: { width: number; height: number } }): Promise<Buffer> {
  const page = await openPage(browser, { width: s.page.width * PX_PER_PT, height: s.page.height * PX_PER_PT, scale: PDF_DPI / 96 });
  try {
    await page.goto(pathToFileURL(path).href, { waitUntil: "load" });
    await page.evaluate(async () => {
      await Promise.allSettled([...document.fonts].map((f) => f.load()));
      await document.fonts.ready;
    });
    const png = PNG.sync.read(await page.screenshot({ scale: "device", animations: "disabled" }));
    const rgb = Buffer.alloc(png.width * png.height * 3);
    for (let i = 0; i < png.width * png.height; i++) png.data.copy(rgb, i * 3, i * 4, i * 4 + 3);
    return rgb;
  } finally {
    await page.context().close();
  }
}
const differing = (a: Buffer, b: Buffer) => {
  let n = 0;
  for (let i = 0; i < a.length; i += 3) if (Math.max(Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!), Math.abs(a[i + 2]! - b[i + 2]!)) > 8) n++;
  return n;
};

describe("letter PDF export in Chromium (stand-in face)", () => {
  let browser: Browser;
  let face: (typeof STAND_IN_FACES)[number];
  const tmp = () => mkdtempSync(join(tmpdir(), "letter-pdf-"));

  before(async () => {
    browser = await launchChromium();
    for (const f of STAND_IN_FACES) {
      try {
        const m = await ChromiumMeasurer.open(browser, resolveLetterSettings({ face: f }));
        await m.close();
        face = f;
        break;
      } catch {
        // not installed here
      }
    }
    assert.ok(face, `none of the stand-in faces is installed: ${STAND_IN_FACES.map((f) => f.fullName).join(", ")}`);
  });
  after(async () => {
    await browser?.close();
  });

  async function exportBoth(input: string, settings: LetterSettingsInput) {
    const dir = tmp();
    const result = await renderLetterFile(input, join(dir, "letter.svg"), { ...settings, face }, { browser });
    assert.deepEqual(result.verification!.flatMap((v) => v.problems), []);
    const snap = letterSnapshot(result, result.source);
    const pdf = await exportLetterPdf(browser, snap, join(dir, "letter.pdf"));
    return { dir, result, snap, pdf, bytes: readFileSync(pdf.path) };
  }

  it("exports a one-page note as one 612 × 792pt page holding a 2550 × 3300 image at the origin at full size", async () => {
    const { result, pdf, bytes } = await exportBoth(note, { variation: { preset: "natural", seed: "5" } });
    assert.equal(result.paths.length, 1);
    assert.deepEqual([pdf.pages, pdf.pageSizePt, pdf.imageSizePx], [1, { width: 612, height: 792 }, { width: 2550, height: 3300 }]);
    const [page] = await inspectPdfPages(bytes);
    assert.deepEqual(page!.box, { x: 0, y: 0, width: 612, height: 792 });
    assert.deepEqual(page!.images.map((i) => [i.width, i.height, i.filter, i.hasSoftMask]), [[2550, 3300, "/FlateDecode", false]]);
    assert.deepEqual(page!.draws.map((d) => d.matrix), [[612, 0, 0, 792, 0, 0]]);
    assert.deepEqual(page!.resourceKinds, ["/XObject"]);
    assert.deepEqual(page!.textOperators, []);
    assert.deepEqual(await pdfProblems(bytes, { width: 612, height: 792 }, 1), []);
    // No font program or font name anywhere in the file.
    const raw = bytes.toString("latin1");
    assert.doesNotMatch(raw, /\/Font\b|\/FontFile|\/FontDescriptor|\/BaseFont|\/ToUnicode/);
    assert.doesNotMatch(raw, new RegExp(face.postScriptName));
    // The page image is the SVG preview, pixel for pixel.
    const px = await pageImagePixels(bytes, 0);
    assert.equal(differing(px.rgb, await previewRgb(browser, result.paths[0]!, result.letter.settings)), 0);
  });

  for (const [label, settings] of [
    ["Natural, seed 5", { variation: { preset: "natural", seed: "5" } }],
    ["zero variation", { variation: { preset: "zero" } }],
  ] as const) {
    it(`exports a multi-page letter (${label}) with the preview's pages, in order`, async () => {
      const { result, pdf, bytes } = await exportBoth(long, settings);
      assert.ok(result.paths.length >= 3);
      assert.equal(pdf.pages, result.paths.length);
      const pages = await inspectPdfPages(bytes);
      assert.equal(pages.length, result.paths.length);
      assert.deepEqual(await pdfProblems(bytes, result.letter.settings.page, result.paths.length), []);
      const previews = [];
      for (const p of result.paths) previews.push(await previewRgb(browser, p, result.letter.settings));
      for (let i = 0; i < pages.length; i++) {
        const px = await pageImagePixels(bytes, i);
        assert.equal(differing(px.rgb, previews[i]!), 0, `PDF page ${i + 1} matches preview page ${i + 1}`);
        for (let j = 0; j < previews.length; j++) if (j !== i) assert.ok(differing(px.rgb, previews[j]!) > 1000, `PDF page ${i + 1} is not preview page ${j + 1}`);
      }
    });
  }

  it("keeps Natural and zero-variation exports distinct, and a seed reproducible", async () => {
    const a = await exportBoth(note, { variation: { preset: "natural", seed: "5" } });
    const b = await exportBoth(note, { variation: { preset: "natural", seed: "5" } });
    const z = await exportBoth(note, { variation: { preset: "zero" } });
    const pa = await pageImagePixels(a.bytes, 0);
    assert.equal(differing(pa.rgb, (await pageImagePixels(b.bytes, 0)).rgb), 0, "same seed, same page image");
    assert.ok(differing(pa.rgb, (await pageImagePixels(z.bytes, 0)).rgb) > 1000);
  });

  it("captures a custom page size at 300 dpi", async () => {
    const { pdf, bytes } = await exportBoth(note, { page: { width: 432, height: 648 }, margins: { top: 36, right: 36, bottom: 36, left: 36 } });
    assert.deepEqual(pdf.imageSizePx, { width: 1800, height: 2700 });
    const [page] = await inspectPdfPages(bytes);
    assert.deepEqual([page!.box.width, page!.box.height, page!.images[0]!.width, page!.images[0]!.height], [432, 648, 1800, 2700]);
    assert.deepEqual(page!.draws[0]!.matrix, [432, 0, 0, 648, 0, 0]);
  });

  /** SVG pages laid out with a fake measurer, so they can name any face. */
  async function fakeSnapshot(text: string, settings: LetterSettingsInput): Promise<LetterSnapshot> {
    const letter = await wrapLetter(text, settings, new FakeMeasurer({ charWidth: 8 }));
    const { pages } = paginate(letter);
    const rendered = { letter, pages, notes: [], svgs: pages.map((p) => renderPageSvg(p, pages.length, letter.settings)), inkAudit: null as never };
    return letterSnapshot(rendered, { name: "fake.txt", text });
  }

  it("refuses to export when the installed face is missing, leaving an existing PDF unchanged", async () => {
    const dir = tmp();
    const dest = join(dir, "letter.pdf");
    writeFileSync(dest, "previous export");
    const snap = await fakeSnapshot("Dear Ada,\nA note.", { face: MISSING });
    await assert.rejects(exportLetterPdf(browser, snap, dest), (err: unknown) => {
      assert.ok(err instanceof FontUnavailableError, String(err));
      assert.match(err.message, /Olicana Rough Missing Test Face/);
      return true;
    });
    assert.equal(readFileSync(dest, "utf8"), "previous export");
    assert.deepEqual(readdirSync(dir), ["letter.pdf"]);
  });

  it("refuses to export a page where a character falls back to another font", async () => {
    const dir = tmp();
    const dest = join(dir, "letter.pdf");
    // U+0F00 TIBETAN SYLLABLE OM: not in any of the Latin stand-in faces.
    const snap = await fakeSnapshot("Dear Ada ༀ hello", { face });
    await assert.rejects(exportLetterPdf(browser, snap, dest), (err: unknown) => {
      assert.ok(err instanceof FontUnavailableError, String(err));
      assert.match(err.message, /page 1/);
      return true;
    });
    assert.equal(existsSync(dest), false);
    assert.deepEqual(readdirSync(dir), []);
  });

  it("reports a destination that cannot be written and writes nothing", async () => {
    const dir = tmp();
    writeFileSync(join(dir, "taken"), "a file, not a folder");
    const { snap } = await exportBoth(note, { variation: { preset: "zero" } });
    await assert.rejects(exportLetterPdf(browser, snap, join(dir, "taken", "letter.pdf")), (err: unknown) => {
      assert.ok(err instanceof LetterPdfError);
      assert.match(err.message, /Could not write .*taken\/letter\.pdf/);
      return true;
    });
    assert.deepEqual(readdirSync(dir), ["taken"]);
  });
});
