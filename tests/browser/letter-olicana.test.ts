/**
 * Letter layout and pagination with the installed Olicana Rough face. These
 * tests fail (rather than skip) without the font, so a fallback never passes.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { FallbackGlyphError, GraphemeTooWideError, reconstructSource } from "../../src/letter/layout.js";
import { ChromiumMeasurer, INK_SCALE } from "../../src/letter/measure-chromium.js";
import { renderLetter, renderLetterFile, verifyLetterPages } from "../../src/letter/render-letter.js";
import { contentBox, resolveLetterSettings, type LetterSettingsInput } from "../../src/letter/settings.js";
import { parseLetterText } from "../../src/letter/text.js";
import { launchChromium, openPage } from "../../src/render/browser.js";
import { pixelDifference } from "../../src/render/ink.js";
import { OLICANA_ROUGH } from "../../src/specimen/config.js";
import { referenceSvg, svgToPng } from "../helpers/letter-render.js";

const fixture = fileURLToPath(new URL("../fixtures/letter-sample.txt", import.meta.url));
const longFixture = fileURLToPath(new URL("../fixtures/letter-long.txt", import.meta.url));
/** Pixels that differ by more than half the ink range: real glyph changes, not antialiasing. */
const STRONG = 128;
const big: LetterSettingsInput = { fontSize: 34, lineHeight: 50 };
const sourceLines = (path: string) =>
  new Map(parseLetterText(readFileSync(path, "utf8")).flatMap((l) => (l.kind === "text" ? [[l.sourceLine, l.words.join(" ")] as const] : [])));

describe("letter pages with Olicana Rough", () => {
  let browser: Browser;
  let page: Page;

  before(async () => {
    browser = await launchChromium();
    page = await openPage(browser, { width: 816, height: 1056 });
    // Gate the suite: this throws FontUnavailableError without the installed face.
    await renderLetter("gate", {}, { browser });
  });
  after(async () => {
    await browser?.close();
  });

  it("writes US Letter pages drawn entirely in Olicana Rough with all ink inside the 0.85in margins", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "letter-")), "long.svg");
    const result = await renderLetterFile(longFixture, out, {}, { browser });
    assert.ok(result.paths.length >= 3, `the long fixture should span several pages, got ${result.paths.length}`);
    assert.match(result.paths[0]!, /long-p01\.svg$/);
    const box = contentBox(result.letter.settings);
    for (const v of result.verification!) {
      assert.deepEqual(v.problems, []);
      assert.deepEqual(v.cssSize, { width: 816, height: 1056 });
      assert.ok(v.ink!.left >= box.left - 0.5 && v.ink!.right <= box.right + 0.5, JSON.stringify(v.ink));
      assert.ok(v.ink!.top >= box.top - 0.5 && v.ink!.bottom <= box.bottom + 0.5, JSON.stringify(v.ink));
      for (const r of v.fonts) for (const f of r.fonts) assert.equal(f.postScriptName, OLICANA_ROUGH.postScriptName, r.text);
    }
    // Every source line, in order, with nothing lost or duplicated.
    const placed = result.pages.flatMap((p) => p.lines.map((l) => l.line));
    assert.deepEqual(reconstructSource([{ index: 0, kind: "body", blankBefore: 0, keepWithNext: false, lines: placed }]), sourceLines(longFixture));
    // 17pt on 25pt baselines within a paragraph.
    for (const p of result.pages) {
      for (let i = 1; i < p.lines.length; i++) {
        const a = p.lines[i - 1]!;
        const b = p.lines[i]!;
        if (a.paragraph === b.paragraph) assert.ok(Math.abs(b.baseline - a.baseline - 25) < 1e-6);
      }
    }
  });

  it("keeps the closing together and the fixture text intact on the sample letter", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "letter-")), "sample.svg");
    const result = await renderLetterFile(fixture, out, {}, { browser });
    assert.deepEqual(result.verification!.flatMap((v) => v.problems), []);
    const placed = result.pages.flatMap((p) => p.lines.map((l) => l.line));
    assert.deepEqual(reconstructSource([{ index: 0, kind: "body", blankBefore: 0, keepWithNext: false, lines: placed }]), sourceLines(fixture));
  });

  it("measures and renders 17pt identically (advance in the page = measured advance)", async () => {
    const { letter, svgs } = await renderLetter("Merry Christmas, William! coffee", {}, { browser });
    const path = join(mkdtempSync(join(tmpdir(), "letter-")), "p.svg");
    writeFileSync(path, svgs[0]!);
    const p = await openPage(browser, { width: 816, height: 1056, scale: INK_SCALE });
    try {
      await p.goto("file://" + path);
      const rendered = await p.evaluate(() =>
        [...document.querySelectorAll("text.word")].map((t) => {
          const el = t as SVGTextElement;
          const n = el.firstChild!.textContent!.replace(/ $/, "").length; // word without its context space
          return el.querySelector("tspan.ctx") ? el.getStartPositionOfChar(n).x - el.getStartPositionOfChar(0).x : el.getComputedTextLength();
        }),
      );
      const measured = letter.paragraphs[0]!.lines[0]!.runs.map((r) => r.metrics.advance);
      rendered.forEach((a, i) => assert.ok(Math.abs(a - measured[i]!) < 0.05, `run ${i}: ${a} vs ${measured[i]}`));
    } finally {
      await p.context().close();
    }
  });

  async function compareToRunningText(text: string, settings: LetterSettingsInput) {
    const { letter, pages, svgs } = await renderLetter(text, settings, { browser });
    assert.equal(pages.length, 1);
    assert.equal(pages[0]!.lines.length, 1, "sample must stay on one line");
    const first = pages[0]!.lines[0]!;
    const ref = referenceSvg(letter.settings, text, first.line.runs[0]!.x, first.baseline);
    const a = await svgToPng(page, svgs[0]!, letter.settings);
    const b = await svgToPng(page, ref, letter.settings);
    return { first, strong: pixelDifference(a, b, STRONG).changed, svg: svgs[0]!, settings: letter.settings };
  }

  it("keeps the common ligature in “coffee” through measurement and rendering", async () => {
    const running = await compareToRunningText("coffee little", big);
    assert.ok(running.strong <= 8, `per-word rendering differs from running text by ${running.strong} pixels`);
    const features = { ...resolveLetterSettings(big).features, liga: 0 as const };
    const off = await renderLetter("coffee little", { ...big, features }, { browser });
    const diff = pixelDifference(await svgToPng(page, running.svg, running.settings), await svgToPng(page, off.svgs[0]!, off.letter.settings), STRONG).changed;
    assert.ok(diff >= 40, `liga on vs off changed only ${diff} pixels`);
  });

  it("regression: carries the following space and letter so contextual alternates match running text", async () => {
    const text = "Merry Christmas, William!";
    const withContext = await compareToRunningText(text, big);
    assert.deepEqual(withContext.first.line.runs.map((w) => w.context), [" C", " W", null]);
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
    const { pages } = await renderLetter("joy to the world\njoy", big, { browser });
    for (const pl of pages[0]!.lines) {
      const w = pl.line.runs[0]!;
      // moved right by the overhang plus the ink safety allowance
      assert.ok(Math.abs(w.x - (settings.margins.left + settings.inkSafety - joy!.ink!.left)) < 0.01, `x=${w.x}`);
    }
  });

  it("wraps a word whose right flourish would cross the margin even though its advance fits", async () => {
    const s = resolveLetterSettings(big);
    const measurer = await ChromiumMeasurer.open(browser, s);
    const [a, aFinal, friend] = await measurer.measure([
      { text: "a", context: " f" },
      { text: "a", context: null },
      { text: "friend", context: null },
    ]);
    await measurer.close();
    const overhang = friend!.ink!.right - friend!.advance;
    assert.ok(overhang > 0.15 * s.fontSize, `expected a right overhang on “friend”, got ${overhang}`);
    const startX = s.margins.left + Math.max(0, -a!.ink!.left, -aFinal!.ink!.left);
    const contentWidth = startX + a!.advance + a!.gap + friend!.advance - s.margins.left + overhang / 2;
    const narrow = await renderLetter("a friend", { ...big, contentWidth }, { browser });
    assert.deepEqual(narrow.pages[0]!.lines.map((l) => l.line.runs.map((w) => w.text)), [["a"], ["friend"]]);
    const wide = await renderLetter("a friend", { ...big, contentWidth: contentWidth + overhang }, { browser });
    assert.equal(wide.pages[0]!.lines.length, 1);
  });

  it("wraps a long URL and a combining sequence without changing a character", async () => {
    const url = "https://www.harbourmuseum.example.org/exhibitions/lighthouse-lenses/fresnel-lens-gallery/visiting-information?season=winter&family=yes";
    const combining = "Renée".repeat(12);
    const text = `Visit ${url} today.\n${combining}`;
    const rendered = await renderLetter(text, {}, { browser });
    const { letter, svgs } = rendered;
    const rebuilt = reconstructSource(letter.paragraphs);
    assert.equal(rebuilt.get(1), `Visit ${url} today.`);
    assert.equal(rebuilt.get(2), combining);
    const frags = letter.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.runs)).filter((r) => r.fragment);
    assert.ok(frags.length >= 2);
    for (const f of frags) assert.ok(!/^́/.test(f.text));
    const out = join(mkdtempSync(join(tmpdir(), "letter-")), "url.svg");
    writeFileSync(out, svgs[0]!);
    const [v] = await verifyLetterPages(browser, [out], rendered);
    assert.deepEqual(v!.problems, []);
  });

  it("stops with a width error for a grapheme wider than the content area", async () => {
    await assert.rejects(renderLetter("\nW", { fontSize: 200, lineHeight: 250, contentWidth: 60 }, { browser }), (e: unknown) => {
      assert.ok(e instanceof GraphemeTooWideError);
      assert.equal(e.grapheme, "W");
      assert.equal(e.sourceLine, 2);
      assert.equal(e.availableWidth, 60);
      return true;
    });
  });

  it("passes ordinary text and accented names, including composed combining sequences", async () => {
    const { letter } = await renderLetter("Dear Zoë, Renée, Renée, Chloé, Théo and William — “Coffee?” I’ll see…", {}, { browser });
    assert.ok(letter.paragraphs.length === 1);
  });

  it("flags a glyph Olicana Rough lacks, with its code points and source location, and writes nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "letter-"));
    const input = join(dir, "snow.txt");
    writeFileSync(input, "Dear Zoë,\n\nLet it snow ☃ and snow ☃!\n");
    await assert.rejects(renderLetterFile(input, join(dir, "snow.svg"), {}, { browser }), (e: unknown) => {
      assert.ok(e instanceof FallbackGlyphError, String(e));
      assert.deepEqual(
        e.diagnostics.map((d) => [d.text, d.codePoints, d.sourceLine, d.column]),
        [
          ["☃", "U+2603", 3, 13],
          ["☃", "U+2603", 3, 24],
        ],
      );
      assert.match(e.message, /line 3, column 13: “☃” U\+2603 → drawn with /);
      return true;
    });
    assert.deepEqual(readdirSync(dir).sort(), ["snow.txt"]);
  });

  it("is deterministic: identical input and settings give identical pages", async () => {
    const text = readFileSync(fixture, "utf8");
    const a = await renderLetter(text, {}, { browser });
    const b = await renderLetter(text, {}, { browser });
    assert.deepEqual(a.svgs, b.svgs);
  });
});
