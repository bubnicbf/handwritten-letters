import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OverlongWordError, layoutLetter, type LetterLayout } from "../../src/letter/layout.js";
import type { LetterSettingsInput } from "../../src/letter/settings.js";
import { renderLetterSvg } from "../../src/letter/svg.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

// left margin 10, so a line's right edge is 10 + contentWidth.
const base: LetterSettingsInput = {
  contentWidth: 100,
  margins: { top: 10, right: 10, bottom: 10, left: 10 },
  fontSize: 20,
  lineHeight: 30,
  paragraphSpacing: 12,
};
const lay = (text: string, settings: LetterSettingsInput = {}, measurer = new FakeMeasurer()) =>
  layoutLetter(text, { ...base, ...settings, margins: { ...base.margins, ...settings.margins } }, measurer);
const rows = (l: LetterLayout) => l.lines.map((line) => line.words.map((w) => w.text).join(" "));
const xs = (l: LetterLayout) => l.lines.map((line) => line.words.map((w) => w.x));

describe("wrapping at the width limit", () => {
  // "aa" advance 20, gap 5, "bb" starts at 35 and ends at 55: needs 45px.
  it("keeps a word whose advance and ink end exactly at the right edge", async () => {
    assert.deepEqual(rows(await lay("aa bb", { contentWidth: 45 })), ["aa bb"]);
  });
  it("wraps a word that would end just past the right edge", async () => {
    assert.deepEqual(rows(await lay("aa bb", { contentWidth: 44.9 })), ["aa", "bb"]);
  });
  it("wraps a word whose right overhang crosses the edge even though its advance fits", async () => {
    const m = new FakeMeasurer({ ink: { bb: { right: 26 } } }); // ink reaches 61, advance only 55
    const l = await lay("aa bb", { contentWidth: 48 }, m);
    assert.deepEqual(rows(l), ["aa", "bb"]);
    assert.ok(l.lines[1]!.words[0]!.ink!.right <= 10 + 48);
  });
  it("moves a left-overhanging first word right so its ink starts at the margin", async () => {
    const m = new FakeMeasurer({ ink: { joy: { left: -7 } } });
    const l = await lay("joy aa\naa joy", {}, m);
    assert.equal(l.lines[0]!.words[0]!.x, 17);
    assert.equal(l.lines[0]!.words[0]!.ink!.left, 10);
    // Not first on its line: placed by advance only.
    assert.equal(l.lines[1]!.words[1]!.x, 10 + 20 + 5);
  });
  it("applies the overhang correction to wrapped continuation lines too", async () => {
    const m = new FakeMeasurer({ ink: { joy: { left: -7 } } });
    const l = await lay("aaaaaaaa joy", { contentWidth: 90 }, m);
    assert.deepEqual(rows(l), ["aaaaaaaa", "joy"]);
    assert.equal(l.lines[1]!.words[0]!.x, 17);
  });
  it("retries a wrapped word on the next line and keeps wrapping greedily", async () => {
    assert.deepEqual(rows(await lay("aa bb cc dd ee", { contentWidth: 50 })), ["aa bb", "cc dd", "ee"]);
  });
});

describe("positions and shaping context", () => {
  it("places each word at the previous origin + advance + gap, counting the gap once", async () => {
    const l = await lay("aa bbb c");
    assert.deepEqual(xs(l), [[10, 35, 70]]);
  });
  it("shapes each word with a space and the next word's first character, and line-final words without", async () => {
    const l = await lay("Merry Christmas, “William”\nnext", { contentWidth: 1000 });
    assert.deepEqual(
      l.lines.map((line) => line.words.map((w) => w.context)),
      [[" C", " “", null], [null]],
    );
  });
  it("re-shapes the last word of a wrapped line without context", async () => {
    const l = await lay("aa bb cc", { contentWidth: 50 });
    assert.deepEqual(l.lines.map((line) => line.words.map((w) => w.context)), [[" b", null], [null]]);
  });
  it("uses the contextual advance for the next position and the final form at the line end", async () => {
    // The contextual form of "Merry" is narrower than its line-final form.
    const m = new FakeMeasurer({ advance: { "Merry| C": 42, Merry: 55 } });
    const l = await lay("Merry Christmas", { contentWidth: 1000 }, m);
    assert.equal(l.lines[0]!.words[1]!.x, 10 + 42 + 5);
    assert.equal(l.lines[0]!.words[0]!.metrics.advance, 42);
  });
  it("only accepts a word if both its contextual and line-final forms fit", async () => {
    const m = new FakeMeasurer({ advance: { bb: 30 } }); // line-final "bb" is wider
    assert.deepEqual(rows(await lay("aa bb cc", { contentWidth: 50 }, m)), ["aa", "bb cc"]);
  });
  it("can drop the drawn context without moving anything (regression comparison only)", async () => {
    const off = await lay("aa bb", { shapingContext: false });
    const on = await lay("aa bb");
    assert.deepEqual(off.lines[0]!.words.map((w) => w.context), [null, null]);
    assert.deepEqual(xs(off), xs(on));
  });
  it("measures each distinct run once", async () => {
    const m = new FakeMeasurer();
    await lay("aa aa aa\naa", {}, m);
    assert.equal(m.calls.length, 1);
    const keys = m.calls[0]!.map((r) => `${r.text}|${r.context}`);
    assert.equal(new Set(keys).size, keys.length);
  });
  it("reports neighbouring words whose ink boxes overlap without moving them", async () => {
    const m = new FakeMeasurer({ ink: { "aa| b": { right: 28 } } });
    const l = await lay("aa bb", {}, m);
    assert.deepEqual(l.crowding, [{ line: 1, left: "aa", right: "bb", overlap: 3 }]);
    assert.deepEqual(xs(l), [[10, 35]]);
  });
});

describe("line breaks, blank lines and paragraph spacing", () => {
  it("keeps explicit line breaks when a long line wraps", async () => {
    const l = await lay("aa bb cc\ndd", { contentWidth: 50 });
    assert.deepEqual(rows(l), ["aa bb", "cc", "dd"]);
    assert.deepEqual(l.lines.map((x) => [x.sourceLine, x.continuation]), [[1, false], [1, true], [2, false]]);
  });
  it("advances one line height per line and adds paragraph spacing per blank line", async () => {
    const l = await lay("a\nb\n\nc\n\n\nd", { contentWidth: 50 });
    // first baseline = top 10 + max(fontSize 20, ink top 15)
    assert.deepEqual(l.lines.map((x) => x.baseline), [30, 60, 60 + 30 + 12, 102 + 30 + 24]);
  });
  it("keeps leading and trailing blank lines as space", async () => {
    const l = await lay("\n\na\n\n");
    assert.equal(l.lines[0]!.baseline, 10 + 24 + 20);
    // height = baseline + max(lineHeight - fontSize, ink bottom 5) + trailing blank 12 + bottom margin 10
    assert.equal(l.height, 54 + 10 + 12 + 10);
  });
  it("lays out CRLF input identically to LF input", async () => {
    assert.deepEqual(await lay("Dear William,\r\n\r\nThank you\r\n"), await lay("Dear William,\n\nThank you\n"));
  });
  it("produces an empty page for empty input", async () => {
    const l = await lay("");
    assert.deepEqual(l.lines, []);
    assert.equal(l.width, 120);
    assert.equal(l.height, 20);
  });
  it("collapses repeated spaces into one gap, drops trailing whitespace and indents leading whitespace", async () => {
    const l = await lay("  aa    bb  \t\n\tcc", { tabSize: 4 });
    // space advance comes from the font (fake gap 5): 2 spaces = 10, 1 tab = 4 spaces = 20
    assert.deepEqual(xs(l), [[20, 45], [30]]);
  });
  it("does not indent continuation lines", async () => {
    const l = await lay("  aa bb cc", { contentWidth: 50 });
    assert.deepEqual(rows(l), ["aa", "bb cc"]);
    assert.deepEqual(xs(l), [[20], [10, 35]]);
  });
});

describe("errors and determinism", () => {
  it("reports a word that cannot fit on an empty line, naming it and the available width", async () => {
    await assert.rejects(lay("ok\nsupercalifragilistic", { contentWidth: 100 }), (e: unknown) => {
      assert.ok(e instanceof OverlongWordError);
      assert.equal(e.word, "supercalifragilistic");
      assert.equal(e.sourceLine, 2);
      assert.equal(e.availableWidth, 100);
      assert.equal(e.neededWidth, 200);
      assert.match(e.message, /“supercalifragilistic” \(line 2\).*200\.0px.*100\.0px/);
      return true;
    });
  });
  it("counts a word's ink overhang when deciding that it is too long", async () => {
    const m = new FakeMeasurer({ ink: { abcdefghij: { right: 104 } } });
    await assert.rejects(lay("abcdefghij", { contentWidth: 100 }, m), OverlongWordError);
  });
  it("produces identical layouts and SVG for identical input and settings", async () => {
    const text = "Dear Zoë,\n\n“Coffee?” I’ll see what we can do <soon>!\n";
    const a = await lay(text, { contentWidth: 120 });
    const b = await lay(text, { contentWidth: 120 });
    assert.deepEqual(a, b);
    assert.equal(renderLetterSvg(a), renderLetterSvg(b));
  });
});
