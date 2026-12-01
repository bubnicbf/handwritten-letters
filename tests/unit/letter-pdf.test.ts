import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { PNG } from "pngjs";
import {
  buildLetterPdf,
  letterSnapshot,
  LetterPdfError,
  pdfProblems,
  rasterSize,
  writeFileAtomically,
  type LetterSnapshot,
  type RasterPage,
} from "../../src/letter/pdf-export.js";
import { renderLetter } from "../../src/letter/render-letter.js";
import { resolveLetterSettings } from "../../src/letter/settings.js";
import { inspectPdf, inspectPdfPages, pageImagePixels, pngPagesToPdf } from "../../src/render/pdf.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

/** An opaque test page: a flat colour with a black marker block whose position encodes the page number. */
function pagePng(width: number, height: number, n: number): Buffer {
  const png = new PNG({ width, height });
  const shade = [[250, 240, 230], [230, 250, 240], [240, 230, 250], [255, 255, 255]][n % 4]!;
  for (let i = 0; i < width * height; i++) png.data.set([...shade, 255], i * 4);
  const s = Math.max(4, Math.floor(width / 20));
  for (let y = s; y < 2 * s; y++) for (let x = n * s; x < (n + 1) * s; x++) png.data.set([0, 0, 0, 255], (y * width + x) * 4);
  return PNG.sync.write(png);
}
const rgbOf = (png: Buffer) => {
  const img = PNG.sync.read(png);
  const rgb = Buffer.alloc(img.width * img.height * 3);
  for (let i = 0; i < img.width * img.height; i++) img.data.copy(rgb, i * 3, i * 4, i * 4 + 3);
  return rgb;
};
const meta = { title: "t", subject: "s", keywords: [] };

describe("PDF page geometry", () => {
  it("derives the raster size from the page's physical size at 300 dpi", () => {
    assert.deepEqual(rasterSize({ width: 612, height: 792 }), { width: 2550, height: 3300 });
    assert.deepEqual(rasterSize({ width: 612, height: 1008 }), { width: 2550, height: 4200 }); // US Legal
    assert.deepEqual(rasterSize({ width: 595.276, height: 841.89 }), { width: 2480, height: 3508 }); // A4
  });

  it("puts a 2550 × 3300 image on a 612 × 792pt page, at the origin and full size, losslessly", async () => {
    const png = pagePng(2550, 3300, 1);
    const bytes = await pngPagesToPdf([{ png, widthPt: 612, heightPt: 792 }], meta);
    const [page] = await inspectPdfPages(bytes);
    assert.deepEqual(page!.box, { x: 0, y: 0, width: 612, height: 792 });
    assert.equal(page!.images.length, 1);
    const img = page!.images[0]!;
    assert.deepEqual([img.width, img.height, img.filter, img.colorSpace, img.bitsPerComponent, img.hasSoftMask], [2550, 3300, "/FlateDecode", "/DeviceRGB", 8, false]);
    assert.deepEqual(page!.draws, [{ name: img.name, matrix: [612, 0, 0, 792, 0, 0] }]);
    assert.deepEqual(page!.textOperators, []);
    assert.deepEqual(page!.resourceKinds.filter((k) => k !== "/ProcSet"), ["/XObject"]);
    const px = await pageImagePixels(bytes, 0);
    assert.ok(px.rgb.equals(rgbOf(png)), "pixels are stored unchanged");
    assert.deepEqual(await pdfProblems(bytes, { width: 612, height: 792 }, 1), []);
  });

  it("keeps the page order and a distinct image on each page", async () => {
    const pngs = [0, 1, 2].map((n) => pagePng(300, 400, n));
    const bytes = await pngPagesToPdf(pngs.map((png) => ({ png, widthPt: 72, heightPt: 96 })), meta);
    assert.equal((await inspectPdfPages(bytes)).length, 3);
    for (const [i, png] of pngs.entries()) {
      const px = await pageImagePixels(bytes, i);
      assert.ok(px.rgb.equals(rgbOf(png)), `page ${i + 1} holds image ${i + 1}`);
      for (const [j, other] of pngs.entries()) if (j !== i) assert.ok(!px.rgb.equals(rgbOf(other)));
    }
  });

  it("keeps a configured page size other than US Letter", async () => {
    const a4 = { width: 595.276, height: 841.89 };
    const { width, height } = rasterSize(a4);
    const bytes = await pngPagesToPdf([{ png: pagePng(width, height, 0), widthPt: a4.width, heightPt: a4.height }], meta);
    const [page] = await inspectPdfPages(bytes);
    assert.ok(Math.abs(page!.box.width - a4.width) < 1e-3 && Math.abs(page!.box.height - a4.height) < 1e-3);
    assert.deepEqual(await pdfProblems(bytes, a4, 1), []);
  });

  it("reports fonts, a text layer, a second image or a scaled image as problems", async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([612, 792]);
    const image = await pdf.embedPng(pagePng(2550, 3300, 0));
    page.drawImage(image, { x: 0, y: 0, width: 306, height: 396 });
    page.drawImage(image, { x: 306, y: 0, width: 306, height: 396 });
    page.drawText("hidden", { x: 10, y: 10, size: 1, font: await pdf.embedFont(StandardFonts.Helvetica), opacity: 0 });
    const problems = (await pdfProblems(await pdf.save(), { width: 612, height: 792 }, 1)).join("\n");
    assert.match(problems, /font objects present/);
    assert.match(problems, /text operators BT/);
    assert.match(problems, /has resources/);
    assert.match(problems, /does not draw its image once at the origin at full page size/);
    assert.ok((await inspectPdf(await pdf.save())).fontObjects.length > 0);
  });
});

describe("export snapshot and metadata", () => {
  it("freezes the text hash, settings, seed and SVG pages of one export", async () => {
    const text = "Dear Ada,\n\nA short note.\n\nLove,\nGran";
    const r = await renderLetter(text, { variation: { preset: "natural", seed: "11" } }, { measurer: new FakeMeasurer({ charWidth: 8 }) });
    const snap = letterSnapshot(r, { name: "note.txt", text });
    assert.ok(Object.isFrozen(snap) && Object.isFrozen(snap.settings) && Object.isFrozen(snap.settings.variation) && Object.isFrozen(snap.svgs));
    assert.throws(() => ((snap.settings.variation as { seed: string }).seed = "12"), TypeError);
    assert.deepEqual([...snap.svgs], r.svgs);
    // The snapshot is a copy: later changes to the rendered result do not reach it.
    r.svgs[0] = "<svg/>";
    assert.notEqual(snap.svgs[0], "<svg/>");
    assert.equal(snap.sourceSha256, letterSnapshot(r, { name: "note.txt", text }).sourceSha256);
    assert.notEqual(snap.sourceSha256, letterSnapshot(r, { name: "note.txt", text: text + "!" }).sourceSha256);
    assert.deepEqual(snap.runsPerPage, r.pages.map((p) => p.lines.reduce((n, l) => n + l.line.runs.length, 0)));
  });

  it("records the source, variation and seed in the PDF and checks the assembled file", async () => {
    const settings = resolveLetterSettings({ page: { width: 72, height: 96 }, margins: { top: 0, right: 0, bottom: 0, left: 0 }, variation: { preset: "natural", seed: "lighthouse" } });
    const snap: LetterSnapshot = { sourceName: "a.txt", sourceSha256: "ab", settings, settingsSha256: "cd", svgs: ["", ""], runsPerPage: [0, 0] };
    const pages: RasterPage[] = [0, 1].map((n) => ({ png: pagePng(300, 400, n), width: 300, height: 400, fonts: [], ink: null }));
    const bytes = await buildLetterPdf(snap, pages, new Date(0));
    const info = await inspectPdf(bytes);
    for (const k of ["source=a.txt", "source-sha256=ab", "variation=natural", "seed=lighthouse", "settings-sha256=cd", "pages=2", "dpi=300"]) assert.ok(info.keywords.includes(k), k);
    assert.equal(info.pageCount, 2);
    // A page image of the wrong size is caught before anything could be written.
    const wrong = [{ ...pages[0]!, png: pagePng(301, 400, 0) }];
    await assert.rejects(buildLetterPdf({ ...snap, svgs: [""], runsPerPage: [0] }, wrong), LetterPdfError);
  });
});

describe("writing the PDF", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "letter-pdf-"));
  const real = { mkdir, writeFile, rename, rm };

  it("replaces the destination only with a complete file", async () => {
    const dir = tmp();
    const dest = join(dir, "letter.pdf");
    writeFileSync(dest, "old");
    await writeFileAtomically(dest, new Uint8Array([1, 2, 3]));
    assert.deepEqual([...readFileSync(dest)], [1, 2, 3]);
    assert.deepEqual(readdirSync(dir), ["letter.pdf"]);
  });

  it("leaves an existing PDF intact and no partial file when writing fails", async () => {
    for (const fail of ["writeFile", "rename"] as const) {
      const dir = tmp();
      const dest = join(dir, "letter.pdf");
      writeFileSync(dest, "old");
      const fs = {
        ...real,
        [fail]: async (...args: unknown[]) => {
          if (fail === "writeFile") await writeFile(args[0] as string, "partial"); // a write that dies halfway
          throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
        },
      };
      await assert.rejects(writeFileAtomically(dest, new Uint8Array([1]), fs), (err: unknown) => {
        assert.ok(err instanceof LetterPdfError);
        assert.match(err.message, /Could not write .*letter\.pdf: ENOSPC: no space left on device\. Any existing file there was left unchanged\./);
        return true;
      });
      assert.equal(readFileSync(dest, "utf8"), "old", fail);
      assert.deepEqual(readdirSync(dir), ["letter.pdf"], `${fail}: no temporary file left`);
    }
  });

  it("explains a destination that cannot be created", async () => {
    const dir = tmp();
    writeFileSync(join(dir, "not-a-folder"), "x");
    const dest = join(dir, "not-a-folder", "letter.pdf");
    await assert.rejects(writeFileAtomically(dest, new Uint8Array([1])), /Could not write .*not-a-folder\/letter\.pdf: .*(EEXIST|ENOTDIR)/);
    assert.equal(existsSync(dest), false);
  });
});
