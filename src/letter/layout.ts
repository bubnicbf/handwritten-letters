import { boundsOf, horizontalGap, placePoints, placedBox, boxPoints, type Placement, type Pt } from "./geometry.js";
import { contentBox, resolveLetterSettings, type LetterSettings, type LetterSettingsInput } from "./settings.js";
import { letterStructure, type ParagraphKind } from "./structure.js";
import { codePointLength, codePoints, firstCodePoint, graphemes, parseLetterText, type InputLine, type TextLine } from "./text.js";
import { clamp, gapFactor, lineVariation, tiltJitter, wordSizes, type LineVariation } from "./variation.js";

/**
 * A run to shape: a word (or a fragment of a long token), optionally followed
 * by hidden context (a space and the next word's first character) that is
 * shaped but never drawn, at a given font size.
 */
export interface RunRequest {
  text: string;
  /** Context after the run, e.g. " C"; null at the end of a line. */
  context: string | null;
  /** Font size in points; the base size when omitted. */
  size?: number;
}

export interface InkBox {
  /** Relative to the run's origin (x) and baseline (y), in points. */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A grapheme cluster of a run that Chromium drew with a font other than the face. */
export interface GraphemeFallback {
  /** UTF-16 offset of the grapheme in the run text. */
  index: number;
  text: string;
  fonts: string[];
}

export interface RunMetrics {
  /** Pen advance of the run's own glyphs (context excluded). */
  advance: number;
  /** Advance of the context space, i.e. the word gap. 0 without context. */
  gap: number;
  /** Visible ink of the run; null if it draws nothing. */
  ink: InkBox | null;
  /** Ink silhouette (row and column extremes), relative to origin and baseline. */
  points?: Pt[];
  /** Graphemes of the run's own text that fell back to another font. */
  fallback?: GraphemeFallback[];
}

export interface Measurer {
  /** Metrics for each request, in order. Must be deterministic. */
  measure(runs: readonly RunRequest[]): Promise<RunMetrics[]>;
}

/** The variation a run was given (all zero/one in the unvaried mode). */
export interface RunVariation {
  /** Rendered size / base size. */
  sizeFactor: number;
  /** Factor assigned to the measured gap after this run. */
  gapFactor: number;
  /** Factor actually used for the gap before this run (the previous run's, or ≤ 1 when reduced). */
  gapBeforeFactor: number;
  /** Extra points added to the gap before this run to keep the minimum ink gap. */
  inkGapAdded: number;
  /**
   * Smallest allowed gap between the previous run's ink and this run's ink,
   * in points: the minimum ink gap or the pair's own gap at the font's
   * spacing, whichever is smaller. Null for a line's first run or with the
   * ink-gap check off.
   */
  requiredInkGap: number | null;
  /** True when tilt and spacing variation were dropped so the run fits its line. */
  reduced: boolean;
}

export interface PlacedRun {
  text: string;
  context: string | null;
  /** Font size in points. */
  size: number;
  /** Origin of the run's first glyph, in points. */
  x: number;
  /** Baseline offset from the line's nominal baseline (+ = down), in points. */
  dy: number;
  /** Rotation around the run's baseline origin, degrees (+ = clockwise, as in SVG). */
  angle: number;
  metrics: RunMetrics;
  variation: RunVariation;
  sourceLine: number;
  /** 1-based code-point column of the run's first character in its source line. */
  column: number;
  /** Set when a long token was split: this run is part `part` of `parts`. */
  fragment?: { part: number; parts: number };
}

export interface VisualLine {
  sourceLine: number;
  /** True when this line continues a wrapped input line. */
  continuation: boolean;
  runs: PlacedRun[];
  /** Highest ink above the nominal baseline (≤ 0) and lowest below it (≥ 0), with the ink safety, in points. */
  inkTop: number;
  inkBottom: number;
  /** Final ink silhouette of the whole line, relative to its nominal baseline (for line clearance). */
  inkPoints: Pt[];
  variation: { requestedOffset: number; startOffset: number; intervalDelta: number };
}

export interface WrappedParagraph {
  index: number;
  kind: ParagraphKind;
  blankBefore: number;
  keepWithNext: boolean;
  lines: VisualLine[];
}

export interface Crowding {
  sourceLine: number;
  left: string;
  right: string;
  /** How far the left run's ink box reaches past the right run's ink box. */
  overlap: number;
}

export interface WrappedLetter {
  settings: LetterSettings;
  paragraphs: WrappedParagraph[];
  trailingBlank: number;
  /** Ascent of typical ascenders, used to place the first baseline on a page. */
  ascent: number;
  spaceAdvance: number;
  crowding: Crowding[];
}

export class GraphemeTooWideError extends Error {
  constructor(
    readonly grapheme: string,
    readonly sourceLine: number,
    readonly column: number,
    readonly neededWidth: number,
    readonly availableWidth: number,
  ) {
    super(
      `“${grapheme}” (${codePoints(grapheme)}) at line ${sourceLine}, column ${column} is ${neededWidth.toFixed(1)}pt wide ` +
        `including its ink, but the content width is only ${availableWidth.toFixed(1)}pt, so it cannot fit even on an empty line. ` +
        `Widen the content area, narrow the margins or reduce the font size.`,
    );
    this.name = "GraphemeTooWideError";
  }
}

export interface FallbackDiagnostic {
  text: string;
  codePoints: string;
  sourceLine: number;
  column: number;
  fonts: string[];
}

export class FallbackGlyphError extends Error {
  constructor(
    readonly faceName: string,
    readonly diagnostics: FallbackDiagnostic[],
  ) {
    const shown = diagnostics.slice(0, 20).map(
      (d) => `  line ${d.sourceLine}, column ${d.column}: “${d.text}” ${d.codePoints} → drawn with ${d.fonts.join(", ")}`,
    );
    super(
      `${faceName} has no glyph for ${diagnostics.length} character${diagnostics.length === 1 ? "" : "s"} in the letter; ` +
        `Chromium would draw ${diagnostics.length === 1 ? "it" : "them"} with another font. No SVG was written.\n` +
        shown.join("\n") +
        (diagnostics.length > 20 ? `\n  … and ${diagnostics.length - 20} more` : "") +
        `\nReplace or remove these characters, or use a face that has them.`,
    );
    this.name = "FallbackGlyphError";
  }
}

/** Measurement of a neutral space, used for indentation. */
export const SPACE_PROBE: RunRequest = { text: "n", context: " n" };
/** Typical ascenders, used for the first baseline on each page. */
export const ASCENT_PROBE: RunRequest = { text: "Hlbdk", context: null };

const EPS = 1e-6;

/** Hidden context for a run followed by `next` on the same line. */
export function contextFor(next: string | undefined): string | null {
  return next !== undefined ? ` ${firstCodePoint(next)}` : null;
}

export const runKey = (r: RunRequest): string => JSON.stringify([r.text, r.context, r.size ?? null]);

/** Characters after which a long token may break (URLs, paths, compounds). */
const BREAK_AFTER = new Set([..."/-‐‑–—?&=_.,;:#~+|\\@"]);

/** Measurement cache: each distinct run is measured once, in batches. */
export class RunCache {
  private readonly metrics = new Map<string, RunMetrics>();
  constructor(
    private readonly measurer: Measurer,
    private readonly baseSize: number,
  ) {}
  private norm(r: RunRequest): RunRequest {
    return r.size === undefined || r.size === this.baseSize ? { text: r.text, context: r.context } : r;
  }
  async ensure(runs: readonly RunRequest[]): Promise<void> {
    const missing = new Map<string, RunRequest>();
    for (const raw of runs) {
      const r = this.norm(raw);
      if (!this.metrics.has(runKey(r))) missing.set(runKey(r), r);
    }
    if (missing.size === 0) return;
    const list = [...missing.values()];
    const measured = await this.measurer.measure(list);
    list.forEach((r, i) => this.metrics.set(runKey(r), measured[i]!));
  }
  get(text: string, context: string | null, size?: number): RunMetrics {
    const m = this.metrics.get(runKey(this.norm({ text, context, size })));
    if (!m) throw new Error(`Run not measured: ${JSON.stringify([text, context, size])}`);
    return m;
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;

interface WordPlan {
  text: string;
  column: number;
  size: number;
  key: string;
  gapFactor: number;
  tiltJitter: number;
  context: string | null;
}

/**
 * Wrap every input line within the content width. A run fits if both its
 * advance and its final (offset, rotated) visible ink end inside the right
 * margin, in every form it may be drawn in (followed by the next word, or
 * ending the line). Sizes and spacing are chosen before wrapping.
 */
export async function wrapLetter(
  text: string | readonly InputLine[],
  settingsInput: LetterSettingsInput | LetterSettings,
  measurer: Measurer,
): Promise<WrappedLetter> {
  const settings = resolveLetterSettings(settingsInput);
  const v = settings.variation;
  const input = typeof text === "string" ? parseLetterText(text) : text;
  const structure = letterStructure(input);
  const box = contentBox(settings);
  const cache = new RunCache(measurer, settings.fontSize);

  // Plan every word's own variation from its source position, so it does not
  // change if the word moves to another line or the line to another page.
  const plans = new Map<TextLine, WordPlan[]>();
  for (const p of structure.paragraphs) {
    const words = p.lines.flatMap((line) => line.words.map((w, i) => ({ line, i, key: `${line.sourceLine}:${line.columns[i]}` })));
    const sizes = wordSizes(v, settings.fontSize, p.index, words);
    let k = 0;
    for (const line of p.lines) {
      plans.set(
        line,
        line.words.map((w, i) => {
          const key = `${line.sourceLine}:${line.columns[i]}`;
          return { text: w, column: line.columns[i]!, size: sizes[k++]!, key, gapFactor: gapFactor(v, key), tiltJitter: tiltJitter(v, key), context: contextFor(line.words[i + 1]) };
        }),
      );
    }
  }

  // Measure every word at its own size as it may be drawn: followed by the next word, and at a line end.
  const first: RunRequest[] = [SPACE_PROBE, ASCENT_PROBE];
  for (const words of plans.values()) {
    for (const w of words) {
      first.push({ text: w.text, context: null, size: w.size });
      if (w.context !== null) first.push({ text: w.text, context: w.context, size: w.size });
    }
  }
  await cache.ensure(first);
  const spaceAdvance = cache.get(SPACE_PROBE.text, SPACE_PROBE.context).gap;
  const ascent = Math.max(0, -(cache.get(ASCENT_PROBE.text, null).ink?.top ?? -settings.fontSize));

  const paragraphs: WrappedParagraph[] = [];
  for (const p of structure.paragraphs) {
    const lines: VisualLine[] = [];
    for (const line of p.lines) lines.push(...(await wrapLine(line, plans.get(line)!, settings, box, cache, spaceAdvance)));
    paragraphs.push({ index: p.index, kind: p.kind, blankBefore: p.blankBefore, keepWithNext: p.keepWithNext, lines });
  }

  const fallback = collectFallback(paragraphs);
  if (fallback.length) throw new FallbackGlyphError(settings.face.fullName, fallback);

  const crowding: Crowding[] = [];
  for (const p of paragraphs) {
    for (const line of p.lines) {
      for (let i = 1; i < line.runs.length; i++) {
        const a = line.runs[i - 1]!;
        const b = line.runs[i]!;
        if (a.metrics.ink && b.metrics.ink) {
          const overlap = placedBox(a.metrics.ink, a.metrics.points, a).right - placedBox(b.metrics.ink, b.metrics.points, b).left;
          if (overlap > EPS) crowding.push({ sourceLine: line.sourceLine, left: a.text, right: b.text, overlap: round(overlap) });
        }
      }
    }
  }
  return { settings, paragraphs, trailingBlank: structure.trailingBlank, ascent, spaceAdvance, crowding };
}

type Box = ReturnType<typeof contentBox>;

class LineBuilder {
  runs: PlacedRun[] = [];
  readonly lv: LineVariation;
  requestedOffset: number;
  appliedOffset = 0;
  constructor(
    readonly sourceLine: number,
    readonly index: number,
    readonly settings: LetterSettings,
    readonly box: Box,
  ) {
    this.lv = lineVariation(settings.variation, `${sourceLine}:${index}`, box.width);
    this.requestedOffset = this.lv.startOffset;
  }
  get continuation() {
    return this.index > 0;
  }
  /** Baseline offset and tilt for a run starting at x. */
  pose(x: number, jitter: number, reduced: boolean): { dy: number; angle: number } {
    const t = (x - this.box.left) / this.box.width;
    const dy = this.lv.drift(t);
    const maxTilt = this.settings.variation.tilt;
    if (maxTilt === 0 || reduced) return { dy, angle: 0 };
    const slopeDeg = (Math.atan(this.lv.slope(t)) * 180) / Math.PI;
    return { dy, angle: round(clamp(slopeDeg + jitter, -maxTilt, maxTilt)) };
  }
}

/**
 * Gap between two neighbouring runs' ink as the font sets them: upright, on
 * one flat baseline, the second starting at the first one's advance plus its
 * measured gap (the context space). Infinity if they share no ink row.
 */
export function ownInkGap(prev: RunMetrics, next: readonly RunMetrics[]): number {
  if (!prev.ink) return Infinity;
  const a = prev.points ?? boxPoints(prev.ink);
  const x = prev.advance + prev.gap;
  let gap = Infinity;
  for (const m of next) {
    if (!m.ink) continue;
    gap = Math.min(gap, horizontalGap(a, placePoints(m.points ?? boxPoints(m.ink), { x, dy: 0, angle: 0 })));
  }
  return gap;
}

/** Final ink box of a run variant at a placement, with the ink safety allowance. */
function inkAt(m: RunMetrics, p: Placement, safe: number): { left: number; right: number; top: number; bottom: number } | null {
  if (!m.ink) return null;
  const b = placedBox(m.ink, m.points, p);
  return { left: b.left - safe, right: b.right + safe, top: b.top - safe, bottom: b.bottom + safe };
}

async function wrapLine(
  line: TextLine,
  words: WordPlan[],
  settings: LetterSettings,
  box: Box,
  cache: RunCache,
  spaceAdvance: number,
): Promise<VisualLine[]> {
  const v = settings.variation;
  const safe = settings.inkSafety;
  const out: VisualLine[] = [];
  const indent = (line.indent.spaces + settings.tabSize * line.indent.tabs) * spaceAdvance;
  let cur = new LineBuilder(line.sourceLine, 0, settings, box);

  const finish = () => {
    const last = cur.runs.at(-1);
    if (last && last.context !== null) {
      last.context = null; // a line-final run is shaped without following context
      last.metrics = cache.get(last.text, null, last.size);
    }
    if (cur.runs.length) out.push(toVisualLine(cur, settings));
    cur = new LineBuilder(line.sourceLine, cur.index + 1, settings, box);
  };

  const variantsOf = (w: WordPlan, ctx: string | null) => [cache.get(w.text, null, w.size), ...(ctx !== null ? [cache.get(w.text, ctx, w.size)] : [])];
  /** Does the run fit at this placement in every form it may be drawn in? */
  const fitsRight = (variants: RunMetrics[], p: Placement) =>
    variants.every((m) => p.x + m.advance <= box.right + EPS && (inkAt(m, p, safe)?.right ?? -Infinity) <= box.right + EPS);

  /** Place the first run of a line: start offset, clamped so the ink stays inside the left margin. */
  const startPlacement = (variants: RunMetrics[], jitter: number, reduced: boolean) => {
    const base = box.left + (cur.continuation ? 0 : indent);
    let x = base + (reduced ? Math.min(0, cur.requestedOffset) : cur.requestedOffset);
    let pose = cur.pose(x, jitter, reduced);
    for (let iter = 0; iter < 4; iter++) {
      const left = Math.min(...variants.map((m) => inkAt(m, { x, ...pose }, safe)?.left ?? Infinity));
      const deficit = box.left - left; // ink must not cross the left margin: reduce the offset to fit
      if (deficit <= EPS) break;
      x += deficit;
      pose = cur.pose(x, jitter, reduced);
    }
    return { x, ...pose };
  };

  /** Next run's placement after the previous one, keeping the minimum ink gap. */
  const nextPlacement = (prev: PlacedRun, variants: RunMetrics[], jitter: number, reduced: boolean) => {
    const factor = reduced ? Math.min(1, prev.variation.gapFactor) : prev.variation.gapFactor;
    let x = prev.x + prev.metrics.advance + prev.metrics.gap * factor;
    let pose = cur.pose(x, jitter, reduced);
    let added = 0;
    let required: number | null = null;
    if (v.minInkGap !== null && prev.metrics.ink) {
      const prevPts = placePoints(prev.metrics.points ?? boxPoints(prev.metrics.ink), prev);
      const inkGapAt = (px: number, pp: { dy: number; angle: number }) => {
        let gap = Infinity;
        for (const m of variants) {
          if (!m.ink) continue;
          gap = Math.min(gap, horizontalGap(prevPts, placePoints(m.points ?? boxPoints(m.ink), { x: px, ...pp })));
        }
        return gap;
      };
      // The minimum is 1.5pt (minInkGap) or the pair's own gap as the font sets it (both words
      // upright on a flat baseline at the measured spacing), whichever is smaller. Variation (size,
      // spacing, drift or tilt) may not make a pair tighter than that, but pairs the font sets close
      // (a flourish reaching toward the next word) are not forced apart.
      const req = Math.min(v.minInkGap, ownInkGap(prev.metrics, variants));
      required = Number.isFinite(req) ? round(req) - 0.001 : null; // rounded down so the stored value never exceeds what was achieved
      for (let iter = 0; iter < 4; iter++) {
        const gap = inkGapAt(x, pose);
        const need = req - gap;
        if (need <= EPS) break;
        x += need;
        added += need;
        pose = cur.pose(x, jitter, reduced);
      }
    }
    return { p: { x, ...pose }, added, factor, required };
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const ctx = w.context;
    const variants = variantsOf(w, ctx);
    const placeRun = (p: Placement, added: number, reduced: boolean, before = 1, required: number | null = null) => {
      cur.runs.push({
        text: w.text,
        context: ctx,
        size: w.size,
        x: p.x,
        dy: p.dy,
        angle: p.angle,
        metrics: cache.get(w.text, ctx, w.size),
        variation: { sizeFactor: round(w.size / settings.fontSize), gapFactor: w.gapFactor, gapBeforeFactor: before, inkGapAdded: round(added), requiredInkGap: required, reduced },
        sourceLine: line.sourceLine,
        column: w.column,
      });
    };

    const prev = cur.runs.at(-1);
    if (prev) {
      const full = nextPlacement(prev, variants, w.tiltJitter, false);
      if (fitsRight(variants, full.p)) {
        placeRun(full.p, full.added, false, full.factor, full.required);
        continue;
      }
      // Reduce the transform (no tilt, no widened gap) before giving up on this line.
      const reduced = nextPlacement(prev, variants, w.tiltJitter, true);
      if ((reduced.p.angle !== full.p.angle || reduced.factor !== full.factor) && fitsRight(variants, reduced.p)) {
        placeRun(reduced.p, reduced.added, true, reduced.factor, reduced.required);
        continue;
      }
      finish();
    }
    // First on its line.
    const full = startPlacement(variants, w.tiltJitter, false);
    if (fitsRight(variants, full)) {
      cur.appliedOffset = round(full.x - (box.left + (cur.continuation ? 0 : indent)));
      placeRun(full, 0, false);
      continue;
    }
    const reduced = startPlacement(variants, w.tiltJitter, true);
    if (fitsRight(variants, reduced)) {
      cur.appliedOffset = round(reduced.x - (box.left + (cur.continuation ? 0 : indent)));
      placeRun(reduced, 0, true);
      continue;
    }
    // Too long for an empty line: split it into fragments, each on its own line.
    const fragments = await splitToken(w, line.sourceLine, settings, box, cache, (vs) => startPlacement(vs, 0, true), fitsRight);
    fragments.forEach((f, k) => {
      const last = k === fragments.length - 1;
      const fctx = last ? ctx : null;
      const fv = [cache.get(f.text, null, w.size), ...(fctx !== null ? [cache.get(f.text, fctx, w.size)] : [])];
      const p = startPlacement(fv, 0, true);
      cur.runs.push({
        text: f.text,
        context: fctx,
        size: w.size,
        x: p.x,
        dy: p.dy,
        angle: 0,
        metrics: cache.get(f.text, fctx, w.size),
        variation: { sizeFactor: round(w.size / settings.fontSize), gapFactor: w.gapFactor, gapBeforeFactor: 1, inkGapAdded: 0, requiredInkGap: null, reduced: true },
        sourceLine: line.sourceLine,
        column: w.column + f.offset,
        fragment: { part: k + 1, parts: fragments.length },
      });
      if (!last) finish();
    });
  }
  finish();
  return out;
}

/**
 * Split a token that cannot fit on an empty line. Each fragment except the
 * last fills one line and is measured exactly as drawn there (line-final, no
 * context, at the token's size). Breaks prefer positions after / - ? & = _ .
 * and similar; if none fits, the token is cut at the last grapheme boundary
 * that fits. No hyphen is added and no character is dropped or changed.
 */
async function splitToken(
  w: WordPlan,
  sourceLine: number,
  settings: LetterSettings,
  box: Box,
  cache: RunCache,
  place: (v: RunMetrics[]) => Placement,
  fitsRight: (v: RunMetrics[], p: Placement) => boolean,
): Promise<{ text: string; offset: number }[]> {
  const word = w.text;
  const ctx = w.context;
  const size = w.size;
  const g = graphemes(word);
  const fragments: { text: string; offset: number }[] = [];
  const textOf = (a: number, b: number) => g.slice(a, b).map((x) => x.text).join("");
  const fitsAlone = (t: string) => {
    const v = [cache.get(t, null, size)];
    return fitsRight(v, place(v));
  };
  let pos = 0;
  let offsetCp = 0;
  while (pos < g.length) {
    const rest = textOf(pos, g.length);
    const restRuns: RunRequest[] = [{ text: rest, context: null, size }, ...(ctx !== null ? [{ text: rest, context: ctx, size }] : [])];
    await cache.ensure(restRuns);
    const restVariants = restRuns.map((r) => cache.get(r.text, r.context, size));
    if (fitsRight(restVariants, place(restVariants))) {
      fragments.push({ text: rest, offset: offsetCp });
      break;
    }
    // 1. Preferred: the longest prefix ending after a break character.
    const opportunities: number[] = [];
    for (let e = pos + 1; e < g.length; e++) {
      if (BREAK_AFTER.has(g[e - 1]!.text) && !BREAK_AFTER.has(g[e]!.text)) opportunities.push(e);
    }
    await cache.ensure(opportunities.map((e) => ({ text: textOf(pos, e), context: null, size })));
    let cut = -1;
    for (const e of opportunities) if (fitsAlone(textOf(pos, e))) cut = e;
    // 2. Otherwise the longest grapheme prefix that fits (search in measured batches).
    if (cut < 0) {
      let lo = pos; // known to fit (empty)
      let hi = g.length; // known not to fit
      while (hi - lo > 1) {
        const step = Math.max(1, Math.ceil((hi - lo - 1) / 16));
        const probes: number[] = [];
        for (let e = lo + step; e < hi; e += step) probes.push(e);
        if (!probes.length) break;
        await cache.ensure(probes.map((e) => ({ text: textOf(pos, e), context: null, size })));
        let newLo = lo;
        let newHi = hi;
        for (const e of probes) {
          if (fitsAlone(textOf(pos, e))) newLo = e;
          else {
            newHi = e;
            break;
          }
        }
        if (newLo === lo && newHi === hi) break;
        lo = newLo;
        hi = newHi;
      }
      if (lo === pos) {
        const one = g[pos]!.text;
        await cache.ensure([{ text: one, context: null, size }]);
        const v = [cache.get(one, null, size)];
        const p = place(v);
        const reach = Math.max(p.x + v[0]!.advance, (inkAt(v[0]!, p, settings.inkSafety)?.right ?? 0));
        throw new GraphemeTooWideError(one, sourceLine, w.column + offsetCp, reach - box.left, box.width);
      }
      cut = lo;
    }
    const piece = textOf(pos, cut);
    fragments.push({ text: piece, offset: offsetCp });
    offsetCp += codePointLength(piece);
    pos = cut;
  }
  return fragments;
}

function toVisualLine(cur: LineBuilder, settings: LetterSettings): VisualLine {
  const runs = cur.runs.map((r) => ({ ...r, x: round(r.x), dy: round(r.dy) }));
  const pts: Pt[] = [];
  let inkTop = 0;
  let inkBottom = 0;
  for (const r of runs) {
    if (!r.metrics.ink) continue;
    const placed = r.angle === 0 && !r.metrics.points ? null : placePoints(r.metrics.points ?? boxPoints(r.metrics.ink), r);
    const b = placed ? boundsOf(placed) : placedBox(r.metrics.ink, undefined, r);
    inkTop = Math.min(inkTop, b.top);
    inkBottom = Math.max(inkBottom, b.bottom);
    pts.push(...(placed ?? placePoints(boxPoints(r.metrics.ink), r)));
  }
  // Report line ink with the safety allowance, so page checks stay conservative.
  const safe = settings.inkSafety;
  return {
    sourceLine: cur.sourceLine,
    continuation: cur.continuation,
    runs,
    inkTop: Math.min(0, inkTop - safe),
    inkBottom: inkBottom + safe,
    inkPoints: pts,
    variation: { requestedOffset: cur.requestedOffset, startOffset: cur.appliedOffset, intervalDelta: cur.lv.intervalDelta },
  };
}

function collectFallback(paragraphs: WrappedParagraph[]): FallbackDiagnostic[] {
  const out: FallbackDiagnostic[] = [];
  for (const p of paragraphs) {
    for (const line of p.lines) {
      for (const r of line.runs) {
        for (const f of r.metrics.fallback ?? []) {
          out.push({
            text: f.text,
            codePoints: codePoints(f.text),
            sourceLine: r.sourceLine,
            column: r.column + codePointLength(r.text.slice(0, f.index)),
            fonts: f.fonts,
          });
        }
      }
    }
  }
  return out;
}

/** Rebuild each source line's text from the placed runs (fragments join without a space). */
export function reconstructSource(paragraphs: readonly WrappedParagraph[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const p of paragraphs) {
    for (const line of p.lines) {
      for (const r of line.runs) {
        const prev = out.get(r.sourceLine);
        const joiner = prev === undefined ? "" : r.fragment && r.fragment.part > 1 ? "" : " ";
        out.set(r.sourceLine, (prev ?? "") + joiner + r.text);
      }
    }
  }
  return out;
}
