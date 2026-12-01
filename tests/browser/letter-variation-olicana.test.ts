/**
 * The Natural preset with the installed Olicana Rough face: transformed ink is
 * measured from rendered pixels, not from the layout's own geometry. These
 * tests fail (rather than skip) without the font.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { PNG } from "pngjs";
import type { Browser, Page } from "playwright";
import { auditInk, pageInk } from "../../src/letter/audit.js";
import { boundsOf } from "../../src/letter/geometry.js";
import { reconstructSource } from "../../src/letter/layout.js";
import { renderLetter, renderLetterFile, verifyLetterPages } from "../../src/letter/render-letter.js";
import { contentBox, PX_PER_PT, resolveLetterSettings, type LetterSettings, type LetterSettingsInput } from "../../src/letter/settings.js";
import { parseLetterText } from "../../src/letter/text.js";
import { NATURAL } from "../../src/letter/variation.js";
import { launchChromium, openPage } from "../../src/render/browser.js";
import { pixelDifference } from "../../src/render/ink.js";
import { OLICANA_ROUGH } from "../../src/specimen/config.js";
import { svgToPng } from "../helpers/letter-render.js";

const sample = fileURLToPath(new URL("../fixtures/letter-sample.txt", import.meta.url));
const longFixture = fileURLToPath(new URL("../fixtures/letter-long.txt", import.meta.url));
const STRONG = 128;
const natural = (seed: string, extra: LetterSettingsInput = {}): LetterSettingsInput => ({ ...extra, variation: { preset: "natural", seed } });
const zero = (seed?: string): LetterSettingsInput => ({ variation: { preset: "zero", seed } });
const big: LetterSettingsInput = { fontSize: 34, lineHeight: 50 };
const sourceLines = (path: string) =>
  new Map(parseLetterText(readFileSync(path, "utf8")).flatMap((l) => (l.kind === "text" ? [[l.sourceLine, l.words.join(" ")] as const] : [])));

/** Keep only the listed word elements visible (by document order). */
function onlyWords(svg: string, keep: readonly number[]): string {
  let i = 0;
  return svg.replace(/<text class="word"/g, (m) => (keep.includes(i++) ? m : `${m} display="none"`));
}

/** Per-row and per-column extremes of dark pixels, in points (svgToPng renders at 1 CSS px per px). */
function inkProfile(png: Buffer) {
  const img = PNG.sync.read(png);
  const k = 1 / PX_PER_PT;
  const rows = new Map<number, { left: number; right: number }>();
  const cols = new Map<number, { top: number; bottom: number }>();
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const o = (y * img.width + x) * 4;
      if (Math.min(img.data[o]!, img.data[o + 1]!, img.data[o + 2]!) >= STRONG) continue;
      const r = rows.get(y);
      if (r) r.right = (x + 1) * k;
      else rows.set(y, { left: x * k, right: (x + 1) * k });
      const c = cols.get(x);
      if (c) c.bottom = (y + 1) * k;
      else cols.set(x, { top: y * k, bottom: (y + 1) * k });
    }
  }
  return { rows, cols };
}

describe("Natural handwriting with Olicana Rough", () => {
  let browser: Browser;
  let page: Page;

  before(async () => {
    browser = await launchChromium();
    page = await openPage(browser, { width: 816, height: 1056 });
    await renderLetter("gate", {}, { browser });
  });
  after(async () => {
    await browser?.close();
  });

  async function renderedGap(svg: string, settings: LetterSettings, a: number, b: number) {
    const A = inkProfile(await svgToPng(page, onlyWords(svg, [a]), settings));
    const B = inkProfile(await svgToPng(page, onlyWords(svg, [b]), settings));
    let gap = Infinity;
    for (const [y, ra] of A.rows) {
      for (const dy of [-1, 0, 1]) {
        const rb = B.rows.get(y + dy);
        if (rb) gap = Math.min(gap, rb.left - ra.right);
      }
    }
    return gap;
  }

  it("keeps all transformed ink inside the margins, in Olicana Rough, with the full text in order (note and multi-page letter)", async () => {
    for (const [path, minPages] of [
      [sample, 1],
      [longFixture, 3],
    ] as const) {
      for (const seed of ["zero", "1", "2", "3"]) {
        const out = join(mkdtempSync(join(tmpdir(), "letter-")), "v.svg");
        const result = await renderLetterFile(path, out, seed === "zero" ? zero() : natural(seed), { browser });
        assert.deepEqual(result.inkAudit.problems, [], `seed ${seed}`);
        assert.ok(result.paths.length >= minPages);
        const box = contentBox(result.letter.settings);
        for (const v of result.verification!) {
          assert.deepEqual(v.problems, [], `seed ${seed}`);
          assert.ok(v.ink!.left >= box.left - 0.5 && v.ink!.right <= box.right + 0.5, `seed ${seed}: ${JSON.stringify(v.ink)}`);
          assert.ok(v.ink!.top >= box.top - 0.5 && v.ink!.bottom <= box.bottom + 0.5, `seed ${seed}: ${JSON.stringify(v.ink)}`);
          for (const r of v.fonts) for (const f of r.fonts) assert.equal(f.postScriptName, OLICANA_ROUGH.postScriptName, r.text);
        }
        const placed = result.pages.flatMap((p) => p.lines.map((l) => l.line));
        assert.deepEqual(reconstructSource([{ index: 0, kind: "body", blankBefore: 0, keepWithNext: false, lines: placed }]), sourceLines(path));
        const svg = readFileSync(result.paths[0]!, "utf8");
        if (seed === "zero") {
          assert.match(svg, /data-variation="zero"/);
          assert.doesNotMatch(svg, /rotate\(|style="font-size|data-seed/);
        } else {
          assert.match(svg, /data-variation="natural"/);
          assert.match(svg, /transform="rotate\(/, "words are rotated");
        }
      }
    }
  });

  it("reproduces a seed exactly and differs between seeds", async () => {
    const text = readFileSync(sample, "utf8");
    const a = await renderLetter(text, natural("1"), { browser });
    const b = await renderLetter(text, natural("1"), { browser });
    const c = await renderLetter(text, natural("2"), { browser });
    assert.deepEqual(a.svgs, b.svgs);
    assert.notDeepEqual(a.svgs, c.svgs);
    const none = await renderLetter(text, {}, { browser });
    assert.doesNotMatch(none.svgs.join(""), /rotate\(|style="font-size/, "zero variation adds no transforms or sizes");
    // Zero variation ignores the seed and matches the layout with no ink checks at all.
    const z1 = await renderLetter(readFileSync(longFixture, "utf8"), zero("1"), { browser });
    const z2 = await renderLetter(readFileSync(longFixture, "utf8"), zero("42"), { browser });
    assert.deepEqual(z2.svgs, z1.svgs);
    const unchecked = await renderLetter(readFileSync(longFixture, "utf8"), { variation: { preset: "zero", minInkGap: null, lineClearance: null } }, { browser });
    assert.deepEqual(unchecked.svgs, z1.svgs, "the established unvaried layout is unchanged");
  });

  it("computes each word's final ink where Chromium actually draws it (offset, size and rotation included)", async () => {
    const r = await renderLetter(readFileSync(sample, "utf8"), natural("2", { fontSize: 24, lineHeight: 36 }), { browser });
    const s = r.letter.settings;
    const runs = r.pages[0]!.lines.flatMap((l) => l.line.runs.map((run) => ({ run, baseline: l.baseline })));
    const svgIndex = new Map(runs.map((x, i) => [x.run, i]));
    const picks = runs.filter((x, i) => i % 7 === 0 && x.run.metrics.ink).slice(0, 12);
    assert.ok(picks.some((x) => x.run.angle !== 0) && picks.some((x) => x.run.size !== s.fontSize));
    let worst = 0;
    for (const { run, baseline } of picks) {
      const rendered = inkProfile(await svgToPng(page, onlyWords(r.svgs[0]!, [svgIndex.get(run)!]), s));
      const xs = [...rendered.rows.values()];
      const ys = [...rendered.cols.values()];
      const px = { left: Math.min(...xs.map((q) => q.left)), right: Math.max(...xs.map((q) => q.right)), top: Math.min(...ys.map((q) => q.top)), bottom: Math.max(...ys.map((q) => q.bottom)) };
      const computed = boundsOf(pageInk(run, baseline)!);
      for (const k of ["left", "right", "top", "bottom"] as const) {
        const d = Math.abs(px[k] - computed[k]);
        worst = Math.max(worst, d);
        // One screen pixel (0.75pt) plus the 1pt sampling of the silhouette.
        assert.ok(d <= 1.25, `“${run.text}” (${run.angle}°, ${run.size}pt) ${k}: rendered ${px[k].toFixed(2)} vs computed ${computed[k].toFixed(2)}`);
      }
    }
    assert.deepEqual(auditInk(r.pages, s).problems, []);
    assert.ok(worst <= 1.25);
  });

  it("keeps a right flourish near the margin inside it under tilt, drift and size changes", async () => {
    const s = resolveLetterSettings(big);
    const text = Array.from({ length: 8 }, () => "a friend of a friend").join("\n");
    for (const seed of ["1", "2", "3", "4"]) {
      for (const contentWidth of [300, 312, 324]) {
        const rendered = await renderLetter(text, natural(seed, { ...big, contentWidth }), { browser });
        const out = join(mkdtempSync(join(tmpdir(), "letter-")), "f.svg");
        writeFileSync(out, rendered.svgs[0]!);
        const [v] = await verifyLetterPages(browser, [out], rendered);
        assert.deepEqual(v!.problems, [], `seed ${seed}, width ${contentWidth}`);
        assert.ok(v!.ink!.right <= s.margins.left + contentWidth + 0.5, `seed ${seed}: ink right ${v!.ink!.right}`);
      }
    }
  });

  it("never sets a tight pair closer than the minimum gap or the font's own gap (rendered pixels)", async () => {
    const text = "Thank you";
    const plain = await renderLetter(text, big, { browser });
    const own = await renderedGap(plain.svgs[0]!, plain.letter.settings, 0, 1);
    const required = Math.min(NATURAL.minInkGap! * (34 / 17), own);
    for (const seed of ["1", "2", "3", "4", "5", "6"]) {
      // Tight spacing forces the minimum-gap rule to act.
      const r = await renderLetter(text, { ...big, variation: { preset: "natural", seed, wordSpacing: 0.6, minInkGap: NATURAL.minInkGap! * 2 } }, { browser });
      assert.equal(r.pages[0]!.lines[0]!.line.runs.length, 2);
      const gap = await renderedGap(r.svgs[0]!, r.letter.settings, 0, 1);
      assert.ok(gap >= required - 1, `seed ${seed}: rendered ink gap ${gap.toFixed(2)}pt; required ${required.toFixed(2)}pt`);
    }
  });

  it("keeps tall ascenders and deep descenders on adjacent lines apart", async () => {
    // Line height equal to the font size: without the clearance rule these lines collide.
    const tight: LetterSettingsInput = { fontSize: 34, lineHeight: 34 };
    const text = "fly gjpq yogi jig\nHkl bdhk Tfl lkb";
    const unvaried = await renderLetter(text, tight, { browser });
    const s = unvaried.letter.settings;
    const overlap = async (svg: string, runsOnFirst: number) => {
      const total = (svg.match(/<text class="word"/g) ?? []).length;
      const first = Array.from({ length: runsOnFirst }, (_, i) => i);
      const second = Array.from({ length: total - runsOnFirst }, (_, i) => i + runsOnFirst);
      const A = inkProfile(await svgToPng(page, onlyWords(svg, first), s));
      const B = inkProfile(await svgToPng(page, onlyWords(svg, second), s));
      let clearance = Infinity;
      for (const [x, ca] of A.cols) {
        for (const dx of [-1, 0, 1]) {
          const cb = B.cols.get(x + dx);
          if (cb) clearance = Math.min(clearance, cb.top - ca.bottom);
        }
      }
      return clearance;
    };
    const plainClearance = await overlap(unvaried.svgs[0]!, unvaried.pages[0]!.lines[0]!.line.runs.length);
    assert.ok(plainClearance < 0, `the fixture should collide without clearance (got ${plainClearance.toFixed(2)}pt)`);
    for (const seed of ["1", "2", "3", "4"]) {
      const r = await renderLetter(text, natural(seed, tight), { browser });
      assert.equal(r.pages.length, 1);
      const lines = r.pages[0]!.lines;
      assert.equal(lines.length, 2);
      const c = await overlap(r.svgs[0]!, lines[0]!.line.runs.length);
      assert.ok(c >= NATURAL.lineClearance! - 1, `seed ${seed}: lines ${c.toFixed(2)}pt apart`);
    }
  });

  it("keeps ligatures and contextual forms in rotated, resized runs", async () => {
    for (const seed of ["1", "2", "3"]) {
      const on = await renderLetter("coffee little", natural(seed, big), { browser });
      assert.match(on.svgs[0]!, /rotate\(/);
      const features = { ...resolveLetterSettings(big).features, liga: 0 as const };
      const off = await renderLetter("coffee little", natural(seed, { ...big, features }), { browser });
      const s = on.letter.settings;
      const diff = pixelDifference(await svgToPng(page, on.svgs[0]!, s), await svgToPng(page, off.svgs[0]!, s), STRONG).changed;
      assert.ok(diff >= 40, `seed ${seed}: liga on vs off changed only ${diff} pixels`);

      const text = "Merry Christmas, William!";
      const ctx = await renderLetter(text, natural(seed, big), { browser });
      assert.deepEqual(ctx.pages[0]!.lines[0]!.line.runs.map((w) => w.context), [" C", " W", null]);
      const alone = await renderLetter(text, natural(seed, { ...big, shapingContext: false }), { browser });
      // Same word sizes (variation is keyed by position, not by context), so the shaping is what differs.
      assert.deepEqual(
        alone.pages[0]!.lines[0]!.line.runs.map((w) => w.size),
        ctx.pages[0]!.lines[0]!.line.runs.map((w) => w.size),
      );
      const d2 = pixelDifference(await svgToPng(page, ctx.svgs[0]!, s), await svgToPng(page, alone.svgs[0]!, s), STRONG).changed;
      assert.ok(d2 >= 40, `seed ${seed}: words shaped alone should visibly differ; got ${d2}`);
    }
  });
});
