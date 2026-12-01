import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GraphemeTooWideError, reconstructSource, wrapLetter, type WrappedLetter } from "../../src/letter/layout.js";
import type { LetterSettingsInput } from "../../src/letter/settings.js";
import { graphemes } from "../../src/letter/text.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

const settings: LetterSettingsInput = {
  page: { width: 612, height: 400 },
  margins: { top: 10, right: 10, bottom: 10, left: 10 },
  fontSize: 20,
  lineHeight: 30,
  paragraphSpacing: 12,
  inkSafety: 0, // exact fake metrics
  contentWidth: 100, // ten fake characters per line
};
const wrap = (text: string, m = new FakeMeasurer(), extra: LetterSettingsInput = {}) => wrapLetter(text, { ...settings, ...extra }, m);
const runs = (l: WrappedLetter) => l.paragraphs.flatMap((p) => p.lines.flatMap((x) => x.runs));
const rows = (l: WrappedLetter) => l.paragraphs.flatMap((p) => p.lines.map((x) => x.runs.map((r) => r.text).join(" ")));

describe("long tokens", () => {
  const url = "https://example.org/a-very-long/path?x=1&y=2";

  it("wraps a long URL at break opportunities without losing, duplicating or changing characters", async () => {
    const l = await wrap(`See ${url} now`);
    const frags = runs(l).filter((r) => r.fragment);
    assert.equal(frags.map((r) => r.text).join(""), url);
    for (const r of runs(l)) assert.ok(r.x + r.metrics.advance <= 110 + 1e-6, `${r.text} overflows`);
    // Every split falls just after a break character, never inside "https://".
    for (const f of frags.slice(0, -1)) assert.match(f.text, /[/\-?&=.]$/, f.text);
    assert.ok(!frags.some((f) => f.text === "https:/"), "should not split between the two slashes");
    assert.equal(reconstructSource(l.paragraphs).get(1), `See ${url} now`);
    assert.ok(!rows(l).some((r) => r.includes("‐")), "no hyphen is inserted");
  });

  it("marks fragments and their source columns", async () => {
    const l = await wrap(`See ${url}`);
    const frags = runs(l).filter((r) => r.fragment);
    assert.equal(frags[0]!.column, 5);
    let col = 5;
    for (const f of frags) {
      assert.equal(f.column, col);
      col += [...f.text].length;
      assert.equal(f.fragment!.parts, frags.length);
    }
  });

  it("falls back to grapheme boundaries when there is no break opportunity", async () => {
    const token = "abcdefghijklmnopqrstuvwxyz";
    const l = await wrap(token);
    assert.deepEqual(rows(l), ["abcdefghij", "klmnopqrst", "uvwxyz"]);
    assert.equal(runs(l).map((r) => r.text).join(""), token);
  });

  it("keeps combining marks and emoji sequences whole when splitting", async () => {
    const token = "é".repeat(9) + "👩‍👩‍👧".repeat(3) + "x".repeat(5);
    const l = await wrap(token);
    const parts = runs(l).map((r) => r.text);
    assert.equal(parts.join(""), token);
    for (const p of parts) {
      assert.ok(!/^́/.test(p), `fragment starts with a detached combining mark: ${JSON.stringify(p)}`);
      assert.ok(!/^‍/.test(p) && !/‍$/.test(p), "emoji ZWJ sequence was split");
      // each fragment is a whole number of the token's graphemes
      assert.equal(graphemes(p).map((g) => g.text).join(""), p);
    }
    const all = graphemes(token).map((g) => g.text);
    assert.deepEqual(parts.flatMap((p) => graphemes(p).map((g) => g.text)), all);
  });

  it("measures each fragment as it is drawn (line-final, no context) and the last one in context", async () => {
    const l = await wrap("abcdefghijklmno next");
    const [a, b, next] = runs(l);
    assert.equal(a!.context, null);
    assert.equal(b!.text, "klmno");
    assert.equal(b!.context, " n");
    assert.equal(next!.text, "next");
  });

  it("stops with a clear error when one grapheme is wider than the content width", async () => {
    const m = new FakeMeasurer({ advance: { W: 150, Wide: 400 } });
    await assert.rejects(wrap("ok\nWide", m), (e: unknown) => {
      assert.ok(e instanceof GraphemeTooWideError);
      assert.equal(e.grapheme, "W");
      assert.equal(e.sourceLine, 2);
      assert.equal(e.column, 1);
      assert.equal(e.availableWidth, 100);
      assert.match(e.message, /“W” \(U\+0057\) at line 2, column 1 is 150\.0pt wide.*100\.0pt/);
      return true;
    });
  });

  it("counts ink overhang when deciding that a fragment fits", async () => {
    // The whole token's advance fits (100) but its ink does not, so it is split.
    const m = new FakeMeasurer({ ink: { abcdefghij: { right: 104 } } });
    const l = await wrap("abcdefghij", m);
    assert.deepEqual(rows(l), ["abcdefghi", "j"]);
  });
});
