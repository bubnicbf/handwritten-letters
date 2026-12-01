import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { auditInk, pageInk } from "../../src/letter/audit.js";
import { boundsOf, boxPoints, horizontalGap, placePoints } from "../../src/letter/geometry.js";
import { ownInkGap, reconstructSource, wrapLetter, type WrappedLetter } from "../../src/letter/layout.js";
import { paginate, type Page } from "../../src/letter/paginate.js";
import { renderLetter } from "../../src/letter/render-letter.js";
import { contentBox, resolveLetterSettings, type LetterSettingsInput } from "../../src/letter/settings.js";
import { parseLetterText } from "../../src/letter/text.js";
import { NATURAL, ZERO, normaliseSeed, resolveVariation, tiltJitter, VariationSettingsError, type VariationInput } from "../../src/letter/variation.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

const long = readFileSync(new URL("../fixtures/letter-long.txt", import.meta.url), "utf8");
const sample = readFileSync(new URL("../fixtures/letter-sample.txt", import.meta.url), "utf8");
const fake = () => new FakeMeasurer({ charWidth: 8, baseSize: 17 });
const natural = (seed: string, extra: Omit<VariationInput, "preset" | "seed"> = {}): LetterSettingsInput => ({ variation: { preset: "natural", seed, ...extra } });
const zero = (seed?: string): LetterSettingsInput => ({ variation: { preset: "zero", seed } });
const sourceText = (text: string) =>
  new Map(parseLetterText(text).flatMap((l) => (l.kind === "text" ? [[l.sourceLine, l.words.join(" ")] as const] : [])));

/** Everything that decides where ink lands: page, line, word, origin, baseline, offset, size, angle. */
function geometry(pages: readonly Page[]) {
  return pages.flatMap((p) =>
    p.lines.flatMap((l, li) => l.line.runs.map((r) => [p.number, li, r.sourceLine, r.column, r.text, r.x, l.baseline, r.dy, r.size, r.angle] as const)),
  );
}
async function layout(text: string, settings: LetterSettingsInput, measurer = fake()) {
  const letter = await wrapLetter(text, settings, measurer);
  return { letter, ...paginate(letter) };
}
const placed = (pages: readonly Page[]) =>
  reconstructSource([{ index: 0, kind: "body", blankBefore: 0, keepWithNext: false, lines: pages.flatMap((p) => p.lines.map((l) => l.line)) }]);
const allRuns = (l: WrappedLetter) => l.paragraphs.flatMap((p) => p.lines.flatMap((x) => x.runs));

describe("reproducibility", () => {
  it("reproduces word geometry, line breaks and page breaks for the same seed across separate runs", async () => {
    for (const seed of ["1", "7", "lighthouse"]) {
      // Separate measurers and separate layout passes: nothing is shared between the runs.
      const a = await layout(long, natural(seed), fake());
      const b = await layout(long, natural(seed), fake());
      assert.deepEqual(geometry(b.pages), geometry(a.pages), `seed ${seed}`);
      assert.deepEqual(b.notes, a.notes);
      const ra = await renderLetter(long, natural(seed), { measurer: fake() });
      const rb = await renderLetter(long, natural(seed), { measurer: fake() });
      assert.deepEqual(rb.svgs, ra.svgs);
      assert.match(ra.svgs[0]!, new RegExp(`data-variation="natural" data-seed="${seed}"`));
    }
  });

  it("changes word geometry and line assignments for a different seed", async () => {
    const a = await layout(long, natural("1"));
    const b = await layout(long, natural("2"));
    const ga = geometry(a.pages);
    const gb = geometry(b.pages);
    assert.notDeepEqual(gb, ga);
    // Line breaks: which words start each line.
    const starts = (pages: readonly Page[]) => pages.flatMap((p) => p.lines.map((l) => `${l.line.runs[0]!.sourceLine}:${l.line.runs[0]!.column}`));
    assert.notDeepEqual(starts(b.pages), starts(a.pages), "some line breaks move");
    const poses = (g: typeof ga) => new Map(g.map((r) => [`${r[2]}:${r[3]}`, [r[7], r[8], r[9]]]));
    const pa = poses(ga);
    let changed = 0;
    for (const [k, v] of poses(gb)) if (JSON.stringify(v) !== JSON.stringify(pa.get(k))) changed++;
    assert.ok(changed > gb.length * 0.8, `only ${changed} of ${gb.length} words changed pose`);
  });

  it("accepts any non-empty seed text and uses 1 when the seed is omitted", async () => {
    assert.equal(normaliseSeed(undefined), "1");
    assert.equal(normaliseSeed(7), "7");
    assert.equal(normaliseSeed("  7 "), "7");
    assert.equal(normaliseSeed("Zoë’s letter"), "Zoë’s letter");
    assert.throws(() => normaliseSeed("  "), VariationSettingsError);
    assert.throws(() => normaliseSeed("x".repeat(65)), VariationSettingsError);
    assert.throws(() => normaliseSeed("a\nb"), VariationSettingsError);
    const omitted = await layout(sample, { variation: { preset: "natural" } });
    const one = await layout(sample, natural("1"));
    assert.deepEqual(geometry(omitted.pages), geometry(one.pages));
    // Seeds compare as text: "07" is not "7".
    const seven = await layout(long, natural("7"));
    const oseven = await layout(long, natural("07"));
    assert.notDeepEqual(geometry(oseven.pages), geometry(seven.pages));
    const numeric = await layout(long, { variation: { preset: "natural", seed: 7 } });
    assert.deepEqual(geometry(numeric.pages), geometry(seven.pages));
  });

  it("keeps a word's size and spacing choice when it is forced onto the next line", async () => {
    const wide = await wrapLetter(sample, natural("3"), fake());
    const firstLine = wide.paragraphs.flatMap((p) => p.lines).find((l) => l.runs.length >= 3)!;
    const last = firstLine.runs.at(-1)!;
    const box = contentBox(wide.settings);
    // Narrow the content width so the last word of that line no longer fits and wraps.
    const narrowed = await wrapLetter(sample, { ...natural("3"), contentWidth: last.x - box.left + 1 }, fake());
    const lines = narrowed.paragraphs.flatMap((p) => p.lines);
    const moved = lines.find((l) => l.runs.some((r) => r.sourceLine === last.sourceLine && r.column === last.column))!;
    const run = moved.runs.find((r) => r.column === last.column)!;
    assert.equal(moved.runs[0], run, "the word now starts a line");
    assert.equal(run.size, last.size);
    assert.equal(run.variation.gapFactor, last.variation.gapFactor);
    assert.equal(run.variation.sizeFactor, last.variation.sizeFactor);
    // Every other word keeps its own choices too.
    const before = new Map(allRuns(wide).map((r) => [`${r.sourceLine}:${r.column}`, [r.size, r.variation.gapFactor]]));
    for (const r of allRuns(narrowed)) if (!r.fragment) assert.deepEqual([r.size, r.variation.gapFactor], before.get(`${r.sourceLine}:${r.column}`));
  });

  it("keeps a line's geometry when it is moved to the next page", async () => {
    const tall = await layout(long, natural("4"));
    const short = await layout(long, { ...natural("4"), page: { width: 612, height: 600 } });
    assert.ok(short.pages.length > tall.pages.length);
    const key = (l: { line: { sourceLine: number; runs: { column: number }[] } }) => `${l.line.sourceLine}:${l.line.runs[0]!.column}`;
    const shape = (l: Page["lines"][number]) => [l.line.variation, l.line.runs.map((r) => [r.text, r.x, r.dy, r.size, r.angle, r.variation.gapFactor])];
    const pageOf = new Map(tall.pages.flatMap((p) => p.lines.map((l) => [key(l), { page: p.number, shape: shape(l) }])));
    let movedLines = 0;
    for (const p of short.pages) {
      for (const l of p.lines) {
        const t = pageOf.get(key(l))!;
        assert.deepEqual(shape(l), t.shape, key(l));
        if (t.page !== p.number) movedLines++;
      }
    }
    assert.ok(movedLines > 10, `only ${movedLines} lines changed page`);
  });
});

describe("final ink geometry and its corrections", () => {
  it("places each run's ink in page coordinates exactly as the SVG transform draws it", async () => {
    const r = await renderLetter("Thank you kindly", natural("2", { tilt: 5, tiltJitter: 5 }), { measurer: fake() });
    const line = r.pages[0]!.lines[0]!;
    for (const run of line.line.runs) {
      const svgY = line.baseline + run.dy;
      assert.ok(run.angle !== 0);
      assert.match(r.svgs[0]!, new RegExp(`y="${+svgY.toFixed(3)}"[^>]*transform="rotate\\(${run.angle} ${run.x} ${+svgY.toFixed(3)}\\)"`));
      // The top-left ink corner, rotated by the SVG matrix rotate(a, x, y) = T(x,y)·R(a)·T(-x,-y).
      const ink = run.metrics.ink!;
      const a = (run.angle * Math.PI) / 180;
      const px = run.x + ink.left * Math.cos(a) - ink.top * Math.sin(a);
      const py = svgY + ink.left * Math.sin(a) + ink.top * Math.cos(a);
      const pts = pageInk(run, line.baseline)!;
      assert.ok(pts.some((q) => Math.abs(q.x - px) < 1e-9 && Math.abs(q.y - py) < 1e-9));
    }
    assert.deepEqual(r.inkAudit.problems, []);
  });

  it("reduces the transform of a word that fits upright but crosses the right margin once rotated", async () => {
    // "TALL" has 40pt ascenders and ink that ends at its advance; a positive (clockwise)
    // tilt swings its top to the right by 40·sin(angle).
    const m = new FakeMeasurer({ charWidth: 8, baseSize: 17, ink: { TALL: { top: -40 } } });
    const tilt = { tilt: 6, tiltJitter: 6, wordSpacing: 0, minInkGap: 1.5 };
    let seed = 1;
    // A seed that tilts "TALL" (column 4) clockwise by at least 4° and leaves "ab" (column 1) nearly upright.
    const pick = (key: string) => tiltJitter(resolveVariation({ preset: "natural", seed: String(seed), ...tilt }), key);
    while (pick("1:4") < 4 || Math.abs(pick("1:1")) > 0.2) seed++;
    const flat = { ...natural(String(seed), { ...tilt, lineStartOffset: 0, baselineDrift: 0, sizeVariation: 0, lineSpacing: 0 }) };
    const upright = await wrapLetter("ab TALL", { ...flat, variation: { ...flat.variation, tilt: 0, tiltJitter: 0 } }, m);
    const t = upright.paragraphs[0]!.lines[0]!.runs[1]!;
    const s = resolveLetterSettings(flat);
    // Content width: TALL fits upright with 0.2pt to spare after the ink safety allowance.
    const contentWidth = t.x + t.metrics.ink!.right + s.inkSafety + 0.2 - s.margins.left;
    const r = await renderLetter("ab TALL", { ...flat, contentWidth }, { measurer: m });
    const box = contentBox(r.letter.settings);
    const line = r.pages[0]!.lines[0]!;
    assert.equal(line.line.runs.length, 2, "TALL stays on the line");
    const run = line.line.runs[1]!;
    // Rotated at its planned angle, the ink would cross the margin ...
    const planned = tiltJitter(r.letter.settings.variation, "1:4");
    const wouldBe = boundsOf(placePoints(boxPoints(run.metrics.ink!), { x: run.x, dy: run.dy, angle: planned }));
    assert.ok(wouldBe.right > box.right, `rotated ink right ${wouldBe.right} vs margin ${box.right}`);
    // ... so the transform was reduced and the final ink is inside.
    assert.equal(run.variation.reduced, true);
    assert.equal(run.angle, 0);
    assert.ok(boundsOf(pageInk(run, line.baseline)!).right <= box.right);
    assert.deepEqual(r.inkAudit.problems, []);
    // With no room even upright, the word moves to the next line instead.
    const tighter = await renderLetter("ab TALL", { ...flat, contentWidth: contentWidth - 1 }, { measurer: m });
    assert.deepEqual(tighter.pages[0]!.lines.map((l) => l.line.runs.map((w) => w.text)), [["ab"], ["TALL"]]);
    assert.deepEqual(tighter.inkAudit.problems, []);
  });

  it("separates two neighbouring runs whose rotated ink would collide", async () => {
    // "ab" ink reaches 3pt past its advance; "gq" hangs 30pt below the baseline from its left edge.
    // Upright, the font's own gap is 5 - 3 = 2pt. Rotating "gq" clockwise swings its descender
    // left by 30·sin(angle) — into "ab" — unless space is added.
    const m = new FakeMeasurer({ charWidth: 8, baseSize: 17, ink: { ab: { right: 19, bottom: 30 }, gq: { bottom: 30 } } });
    const own = ownInkGap((await m.measure([{ text: "ab", context: " g", size: 17 }]))[0]!, await m.measure([{ text: "gq", context: null, size: 17 }]));
    assert.ok(Math.abs(own - 2) < 1e-9, `own gap ${own}`);
    const tilt = { tilt: 8, tiltJitter: 8, wordSpacing: 0, lineStartOffset: 0, baselineDrift: 0, sizeVariation: 0, lineSpacing: 0 };
    let seed = 1;
    while (tiltJitter(resolveVariation({ preset: "natural", seed: String(seed), ...tilt }), "1:4") < 6) seed++;
    const unchecked = await wrapLetter("ab gq", natural(String(seed), { ...tilt, minInkGap: null }), m);
    const [ua, ub] = unchecked.paragraphs[0]!.lines[0]!.runs;
    const collided = horizontalGap(placePoints(boxPoints(ua!.metrics.ink!), ua!), placePoints(boxPoints(ub!.metrics.ink!), ub!));
    assert.ok(collided < 0, `without the check the rotated ink overlaps (${collided})`);
    const r = await renderLetter("ab gq", natural(String(seed), { ...tilt, minInkGap: 1.5 }), { measurer: m });
    const line = r.pages[0]!.lines[0]!;
    const [a, b] = line.line.runs;
    assert.ok(b!.angle > 5, "the tilt is kept");
    assert.ok(b!.variation.inkGapAdded > 0);
    // In line coordinates (the rows the layout measured) the gap is exactly the minimum ...
    const gap = horizontalGap(placePoints(boxPoints(a!.metrics.ink!), a!), placePoints(boxPoints(b!.metrics.ink!), b!));
    assert.ok(gap >= 1.5 - 0.01, `final gap ${gap}`);
    // ... and on the page, sampled in other 1pt rows, it stays within the sampling error of a tilted edge.
    const onPage = horizontalGap(pageInk(a!, line.baseline)!, pageInk(b!, line.baseline)!);
    assert.ok(onPage >= 1.5 - Math.tan((8 * Math.PI) / 180) - 0.01, `page gap ${onPage}`);
    assert.deepEqual(r.inkAudit.problems, []);
  });

  it("adds clearance between adjacent lines whose ink would touch, in both modes, and rechecks the page fit", async () => {
    const m = new FakeMeasurer({ charWidth: 8, baseSize: 17, ink: { gy: { bottom: 20 }, lk: { top: -15 } } });
    for (const [settings, clearance] of [
      [zero(), 0],
      [natural("1"), 1],
    ] as const) {
      const r = await renderLetter("gy\nlk", { ...settings, lineHeight: 30 }, { measurer: m });
      const [l1, l2] = r.pages[0]!.lines;
      const top = boundsOf(pageInk(l2!.line.runs[0]!, l2!.baseline)!).top;
      const bottom = boundsOf(pageInk(l1!.line.runs[0]!, l1!.baseline)!).bottom;
      // Silhouettes are sampled in 1pt columns, so tilted edges may sit a little closer than the column gap.
      assert.ok(top - bottom >= clearance - 0.1, `${JSON.stringify(settings.variation)}: lines ${top - bottom}pt apart`);
      assert.ok(l2!.baseline - l1!.baseline > 30, "the interval grew");
      assert.ok(r.inkAudit.closestLines >= clearance - 0.01);
      assert.deepEqual(r.inkAudit.problems, []);
    }
    // The extra clearance counts for page fit: a page that holds both lines only at the nominal interval.
    // (zero clearance: the lines need 30 + 5 = 35pt; the page gives 32)
    const h = 61.2 + 15.5 + 30 + 5.5 + 61.2 + 2;
    const tight = await renderLetter("gy\nlk", { ...zero(), lineHeight: 30, page: { width: 612, height: h } }, { measurer: m });
    assert.equal(tight.pages.length, 2);
    assert.deepEqual(tight.inkAudit.problems, []);
  });

  it("reports ink that crosses a margin, collides with its neighbour or with the line above", async () => {
    const r = await renderLetter("one two\nthree", natural("1"), { measurer: fake() });
    assert.deepEqual(r.inkAudit.problems, []);
    const box = contentBox(r.letter.settings);
    const broken = structuredClone(r.pages);
    const [l1, l2] = broken[0]!.lines;
    l1!.line.runs[0]!.x = box.left - 2; // crosses the left margin
    l1!.line.runs[1]!.x = l1!.line.runs[0]!.x + 4; // overlaps "one"
    l2!.baseline = l1!.baseline + 3; // sits on the line above
    const audit = auditInk(broken, r.letter.settings);
    const kinds = new Set(audit.problems.map((p) => p.kind));
    assert.ok(kinds.has("margin-left") && kinds.has("neighbour") && kinds.has("lines"), JSON.stringify(audit.problems));
    const right = structuredClone(r.pages);
    right[0]!.lines[0]!.line.runs[1]!.x = box.right;
    right[0]!.lines[1]!.baseline = box.bottom + 10;
    const k2 = new Set(auditInk(right, r.letter.settings).problems.map((p) => p.kind));
    assert.ok(k2.has("margin-right") && k2.has("margin-bottom"));
    const up = structuredClone(r.pages);
    up[0]!.lines[0]!.baseline = box.top;
    assert.ok(auditInk(up, r.letter.settings).problems.some((p) => p.kind === "margin-top"));
  });

  it("passes the final ink check on the long fixture for many seeds and in zero mode", async () => {
    for (const settings of [zero(), ...Array.from({ length: 10 }, (_, i) => natural(String(i + 1)))]) {
      const r = await renderLetter(long, settings, { measurer: fake() });
      assert.deepEqual(r.inkAudit.problems, []);
      assert.ok(r.inkAudit.neighbourPairs > 500 && r.inkAudit.linePairs > 50);
      assert.ok(r.inkAudit.closestMargin >= 0);
    }
  });
});

describe("zero variation", () => {
  it("turns every randomized layer off and keeps the ink checks on", () => {
    for (const input of [{ preset: "zero" as const }, { preset: "none" as const }, { preset: "zero" as const, seed: "9", tilt: 3, wordSpacing: 0.5 }]) {
      const v = resolveVariation(input);
      assert.equal(v.preset, "zero");
      assert.deepEqual(
        [v.lineStartOffset, v.baselineDrift, v.sizeVariation, v.sizeCorrelation, v.wordSpacing, v.lineSpacing, v.tilt, v.tiltJitter, v.seed],
        [0, 0, 0, 0, 0, 0, 0, 0, ""],
      );
      assert.deepEqual([v.minInkGap, v.lineClearance], [ZERO.minInkGap, ZERO.lineClearance]);
      assert.ok(v.minInkGap !== null && v.lineClearance !== null);
    }
    assert.equal(resolveLetterSettings({}).variation.preset, "zero", "the library default is zero variation");
  });

  it("does not depend on the seed", async () => {
    const base = await renderLetter(long, zero(), { measurer: fake() });
    for (const seed of ["1", "2", "99", "lighthouse"]) {
      const r = await renderLetter(long, zero(seed), { measurer: fake() });
      assert.deepEqual(r.svgs, base.svgs, `seed ${seed}`);
      assert.deepEqual(geometry(r.pages), geometry(base.pages));
    }
    assert.doesNotMatch(base.svgs.join(""), /data-seed|rotate\(|style="font-size/);
    assert.match(base.svgs[0]!, /data-variation="zero"/);
  });

  it("draws every word upright, at the base size, on the nominal baseline and at the measured spacing", async () => {
    const r = await renderLetter(long, zero("5"), { measurer: fake() });
    for (const p of r.pages) {
      for (const l of p.lines) {
        // (startOffset may show the ink safety allowance applied at the left margin; nothing random.)
        assert.deepEqual([l.line.variation.requestedOffset, l.line.variation.intervalDelta], [0, 0]);
        for (const [i, w] of l.line.runs.entries()) {
          assert.deepEqual([w.size, w.dy, w.angle, w.variation.gapFactor, w.variation.gapBeforeFactor, w.variation.inkGapAdded], [17, 0, 0, 1, 1, 0]);
          if (i > 0) {
            const prev = l.line.runs[i - 1]!;
            assert.ok(Math.abs(w.x - (prev.x + prev.metrics.advance + prev.metrics.gap)) < 0.002);
          }
        }
      }
    }
  });

  it("matches the layout without any variation or ink checks when no ink comes too close", async () => {
    const plain = await layout(long, { variation: { preset: "zero", minInkGap: null, lineClearance: null } });
    const z = await layout(long, zero());
    assert.deepEqual(geometry(z.pages), geometry(plain.pages));
    assert.deepEqual(z.notes, plain.notes);
  });

  it("keeps the complete source text in order in both modes", async () => {
    for (const text of [sample, long]) {
      for (const settings of [zero(), natural("1"), natural("8")]) {
        const { pages } = await layout(text, settings);
        assert.deepEqual(placed(pages), sourceText(text));
      }
    }
  });

  it("keeps the Natural preset's starting values", () => {
    assert.deepEqual(
      [NATURAL.lineStartOffset, NATURAL.baselineDrift, NATURAL.sizeVariation, NATURAL.wordSpacing, NATURAL.minInkGap, NATURAL.lineSpacing, NATURAL.lineClearance, NATURAL.tilt],
      [3, 2, 0.04, 0.12, 1.5, 1.5, 1, 0.75],
    );
  });
});
