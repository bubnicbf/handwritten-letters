import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { reconstructSource, wrapLetter, type WrappedLetter } from "../../src/letter/layout.js";
import type { LetterSettingsInput } from "../../src/letter/settings.js";
import { parseLetterText } from "../../src/letter/text.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

// Left margin 10pt, so a line's right edge is 10 + contentWidth.
export const base: LetterSettingsInput = {
  page: { width: 612, height: 400 },
  margins: { top: 10, right: 10, bottom: 10, left: 10 },
  fontSize: 20,
  lineHeight: 30,
  paragraphSpacing: 12,
  inkSafety: 0, // exact fake metrics
};
const wrap = (text: string, settings: LetterSettingsInput = {}, measurer = new FakeMeasurer()) =>
  wrapLetter(text, { ...base, contentWidth: 100, ...settings, margins: { ...base.margins, ...settings.margins } }, measurer);
const lines = (l: WrappedLetter) => l.paragraphs.flatMap((p) => p.lines);
const rows = (l: WrappedLetter) => lines(l).map((line) => line.runs.map((w) => w.text).join(" "));
const xs = (l: WrappedLetter) => lines(l).map((line) => line.runs.map((w) => w.x));

describe("wrapping at the width limit", () => {
  // "aa" advance 20, gap 5, "bb" starts at 35 and ends at 55: needs 45pt.
  it("keeps a word whose advance and ink end exactly at the right edge", async () => {
    assert.deepEqual(rows(await wrap("aa bb", { contentWidth: 45 })), ["aa bb"]);
  });
  it("wraps a word that would end just past the right edge", async () => {
    assert.deepEqual(rows(await wrap("aa bb", { contentWidth: 44.9 })), ["aa", "bb"]);
  });
  it("wraps a word whose right overhang crosses the edge even though its advance fits", async () => {
    const l = await wrap("aa bb", { contentWidth: 48 }, new FakeMeasurer({ ink: { bb: { right: 26 } } }));
    assert.deepEqual(rows(l), ["aa", "bb"]);
  });
  it("moves a left-overhanging first word right so its ink starts at the margin", async () => {
    const l = await wrap("joy aa\naa joy", {}, new FakeMeasurer({ ink: { joy: { left: -7 } } }));
    assert.equal(lines(l)[0]!.runs[0]!.x, 17);
    assert.equal(lines(l)[1]!.runs[1]!.x, 10 + 20 + 5); // not first: placed by advance only
  });
  it("applies the overhang correction to wrapped continuation lines too", async () => {
    const l = await wrap("aaaaaaaa joy", { contentWidth: 90 }, new FakeMeasurer({ ink: { joy: { left: -7 } } }));
    assert.deepEqual(rows(l), ["aaaaaaaa", "joy"]);
    assert.equal(lines(l)[1]!.runs[0]!.x, 17);
  });
  it("keeps a safety allowance around measured ink at the margins (0.5pt by default)", async () => {
    assert.deepEqual(rows(await wrap("aa bb", { contentWidth: 45, inkSafety: 0.5 })), ["aa", "bb"]);
    const l = await wrap("joy", { inkSafety: 0.5 }, new FakeMeasurer({ ink: { joy: { left: -7 } } }));
    assert.equal(lines(l)[0]!.runs[0]!.x, 17.5);
  });
  it("retries a wrapped word on the next line and keeps wrapping greedily", async () => {
    assert.deepEqual(rows(await wrap("aa bb cc dd ee", { contentWidth: 50 })), ["aa bb", "cc dd", "ee"]);
  });
});

describe("positions and shaping context", () => {
  it("places each word at the previous origin + advance + gap, counting the gap once", async () => {
    assert.deepEqual(xs(await wrap("aa bbb c")), [[10, 35, 70]]);
  });
  it("shapes each word with a space and the next word's first character, and line-final words without", async () => {
    const l = await wrap("Merry Christmas, “William”\nnext", { contentWidth: 500 });
    assert.deepEqual(lines(l).map((line) => line.runs.map((w) => w.context)), [[" C", " “", null], [null]]);
  });
  it("re-shapes the last word of a wrapped line without context", async () => {
    const l = await wrap("aa bb cc", { contentWidth: 50 });
    assert.deepEqual(lines(l).map((line) => line.runs.map((w) => w.context)), [[" b", null], [null]]);
  });
  it("uses the contextual advance for the next position and the final form at the line end", async () => {
    const m = new FakeMeasurer({ advance: { "Merry| C": 42, Merry: 55 } });
    const l = await wrap("Merry Christmas", { contentWidth: 500 }, m);
    assert.equal(lines(l)[0]!.runs[1]!.x, 10 + 42 + 5);
  });
  it("only accepts a word if both its contextual and line-final forms fit", async () => {
    const m = new FakeMeasurer({ advance: { bb: 30 } }); // line-final "bb" is wider
    assert.deepEqual(rows(await wrap("aa bb cc", { contentWidth: 50 }, m)), ["aa", "bb cc"]);
  });
  it("can drop the drawn context without moving anything (regression comparison only)", async () => {
    const off = await wrap("aa bb", { shapingContext: false });
    const on = await wrap("aa bb");
    assert.deepEqual(xs(off), xs(on));
  });
  it("measures each distinct run once", async () => {
    const m = new FakeMeasurer();
    await wrap("aa aa aa\naa", {}, m);
    const keys = m.calls.flat().map((r) => `${r.text}|${r.context}`);
    assert.equal(new Set(keys).size, keys.length);
  });
  it("reports neighbouring words whose ink boxes overlap without moving them", async () => {
    const l = await wrap("aa bb", {}, new FakeMeasurer({ ink: { "aa| b": { right: 28 } } }));
    assert.deepEqual(l.crowding, [{ sourceLine: 1, left: "aa", right: "bb", overlap: 3 }]);
  });
});

describe("source structure survives wrapping", () => {
  it("keeps explicit line breaks, wrapped lines and paragraphs apart", async () => {
    const l = await wrap("aa bb cc\ndd\n\nee", { contentWidth: 50 });
    assert.deepEqual(
      l.paragraphs.map((p) => p.lines.map((x) => [x.sourceLine, x.continuation])),
      [[[1, false], [1, true], [2, false]], [[4, false]]],
    );
    assert.deepEqual(l.paragraphs.map((p) => p.blankBefore), [0, 1]);
  });
  it("records each run's source line and column", async () => {
    const l = await wrap("  Dear  Zoë,\nok", { contentWidth: 500 });
    assert.deepEqual(lines(l).map((x) => x.runs.map((r) => [r.sourceLine, r.column])), [[[1, 3], [1, 9]], [[2, 1]]]);
  });
  it("lays out CRLF input identically to LF input", async () => {
    assert.deepEqual(await wrap("Dear William,\r\n\r\nThank you\r\n"), await wrap("Dear William,\n\nThank you\n"));
  });
  it("produces no lines for empty input", async () => {
    assert.deepEqual((await wrap("")).paragraphs, []);
  });
  it("collapses repeated spaces, drops trailing whitespace and indents only the first visual line", async () => {
    // fake space advance 5: 2 spaces = 10, 1 tab = 20
    assert.deepEqual(xs(await wrap("  aa    bb  \t\n\tcc", { tabSize: 4 })), [[20, 45], [30]]);
    const wrapped = await wrap("  aa bb cc", { contentWidth: 50 });
    assert.deepEqual(rows(wrapped), ["aa", "bb cc"]);
    assert.deepEqual(xs(wrapped), [[20], [10, 35]]);
  });
  it("keeps the complete text in order", async () => {
    const text = "Dear Zoë,\n\n“Coffee?” I’ll see what we can do <soon>!\nPoop stickers are a little bit rude…but kind.";
    const l = await wrap(text, { contentWidth: 80 });
    const expected = new Map(parseLetterText(text).flatMap((x) => (x.kind === "text" ? [[x.sourceLine, x.words.join(" ")] as const] : [])));
    assert.deepEqual(reconstructSource(l.paragraphs), expected);
  });
  it("is deterministic", async () => {
    const text = "Dear Zoë,\n\n“Coffee?” I’ll see what we can do <soon>!\n";
    assert.deepEqual(await wrap(text, { contentWidth: 120 }), await wrap(text, { contentWidth: 120 }));
  });
});
