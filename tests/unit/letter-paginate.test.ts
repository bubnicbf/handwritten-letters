import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reconstructSource, wrapLetter } from "../../src/letter/layout.js";
import { PageTooShortError, paginate, type Pagination } from "../../src/letter/paginate.js";
import type { LetterSettingsInput } from "../../src/letter/settings.js";
import { parseLetterText } from "../../src/letter/text.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

/*
 * Fake metrics: ink 15pt above and 5pt below the baseline; typical ascent 15.
 * Top margin 10, so the first baseline is 25 and line n sits at 25 + 30(n-1).
 * A page of height 40 + 30(n-1) (bottom margin 10) holds exactly n lines.
 */
const holding = (n: number) => 40 + 30 * (n - 1);
const settings = (lines: number, extra: LetterSettingsInput = {}): LetterSettingsInput => ({
  page: { width: 400, height: holding(lines) },
  margins: { top: 10, right: 10, bottom: 10, left: 10 },
  fontSize: 20,
  lineHeight: 30,
  paragraphSpacing: 0,
  inkSafety: 0, // exact fake metrics
  ...extra,
});
const L = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join("\n");

async function pages(text: string, s: LetterSettingsInput): Promise<Pagination & { shape: string[][] }> {
  const letter = await wrapLetter(text, s, new FakeMeasurer());
  const p = paginate(letter);
  // No text is lost or duplicated.
  const expected = new Map(parseLetterText(text).flatMap((x) => (x.kind === "text" ? [[x.sourceLine, x.words.join(" ")] as const] : [])));
  const fromPages = reconstructSource([{ index: 0, kind: "body", blankBefore: 0, keepWithNext: false, lines: p.pages.flatMap((pg) => pg.lines.map((l) => l.line)) }]);
  assert.deepEqual(fromPages, expected, "text lost or reordered");
  for (const pg of p.pages) assert.ok(pg.lines.length > 0, "empty page");
  return { ...p, shape: p.pages.map((pg) => pg.lines.map((l) => l.line.runs.map((r) => r.text).join(" "))) };
}

describe("page geometry", () => {
  it("places the first baseline so the ink clears the top margin and checks each line's ink bottom", async () => {
    const p = await pages(L("a", 5), settings(5));
    assert.deepEqual(p.pages[0]!.lines.map((l) => l.baseline), [25, 55, 85, 115, 145]);
    // last ink bottom = 145 + 5 = 150 = page height 160 - bottom margin 10: an exact fit
    assert.equal(p.pages.length, 1);
  });
  it("lowers the first baseline for a line whose ink rises higher than the usual ascent", async () => {
    const letter = await wrapLetter("Tall", settings(5), new FakeMeasurer({ ink: { Tall: { top: -22 } } }));
    assert.equal(paginate(letter).pages[0]!.lines[0]!.baseline, 32);
  });
});

describe("page breaks", () => {
  it("fits exactly, then starts a new page for the line that only fits there", async () => {
    const p = await pages(L("a", 5) + "\n\nb1", settings(5));
    assert.deepEqual(p.shape, [["a1", "a2", "a3", "a4", "a5"], ["b1"]]);
    assert.equal(p.pages[1]!.lines[0]!.baseline, 25);
  });
  it("spans several pages without losing text or leaving empty pages", async () => {
    const p = await pages(L("a", 12), settings(5));
    assert.deepEqual(p.shape.map((x) => x.length), [5, 5, 2]);
  });
  it("drops blank-line spacing at a page break and adds no trailing page for trailing blank lines", async () => {
    const p = await pages(L("a", 4) + "\n\n\n\n" + L("b", 2) + "\n\n\n", settings(5, { paragraphSpacing: 12 }));
    // b1 would sit at 115 + 30 + 36: it moves to page 2 together with b2 (orphan rule) and starts at the top.
    assert.deepEqual(p.shape, [["a1", "a2", "a3", "a4"], ["b1", "b2"]]);
    assert.equal(p.pages[1]!.lines[0]!.baseline, 25);
  });
  it("keeps paragraph spacing between paragraphs on the same page", async () => {
    const p = await pages("a1\n\n\nb1", settings(5, { paragraphSpacing: 12 }));
    assert.deepEqual(p.pages[0]!.lines.map((l) => l.baseline), [25, 25 + 30 + 24]);
  });
  it("keeps blank lines at the very start of the letter as space at the top of page 1", async () => {
    const p = await pages("\n\na1", settings(5, { paragraphSpacing: 12 }));
    assert.equal(p.pages[0]!.lines[0]!.baseline, 49);
  });
  it("drops leading blank lines that would push the first line off the page", async () => {
    const p = await pages("\n".repeat(20) + "a1", settings(2, { paragraphSpacing: 12 }));
    assert.equal(p.pages.length, 1);
    assert.equal(p.pages[0]!.lines[0]!.baseline, 25);
  });
});

describe("orphans and widows", () => {
  it("moves a paragraph whose first line alone would sit at the bottom of a page", async () => {
    const p = await pages(L("a", 4) + "\n\n" + L("b", 3), settings(5));
    assert.deepEqual(p.shape, [["a1", "a2", "a3", "a4"], ["b1", "b2", "b3"]]);
    assert.deepEqual(p.notes.map((n) => n.rule), ["orphan"]);
  });
  it("pulls a line forward so a single last line does not spill alone onto the next page", async () => {
    const p = await pages(L("a", 2) + "\n\n" + L("b", 4), settings(5));
    assert.deepEqual(p.shape, [["a1", "a2", "b1", "b2"], ["b3", "b4"]]);
    assert.deepEqual(p.notes.map((n) => n.rule), ["widow"]);
  });
  it("moves a short paragraph whole when splitting it would strand one line on either side", async () => {
    const p = await pages(L("a", 3) + "\n\n" + L("b", 3), settings(5));
    assert.deepEqual(p.shape, [["a1", "a2", "a3"], ["b1", "b2", "b3"]]);
  });
  it("splits where it must when a page holds too few lines, and still advances", async () => {
    const tight = await pages(L("a", 3), settings(2));
    assert.deepEqual(tight.shape, [["a1", "a2"], ["a3"]]);
    assert.deepEqual(tight.notes.map((n) => n.rule), ["yielded-widow"]);
    const one = await pages(L("a", 3), settings(1));
    assert.deepEqual(one.shape, [["a1"], ["a2"], ["a3"]]);
  });
  it("reports a page too short for a single line", async () => {
    const letter = await wrapLetter("a1", { ...settings(1), page: { width: 400, height: 30 } }, new FakeMeasurer());
    assert.throws(() => paginate(letter), PageTooShortError);
  });
});

describe("closings", () => {
  const closing = "Your friend,\n\nSanta Claus";

  it("moves a sign-off and its signature to the next page together", async () => {
    const p = await pages(L("a", 4) + "\n\n" + closing, settings(5));
    // "Your friend," would fit as line 5, but "Santa Claus" would not fit after it.
    assert.deepEqual(p.shape, [["a1", "a2", "a3", "a4"], ["Your friend,", "Santa Claus"]]);
    assert.deepEqual(p.notes.map((n) => n.rule), ["keep-closing"]);
  });
  it("leaves the closing in place when it fits", async () => {
    const p = await pages(L("a", 3) + "\n\n" + closing, settings(6));
    assert.deepEqual(p.shape, [["a1", "a2", "a3", "Your friend,", "Santa Claus"]]);
  });
  it("treats a postscript as its own block after the closing", async () => {
    const p = await pages(L("a", 3) + "\n\n" + closing + "\n\nP.S. Leave a snack.", settings(5));
    assert.deepEqual(p.shape, [["a1", "a2", "a3", "Your friend,", "Santa Claus"], ["P.S. Leave a snack."]]);
  });
  it("keeps a one-paragraph closing together", async () => {
    const p = await pages(L("a", 4) + "\n\nLove,\nGrandma Zoë", settings(5));
    assert.deepEqual(p.shape, [["a1", "a2", "a3", "a4"], ["Love,", "Grandma Zoë"]]);
  });
});
