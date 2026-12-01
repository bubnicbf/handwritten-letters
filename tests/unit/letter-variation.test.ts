import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { horizontalGap, placePoints, boxPoints } from "../../src/letter/geometry.js";
import { reconstructSource, wrapLetter, type WrappedLetter } from "../../src/letter/layout.js";
import { paginate } from "../../src/letter/paginate.js";
import { contentBox, type LetterSettingsInput } from "../../src/letter/settings.js";
import { renderPageSvg } from "../../src/letter/svg.js";
import { parseLetterText } from "../../src/letter/text.js";
import { NATURAL, ZERO, random01, wordSizes, type VariationSettings } from "../../src/letter/variation.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

const long = readFileSync(new URL("../fixtures/letter-long.txt", import.meta.url), "utf8");
const fake = () => new FakeMeasurer({ charWidth: 8, baseSize: 17 });
const natural = (seed: string, extra: Partial<VariationSettings> = {}): LetterSettingsInput => ({ variation: { preset: "natural", seed, ...extra } });
const runs = (l: WrappedLetter) => l.paragraphs.flatMap((p) => p.lines.flatMap((x) => x.runs));
const lines = (l: WrappedLetter) => l.paragraphs.flatMap((p) => p.lines);
const rows = (l: WrappedLetter) => lines(l).map((x) => x.runs.map((r) => r.text).join(" "));
const svgs = (l: WrappedLetter) => {
  const { pages } = paginate(l);
  return pages.map((p) => renderPageSvg(p, pages.length, l.settings));
};
/** Only one layer switched on (nothing random and no ink checks unless given). */
const only = (layer: Partial<VariationSettings>): LetterSettingsInput => ({
  variation: { ...ZERO, preset: "natural", seed: "1", minInkGap: null, lineClearance: null, ...layer },
});

describe("Natural preset: seeds and the unvaried mode", () => {
  it("has the documented starting values", () => {
    assert.deepEqual(
      [NATURAL.lineStartOffset, NATURAL.baselineDrift, NATURAL.sizeVariation, NATURAL.wordSpacing, NATURAL.lineSpacing, NATURAL.tilt],
      [3, 2, 0.04, 0.12, 1.5, 0.75],
    );
  });
  it("reproduces the same pages for the same seed", async () => {
    const a = await wrapLetter(long, natural("7"), fake());
    const b = await wrapLetter(long, natural("7"), fake());
    assert.deepEqual(a, b);
    assert.deepEqual(svgs(a), svgs(b));
  });
  it("changes the layout visibly for a different seed", async () => {
    const a = svgs(await wrapLetter(long, natural("1"), fake()));
    const b = svgs(await wrapLetter(long, natural("2"), fake()));
    assert.notDeepEqual(a, b);
    const pose = async (seed: string) => runs(await wrapLetter(long, natural(seed), fake())).map((r) => [r.dy, r.size, r.angle]);
    const [p1, p2] = [await pose("1"), await pose("2")];
    const changed = p1.filter((p, i) => JSON.stringify(p) !== JSON.stringify(p2[i])).length;
    assert.ok(changed > p1.length / 2, `only ${changed} of ${p1.length} words changed`);
  });
  it("keeps the unvaried mode identical to the existing layout", async () => {
    const plain = await wrapLetter(long, {}, fake());
    const none = await wrapLetter(long, { variation: { preset: "none", seed: "99" } }, fake());
    assert.deepEqual(none.paragraphs, plain.paragraphs);
    for (const r of runs(none)) {
      assert.deepEqual([r.size, r.dy, r.angle, r.variation.gapFactor, r.variation.gapBeforeFactor, r.variation.inkGapAdded], [17, 0, 0, 1, 1, 0]);
    }
    for (const l of lines(none)) assert.deepEqual([l.variation.requestedOffset, l.variation.intervalDelta], [0, 0]);
  });
  it("uses a seeded hash, not a stream: values depend only on seed and key", () => {
    assert.equal(random01("1", "size", 3, "4:7"), random01("1", "size", 3, "4:7"));
    assert.notEqual(random01("1", "size", 3, "4:7"), random01("2", "size", 3, "4:7"));
    const u = Array.from({ length: 2000 }, (_, i) => random01("s", i));
    assert.ok(Math.min(...u) >= 0 && Math.max(...u) < 1);
    assert.ok(Math.abs(u.reduce((a, b) => a + b, 0) / u.length - 0.5) < 0.03);
  });
});

describe("Natural preset: random variation limits", () => {
  const seeds = Array.from({ length: 12 }, (_, i) => String(i + 1));
  it("keeps every layer within its limit", async () => {
    let sawTilt = 0;
    let sawSize = 0;
    for (const seed of seeds) {
      const l = await wrapLetter(long, natural(seed), fake());
      for (const line of lines(l)) {
        assert.ok(Math.abs(line.variation.requestedOffset) <= 3 + 1e-9, "start offset ≤ 3pt");
        assert.ok(Math.abs(line.variation.intervalDelta) <= 1.5 + 1e-9, "baseline interval change ≤ 1.5pt");
      }
      for (const r of runs(l)) {
        assert.ok(Math.abs(r.dy) <= 2 + 1e-9, `baseline drift ${r.dy}`);
        assert.ok(Math.abs(r.variation.sizeFactor - 1) <= 0.04 + 0.001, `size ${r.size}`);
        assert.ok(Math.abs(r.variation.gapFactor - 1) <= 0.12 + 1e-9, `gap factor ${r.variation.gapFactor}`);
        assert.ok(Math.abs(r.angle) <= 0.75 + 1e-9, `tilt ${r.angle}`);
        sawTilt = Math.max(sawTilt, Math.abs(r.angle));
        sawSize = Math.max(sawSize, Math.abs(r.variation.sizeFactor - 1));
      }
    }
    assert.ok(sawTilt > 0.3 && sawSize > 0.02, "the variation is actually exercised");
  });
  it("draws neighbouring word sizes from a smooth walk", () => {
    const words = Array.from({ length: 4000 }, (_, i) => ({ key: String(i) }));
    const f = wordSizes(NATURAL, 100, 0, words).map((s) => s / 100 - 1);
    const meanStep = f.slice(1).reduce((a, x, i) => a + Math.abs(x - f[i]!), 0) / (f.length - 1);
    // Independent uniform sizes in ±4% would step by 0.0267 on average.
    assert.ok(meanStep < 0.02, `mean step ${meanStep}`);
    assert.ok(Math.max(...f.map(Math.abs)) <= 0.04 + 1e-12);
  });
  it("places each word at the varied measured gap, plus only what the ink gap rule adds", async () => {
    const l = await wrapLetter(long, natural("3"), fake());
    for (const line of lines(l)) {
      for (let i = 1; i < line.runs.length; i++) {
        const a = line.runs[i - 1]!;
        const b = line.runs[i]!;
        const gap = b.x - (a.x + a.metrics.advance);
        assert.equal(b.variation.gapBeforeFactor, b.variation.reduced ? Math.min(1, a.variation.gapFactor) : a.variation.gapFactor);
        assert.ok(Math.abs(gap - (a.metrics.gap * b.variation.gapBeforeFactor + b.variation.inkGapAdded)) < 0.002, `${a.text} ${b.text}`);
      }
    }
  });
  it("lets the baseline drift smoothly: neighbouring words on a line stay close", async () => {
    const l = await wrapLetter(long, natural("4"), fake());
    for (const line of lines(l)) {
      for (let i = 1; i < line.runs.length; i++) {
        const a = line.runs[i - 1]!;
        const b = line.runs[i]!;
        // the curve's slope is bounded by 2π·(amplitude/wavelength) ≈ 0.03pt per pt
        assert.ok(Math.abs(b.dy - a.dy) <= 0.035 * (b.x - a.x) + 1e-6, `${a.dy} → ${b.dy} over ${b.x - a.x}`);
      }
    }
  });
});

describe("Natural preset: margins and clearance (separate from the random limits)", () => {
  it("reduces a start offset that would push ink across the left margin", async () => {
    const m = new FakeMeasurer({ charWidth: 8, baseSize: 17, ink: { joy: { left: -6 } } });
    let clamped = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const text = Array.from({ length: 8 }, () => "joy and more words to wrap the line again").join("\n");
      const l = await wrapLetter(text, only({ seed: String(seed), lineStartOffset: 3 }), m);
      const box = contentBox(l.settings);
      for (const line of lines(l)) {
        const first = line.runs[0]!;
        const left = first.x + first.metrics.ink!.left;
        assert.ok(left >= box.left + l.settings.inkSafety - 1e-9, `ink at ${left}`);
        if (line.variation.requestedOffset < line.variation.startOffset - 1e-9) clamped++;
      }
    }
    assert.ok(clamped > 0, "some negative offsets had to be reduced");
  });
  it("keeps tilted, offset ink inside the right margin", async () => {
    for (let seed = 1; seed <= 10; seed++) {
      const l = await wrapLetter(long, natural(String(seed)), fake());
      const box = contentBox(l.settings);
      for (const r of runs(l)) {
        const pts = placePoints(boxPoints(r.metrics.ink!), r);
        assert.ok(Math.max(...pts.map((p) => p.x)) <= box.right + 1e-6, `${r.text} crosses the right margin`);
      }
    }
  });
  it("adds space when tighter spacing would bring neighbouring ink closer than the minimum gap", async () => {
    // Measured gap 5pt; "aa" ink ends 1pt past its advance, so the font's own ink gap is 4pt.
    // Spacing shrunk by 50% would leave 1.5pt, below the 3pt minimum: 1.5pt is added back.
    const m = new FakeMeasurer({ charWidth: 8, baseSize: 17, ink: { aa: { right: 17 } } });
    for (let seed = 1; seed <= 30; seed++) {
      const l = await wrapLetter("aa bb", only({ seed: String(seed), wordSpacing: 0.5, minInkGap: 3 }), m);
      const [a, b] = runs(l);
      const gap = horizontalGap(placePoints(boxPoints(a!.metrics.ink!), a!), placePoints(boxPoints(b!.metrics.ink!), b!));
      assert.ok(gap >= 3 - 1e-6, `seed ${seed}: ink gap ${gap}`);
      if (a!.variation.gapFactor < 0.8) assert.ok(b!.variation.inkGapAdded > 0, "space was added back");
    }
  });
  it("does not force apart a pair the font itself sets closer than the minimum", async () => {
    // The font's own ink gap is 1pt (ink ends 4pt past the advance, gap 5pt): that stays the minimum.
    const m = new FakeMeasurer({ charWidth: 8, baseSize: 17, ink: { aa: { right: 20 } } });
    const l = await wrapLetter("aa bb", only({ minInkGap: 3 }), m);
    const [a, b] = runs(l);
    assert.equal(b!.variation.inkGapAdded, 0);
    const gap = horizontalGap(placePoints(boxPoints(a!.metrics.ink!), a!), placePoints(boxPoints(b!.metrics.ink!), b!));
    assert.ok(Math.abs(gap - 1) < 1e-6, `ink gap ${gap}`);
    const tighter = await wrapLetter("aa bb", only({ minInkGap: 3, wordSpacing: 0.5, seed: "3" }), m);
    const [ta, tb] = runs(tighter);
    const g2 = horizontalGap(placePoints(boxPoints(ta!.metrics.ink!), ta!), placePoints(boxPoints(tb!.metrics.ink!), tb!));
    assert.ok(g2 >= 1 - 1e-6, `variation made the pair tighter than the font: ${g2}`);
  });
  it("opens the line interval where descenders would meet the next line's ascenders, and counts it for page fit", async () => {
    const m = new FakeMeasurer({ charWidth: 8, baseSize: 17, ink: { gy: { bottom: 20 }, lk: { top: -15 } } });
    const settings = (extra: Partial<VariationSettings>) => ({ ...only(extra), lineHeight: 30, page: { width: 612, height: 792 } });
    const open = paginate(await wrapLetter("gy\nlk", settings({ lineClearance: 2 }), m));
    const [l1, l2] = open.pages[0]!.lines;
    // ink gap at 30pt would be 30 - 20 - 15 = -5: the interval grows to 37 for a 2pt clearance
    assert.ok(Math.abs(l2!.baseline - l1!.baseline - 37) < 1e-6, String(l2!.baseline - l1!.baseline));
    const closed = paginate(await wrapLetter("gy\nlk", settings({}), m));
    assert.equal(closed.pages[0]!.lines[1]!.baseline - closed.pages[0]!.lines[0]!.baseline, 30);
    // A page that fits two lines at the nominal interval but not with the added clearance:
    // first baseline 61.2 + 15.5, second at +30 (+37 with clearance), ink bottom 5.5 below it.
    const h = 61.2 + 15.5 + 33 + 5.5 + 61.2;
    const tight = paginate(await wrapLetter("gy\nlk", { ...settings({ lineClearance: 2 }), page: { width: 612, height: h } }, m));
    assert.equal(tight.pages.length, 2);
  });
});

describe("Natural preset: stability, wrapping and pages", () => {
  it("keeps a word's own variation when it wraps to another line", async () => {
    const a = await wrapLetter(long, natural("5"), fake());
    const b = await wrapLetter(long, { ...natural("5"), contentWidth: 380 }, fake());
    const byKey = (l: WrappedLetter) => new Map(runs(l).filter((r) => !r.fragment && !r.variation.reduced).map((r) => [`${r.sourceLine}:${r.column}`, [r.size, r.variation.gapFactor]]));
    const ka = byKey(a);
    let compared = 0;
    for (const [k, v] of byKey(b)) {
      if (ka.has(k)) {
        assert.deepEqual(v, ka.get(k), k);
        compared++;
      }
    }
    assert.ok(compared > 500);
    assert.notDeepEqual(rows(a), rows(b));
  });
  it("keeps a line's variation when it moves to another page", async () => {
    const a = await wrapLetter(long, natural("6"), fake());
    const b = await wrapLetter(long, { ...natural("6"), page: { width: 612, height: 600 } }, fake());
    assert.deepEqual(lines(a).map((l) => l.variation), lines(b).map((l) => l.variation));
    assert.notDeepEqual(paginate(a).pages.length, paginate(b).pages.length);
  });
  it("changes some line breaks compared with the unvaried layout", async () => {
    const none = rows(await wrapLetter(long, {}, fake()));
    let changed = 0;
    for (let seed = 1; seed <= 5; seed++) if (JSON.stringify(rows(await wrapLetter(long, natural(String(seed)), fake()))) !== JSON.stringify(none)) changed++;
    assert.ok(changed >= 1);
  });
  it("preserves the full text in order, keeps lines inside the bottom margin and the closing together", async () => {
    const expected = new Map(parseLetterText(long).flatMap((x) => (x.kind === "text" ? [[x.sourceLine, x.words.join(" ")] as const] : [])));
    for (let seed = 1; seed <= 12; seed++) {
      const l = await wrapLetter(long, natural(String(seed)), fake());
      assert.deepEqual(reconstructSource(l.paragraphs), expected);
      const { pages } = paginate(l);
      const box = contentBox(l.settings);
      for (const p of pages) {
        assert.ok(p.lines.length > 0);
        for (const pl of p.lines) assert.ok(pl.baseline + pl.line.inkBottom <= box.bottom + 1e-6);
        for (let i = 1; i < p.lines.length; i++) assert.ok(p.lines[i]!.baseline > p.lines[i - 1]!.baseline);
      }
      const pageOf = (text: string) => pages.findIndex((p) => p.lines.some((pl) => pl.line.runs.map((r) => r.text).join(" ") === text));
      assert.equal(pageOf("With love,"), pageOf("Grandma Zoë"), `seed ${seed}: the closing was split`);
      const ps = pages.findIndex((p) => p.lines.some((pl) => pl.line.runs[0]?.text === "P.S."));
      assert.ok(ps >= pageOf("Grandma Zoë"), "the postscript follows the closing");
    }
  });
  it("moves a closing to the next page together when it does not fit at the bottom", async () => {
    let moved = 0;
    for (let n = 20; n <= 27; n++) for (let seed = 1; seed <= 3; seed++) {
      const body = Array.from({ length: n }, (_, i) => `Line ${i + 1} of the letter.`).join("\n");
      const l = await wrapLetter(`${body}\n\nYour friend,\n\nSanta Claus`, natural(String(seed)), fake());
      const { pages, notes } = paginate(l);
      const pageOf = (t: string) => pages.findIndex((p) => p.lines.some((pl) => pl.line.runs.map((r) => r.text).join(" ") === t));
      assert.equal(pageOf("Your friend,"), pageOf("Santa Claus"));
      if (notes.some((n) => n.rule === "keep-closing")) moved++;
    }
    assert.ok(moved > 0, "at least one seed needs the closing moved");
  });
});
