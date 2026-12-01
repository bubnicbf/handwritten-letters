/**
 * These tests need Olicana Rough installed on this machine. They fail (rather
 * than skip) without it, so a fallback font can never pass for the specimen.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { launchChromium, loadHtml, openLetterPage } from "../../src/render/browser.js";
import { verifyRenderedFace } from "../../src/render/font-check.js";
import { pixelDifference } from "../../src/render/ink.js";
import { SHARED_STYLE_PROPS, layoutProblems, measureLayout } from "../../src/render/layout.js";
import { inspectPdf } from "../../src/render/pdf.js";
import { renderProbe, sampleImages } from "../../src/render/shaping.js";
import { OLICANA_ROUGH, PAGE, PRINT_DPI } from "../../src/specimen/config.js";
import {
  COMPARISON_CASES,
  CONTROLLED_BASELINE,
  SWASH_CASES,
  featureSettingsCss,
  type FeatureState,
} from "../../src/specimen/features.js";
import { generateSpecimen } from "../../src/specimen/generate.js";
import { buildSpecimenHtml } from "../../src/specimen/html.js";
import { COMPARISON_LINES, FEATURE_PROBES } from "../../src/specimen/sample-text.js";
import { readFile } from "node:fs/promises";

/** A real shaping change moves far more than antialiasing noise. */
const MIN_CHANGED_PIXELS = 40;

const css = (f: Partial<FeatureState>) => featureSettingsCss({ ...CONTROLLED_BASELINE, ...f });

describe("Olicana Rough in Chromium", () => {
  let browser: Browser;
  let page: Page;

  before(async () => {
    browser = await launchChromium();
    page = await openLetterPage(browser, 2);
    await loadHtml(page, buildSpecimenHtml());
    // Gate the whole suite: with a fallback font every test below must fail.
    await verifyRenderedFace(page, OLICANA_ROUGH);
  });
  after(async () => {
    await browser?.close();
  });

  it("Chromium draws every specimen line with the installed Olicana Rough face", async () => {
    const report = await verifyRenderedFace(page, OLICANA_ROUGH);
    assert.equal(report.length, COMPARISON_CASES.length * COMPARISON_LINES.length + SWASH_CASES.length);
    for (const r of report) {
      assert.ok(r.fonts.length > 0, `${r.caseId} line ${r.line} has no fonts`);
      for (const f of r.fonts) {
        // Chromium reports the family ("Olicana") plus the face's PostScript
        // name; the PostScript name is what pins down the Rough face.
        assert.equal(f.postScriptName, OLICANA_ROUGH.postScriptName, `${r.caseId} line ${r.line}`);
        assert.match(f.familyName, /^Olicana\b/, `${r.caseId} line ${r.line}`);
        assert.equal(f.isCustomFont, false, "must be the installed face, not a web font");
      }
      const glyphs = r.fonts.reduce((n, f) => n + f.glyphCount, 0);
      assert.ok(glyphs > 0);
    }
  });

  it("comparison rows share visible text and every layout setting except font-feature-settings", async () => {
    const layout = await measureLayout(page);
    assert.deepEqual(layoutProblems(layout), []);
    const main = layout.samples.filter((s) => COMPARISON_CASES.some((c) => c.id === s.caseId));
    assert.equal(main.length, 5);
    const [first, ...rest] = main;
    for (const s of rest) {
      assert.deepEqual(s.lines, first!.lines, `${s.caseId} text`);
      for (const p of SHARED_STYLE_PROPS) assert.equal(s.style[p], first!.style[p], `${s.caseId} ${p}`);
      assert.equal(s.box.x, first!.box.x, `${s.caseId} x`);
      assert.equal(s.box.width, first!.box.width, `${s.caseId} width`);
      assert.equal(s.box.height, first!.box.height, `${s.caseId} height`);
    }
    // Zero drift/rotation/jitter computes to the identity matrix (or "none").
    assert.match(first!.style.transform!, /^(none|matrix\(1, 0, 0, 1, 0, 0\))$/);
    const [off, on] = layout.samples.filter((s) => SWASH_CASES.some((c) => c.id === s.caseId));
    assert.deepEqual(off!.lines, on!.lines);
    for (const p of SHARED_STYLE_PROPS) assert.equal(off!.style[p], on!.style[p], `swash ${p}`);
  });

  it("identical settings render identical pixels (the comparison is noise-free)", async () => {
    const imgs = await renderProbe(page, FEATURE_PROBES.liga, [
      { id: "a", fontFeatureSettings: css({}) },
      { id: "b", fontFeatureSettings: css({}) },
    ]);
    assert.equal(pixelDifference(imgs.get("a")!, imgs.get("b")!).changed, 0);
  });

  const featureChecks: { name: string; text: string; off: Partial<FeatureState>; on: Partial<FeatureState> }[] = [
    { name: "liga (common ligatures)", text: FEATURE_PROBES.liga, off: {}, on: { liga: 1 } },
    { name: "calt (contextual alternates)", text: FEATURE_PROBES.calt, off: {}, on: { calt: 1 } },
    { name: "swsh (swashes, liga+calt held on)", text: FEATURE_PROBES.swsh, off: { liga: 1, calt: 1 }, on: { liga: 1, calt: 1, swsh: 1 } },
  ];
  for (const check of featureChecks) {
    it(`${check.name} changes the shaped glyphs of “${check.text}”`, async () => {
      const imgs = await renderProbe(page, check.text, [
        { id: "off", fontFeatureSettings: css(check.off) },
        { id: "on", fontFeatureSettings: css(check.on) },
      ]);
      const diff = pixelDifference(imgs.get("off")!, imgs.get("on")!);
      assert.ok(diff.changed >= MIN_CHANGED_PIXELS, `${check.name}: only ${diff.changed} pixels changed`);
    });
  }

  describe("full specimen rows", () => {
    let imgs: Map<string, Buffer>;
    before(async () => {
      await loadHtml(page, buildSpecimenHtml());
      imgs = await sampleImages(page, [...COMPARISON_CASES, ...SWASH_CASES].map((c) => c.id));
    });
    const changed = (a: string, b: string) => pixelDifference(imgs.get(a)!, imgs.get(b)!).changed;

    it("browser defaults differ from the explicitly controlled baseline", () => {
      assert.ok(changed("browser-default", "controlled-baseline") >= MIN_CHANGED_PIXELS);
    });
    it("liga, calt and liga+calt each differ from the baseline and from each other", () => {
      for (const id of ["liga", "calt", "liga-calt"]) assert.ok(changed(id, "controlled-baseline") >= MIN_CHANGED_PIXELS, id);
      assert.ok(changed("liga", "calt") >= MIN_CHANGED_PIXELS);
      assert.ok(changed("liga-calt", "liga") >= MIN_CHANGED_PIXELS);
      assert.ok(changed("liga-calt", "calt") >= MIN_CHANGED_PIXELS);
    });
    it("rows of each comparison have identical image sizes", () => {
      const size = (id: string) => imgs.get(id)!.readUInt32BE(16) + "x" + imgs.get(id)!.readUInt32BE(20);
      for (const c of COMPARISON_CASES) assert.equal(size(c.id), size("controlled-baseline"), c.id);
      assert.equal(size("swash-on"), size("swash-off"));
    });
    it("swashes on differs from swashes off", () => {
      assert.ok(changed("swash-on", "swash-off") >= MIN_CHANGED_PIXELS);
    });
    it("records whether browser defaults match the combined liga+calt row", (t) => {
      t.diagnostic(`browser-default vs liga-calt: ${changed("browser-default", "liga-calt")} pixels differ`);
    });
  });

  it("exports exactly one US Letter page that contains every case and embeds no font", async () => {
    const outDir = mkdtempSync(join(tmpdir(), "specimen-"));
    const report = await generateSpecimen({ outDir, browser });
    const pdf = await inspectPdf(await readFile(report.pdfPath));
    assert.equal(pdf.pageCount, 1);
    assert.deepEqual(pdf.pageSizesPt, [{ width: PAGE.widthPt, height: PAGE.heightPt }]);
    assert.deepEqual(pdf.fontObjects, [], "PDF must not contain any font");
    const pagePx = { width: Math.round(PAGE.widthIn * PRINT_DPI), height: Math.round(PAGE.heightIn * PRINT_DPI) };
    assert.ok(pdf.images.some((i) => i.width === pagePx.width && i.height === pagePx.height), JSON.stringify(pdf.images));
    for (const c of [...COMPARISON_CASES, ...SWASH_CASES]) {
      assert.ok(pdf.keywords.includes(c.id), `keywords missing ${c.id}`);
      assert.ok(report.layout.samples.some((s) => s.caseId === c.id), `artwork missing ${c.id}`);
    }
    const bytes = await readFile(report.pdfPath);
    assert.ok(!bytes.includes(Buffer.from("FontFile")), "no embedded font program");
  });
});
