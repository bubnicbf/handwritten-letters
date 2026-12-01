/**
 * Letter layout with the installed Olicana Rough face. These tests fail
 * (rather than skip) without the font, so a fallback can never pass.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { OverlongWordError } from "../../src/letter/layout.js";
import { ChromiumMeasurer, MissingGlyphError } from "../../src/letter/measure-chromium.js";
import { renderLetter, renderLetterFile, verifyLetterSvg } from "../../src/letter/render-letter.js";
import { resolveLetterSettings, type LetterSettingsInput } from "../../src/letter/settings.js";
import { parseLetterText } from "../../src/letter/text.js";
import { launchChromium, openPage } from "../../src/render/browser.js";
import { pixelDifference } from "../../src/render/ink.js";
import { OLICANA_ROUGH } from "../../src/specimen/config.js";
import { referenceSvg, svgToPng } from "../helpers/letter-render.js";

const fixture = fileURLToPath(new URL("../fixtures/letter-sample.txt", import.meta.url));
/** Pixels that differ by more than half the ink range: real glyph changes, not antialiasing. */
const STRONG = 128;
const big: LetterSettingsInput = { fontSize: 48, lineHeight: 72, contentWidth: 900, margins: { top: 60, right: 40, bottom: 60, left: 40 } };

describe("letter layout with Olicana Rough", () => {
  let browser: Browser;
  let page: Page;

  before(async () => {
    browser = await launchChromium();
    page = await openPage(browser, { width: 1000, height: 400 });
    // Gate the suite: this throws FontUnavailableError without the installed face.
    await renderLetter("gate", {}, { browser });
  });
  after(async () => {
    await browser?.close();
  });

  it("draws every word of the fixture with Olicana Rough and keeps the ink inside the margins", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "letter-")), "sample.svg");
    const result = await renderLetterFile(fixture, out, { contentWidth: 360 }, { browser });
    const v = result.verification!;
    assert.deepEqual(v.problems, []);
    const words = parseLetterText(readFileSync(fixture, "utf8")).flatMap((l) => (l.kind === "text" ? l.words : []));
    assert.equal(v.wordCount, words.length);
    assert.deepEqual(result.layout.lines.flatMap((l) => l.words.map((w) => w.text)), words);
    for (const r of v.fonts) {
      assert.ok(r.fonts.length > 0, r.text);
      for (const f of r.fonts) assert.equal(f.postScriptName, OLICANA_ROUGH.postScriptName, `${r.text}: ${f.familyName}`);
    }
    assert.ok(result.layout.lines.some((l) => l.continuation), "the fixture should wrap at 360px");
  });

  async function compareToRunningText(text: string, settings: LetterSettingsInput) {
    const { layout, svg } = await renderLetter(text, settings, { browser });
    assert.equal(layout.lines.length, 1, "sample must stay on one line");
    const first = layout.lines[0]!.words[0]!;
    const ref = referenceSvg(layout.settings, text, first.x, first.baseline, layout.width, layout.height);
    const a = await svgToPng(page, svg, layout.width, layout.height);
    const b = await svgToPng(page, ref, layout.width, layout.height);
    return { layout, strong: pixelDifference(a, b, STRONG).changed };
  }

  it("keeps the common ligature in “coffee” through measurement and rendering", async () => {
    const running = await compareToRunningText("coffee little", big);
    assert.ok(running.strong <= 8, `per-word rendering differs from running text by ${running.strong} pixels`);
    // The same layout path with liga off draws visibly different glyphs (ff, tt), so the ligature is really there.
    const on = await renderLetter("coffee little", big, { browser });
    const features = { ...resolveLetterSettings(big).features, liga: 0 as const };
    const off = await renderLetter("coffee little", { ...big, features }, { browser });
    const diff = pixelDifference(
      await svgToPng(page, on.svg, on.layout.width, on.layout.height),
      await svgToPng(page, off.svg, off.layout.width, off.layout.height),
      STRONG,
    ).changed;
    assert.ok(diff >= 40, `liga on vs off changed only ${diff} pixels`);
  });

  it("regression: carries the following space and letter so contextual alternates match running text", async () => {
    const text = "Merry Christmas, William!";
    const withContext = await compareToRunningText(text, big);
    assert.deepEqual(withContext.layout.lines[0]!.words.map((w) => w.context), [" C", " W", null]);
    assert.ok(withContext.strong <= 8, `context-carrying words differ from running text by ${withContext.strong} pixels`);
    const without = await compareToRunningText(text, { ...big, shapingContext: false });
    assert.ok(without.strong >= 40, `words shaped alone should visibly differ (the y of “Merry”); got ${without.strong}`);
  });

  it("measures a real left overhang (j in “joy”) and moves the first word inside the margin", async () => {
    const settings = resolveLetterSettings(big);
    const measurer = await ChromiumMeasurer.open(browser, settings);
    const [joy] = await measurer.measure([{ text: "joy", context: null }]);
    await measurer.close();
    assert.ok(joy!.ink && joy!.ink.left < -0.15 * settings.fontSize, `expected a left overhang, got ${joy!.ink?.left}`);

    const out = join(mkdtempSync(join(tmpdir(), "letter-")), "joy.svg");
    const inPath = out.replace(/\.svg$/, ".txt");
    writeFileSync(inPath, "joy to the world\njoy");
    const result = await renderLetterFile(inPath, out, big, { browser });
    for (const line of result.layout.lines) {
      const w = line.words[0]!;
      assert.ok(Math.abs(w.x - (settings.margins.left - joy!.ink!.left)) < 0.01, `x=${w.x}`);
    }
    assert.deepEqual(result.verification!.problems, []);
    assert.ok(result.verification!.ink!.left >= settings.margins.left - 0.5);
    assert.ok(result.verification!.ink!.left <= settings.margins.left + 1.5, "the j should reach the margin");
  });

  it("wraps a word whose right flourish would cross the margin even though its advance fits", async () => {
    const base = resolveLetterSettings(big);
    const measurer = await ChromiumMeasurer.open(browser, base);
    const [a, aFinal, friend] = await measurer.measure([
      { text: "a", context: " f" },
      { text: "a", context: null },
      { text: "friend", context: null },
    ]);
    await measurer.close();
    const overhang = friend!.ink!.right - friend!.advance;
    assert.ok(overhang > 0.15 * base.fontSize, `expected a right overhang on “friend”, got ${overhang}`);
    const startX = base.margins.left + Math.max(0, -a!.ink!.left, -aFinal!.ink!.left);
    const advanceEnd = startX + a!.advance + a!.gap + friend!.advance;
    const contentWidth = advanceEnd - base.margins.left + overhang / 2; // advance fits, ink does not
    const { layout } = await renderLetter("a friend", { ...big, contentWidth }, { browser });
    assert.deepEqual(layout.lines.map((l) => l.words.map((w) => w.text)), [["a"], ["friend"]]);
    const wide = await renderLetter("a friend", { ...big, contentWidth: contentWidth + overhang }, { browser });
    assert.equal(wide.layout.lines.length, 1);
  });

  it("names a word that cannot fit and keeps it whole", async () => {
    await assert.rejects(renderLetter("Merry supercalifragilisticexpialidocious", { contentWidth: 200 }, { browser }), (e: unknown) => {
      assert.ok(e instanceof OverlongWordError);
      assert.equal(e.word, "supercalifragilisticexpialidocious");
      assert.equal(e.availableWidth, 200);
      return true;
    });
  });

  it("reports characters that Olicana Rough lacks instead of drawing them in another font", async () => {
    await assert.rejects(renderLetter("Let it snow ☃!", {}, { browser }), (e: unknown) => {
      assert.ok(e instanceof MissingGlyphError);
      assert.match(e.message, /“☃!”/);
      return true;
    });
  });

  it("is deterministic: identical input and settings give identical SVG", async () => {
    const text = "Dear Zoë,\n\n“Coffee?” I’ll see what we can do <soon>!";
    const a = await renderLetter(text, { contentWidth: 300 }, { browser });
    const b = await renderLetter(text, { contentWidth: 300 }, { browser });
    assert.equal(a.svg, b.svg);
  });

  it("verifies the SVG it writes (fonts, margins, word count)", async () => {
    const { layout, svg } = await renderLetter("Your friend,\nSanta Claus", {}, { browser });
    const out = join(mkdtempSync(join(tmpdir(), "letter-")), "closing.svg");
    writeFileSync(out, svg);
    const v = await verifyLetterSvg(browser, out, layout);
    assert.deepEqual(v.problems, []);
    assert.equal(v.wordCount, 4);
  });
});
