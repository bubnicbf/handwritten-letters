import { contentBox, resolveLetterSettings, type LetterSettings, type LetterSettingsInput } from "./settings.js";
import { letterStructure, type ParagraphKind } from "./structure.js";
import { codePointLength, codePoints, firstCodePoint, graphemes, parseLetterText, type InputLine, type TextLine } from "./text.js";

/**
 * A run to shape: a word (or a fragment of a long token), optionally followed
 * by hidden context (a space and the next word's first character) that is
 * shaped but never drawn.
 */
export interface RunRequest {
  text: string;
  /** Hidden context drawn after the run, e.g. " C"; null at the end of a line. */
  context: string | null;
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
  /** Graphemes of the run's own text that fell back to another font. */
  fallback?: GraphemeFallback[];
}

export interface Measurer {
  /** Metrics for each request, in order. Must be deterministic. */
  measure(runs: readonly RunRequest[]): Promise<RunMetrics[]>;
}

export interface PlacedRun {
  text: string;
  context: string | null;
  /** Origin of the run's first glyph, in points. */
  x: number;
  metrics: RunMetrics;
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
  /** Highest ink above the baseline (≤ 0) and lowest below it (≥ 0), in points. */
  inkTop: number;
  inkBottom: number;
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

export const runKey = (r: RunRequest): string => JSON.stringify([r.text, r.context]);

/** Characters after which a long token may break (URLs, paths, compounds). */
const BREAK_AFTER = new Set([..."/-‐‑–—?&=_.,;:#~+|\\@"]);

/** Measurement cache: each distinct run is measured once, in batches. */
export class RunCache {
  private readonly metrics = new Map<string, RunMetrics>();
  constructor(private readonly measurer: Measurer) {}
  async ensure(runs: readonly RunRequest[]): Promise<void> {
    const missing = new Map<string, RunRequest>();
    for (const r of runs) if (!this.metrics.has(runKey(r))) missing.set(runKey(r), r);
    if (missing.size === 0) return;
    const list = [...missing.values()];
    const measured = await this.measurer.measure(list);
    list.forEach((r, i) => this.metrics.set(runKey(r), measured[i]!));
  }
  get(text: string, context: string | null): RunMetrics {
    const m = this.metrics.get(runKey({ text, context }));
    if (!m) throw new Error(`Run not measured: ${JSON.stringify([text, context])}`);
    return m;
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Wrap every input line within the content width. A run fits if both its
 * advance and its visible ink end inside the right margin, in every form it
 * may be drawn in (followed by the next word, or ending the line).
 */
export async function wrapLetter(
  text: string | readonly InputLine[],
  settingsInput: LetterSettingsInput | LetterSettings,
  measurer: Measurer,
): Promise<WrappedLetter> {
  const settings = resolveLetterSettings(settingsInput);
  const input = typeof text === "string" ? parseLetterText(text) : text;
  const structure = letterStructure(input);
  const box = contentBox(settings);
  const cache = new RunCache(measurer);

  // Measure every word as it may be drawn: followed by the next word, and at a line end.
  const first: RunRequest[] = [SPACE_PROBE, ASCENT_PROBE];
  for (const p of structure.paragraphs) {
    for (const line of p.lines) {
      line.words.forEach((w, i) => {
        first.push({ text: w, context: null });
        const ctx = contextFor(line.words[i + 1]);
        if (ctx !== null) first.push({ text: w, context: ctx });
      });
    }
  }
  await cache.ensure(first);
  const spaceAdvance = cache.get(SPACE_PROBE.text, SPACE_PROBE.context).gap;
  const ascent = Math.max(0, -(cache.get(ASCENT_PROBE.text, null).ink?.top ?? -settings.fontSize));

  const paragraphs: WrappedParagraph[] = [];
  for (const p of structure.paragraphs) {
    const lines: VisualLine[] = [];
    for (const line of p.lines) lines.push(...(await wrapLine(line, settings, box, cache, spaceAdvance)));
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
          const overlap = a.x + a.metrics.ink.right - (b.x + b.metrics.ink.left);
          if (overlap > EPS) crowding.push({ sourceLine: line.sourceLine, left: a.text, right: b.text, overlap: round(overlap) });
        }
      }
    }
  }
  return { settings, paragraphs, trailingBlank: structure.trailingBlank, ascent, spaceAdvance, crowding };
}

interface Cursor {
  runs: PlacedRun[];
  continuation: boolean;
}

async function wrapLine(
  line: TextLine,
  settings: LetterSettings,
  box: ReturnType<typeof contentBox>,
  cache: RunCache,
  spaceAdvance: number,
): Promise<VisualLine[]> {
  const out: VisualLine[] = [];
  const indent = (line.indent.spaces + settings.tabSize * line.indent.tabs) * spaceAdvance;
  let cur: Cursor = { runs: [], continuation: false };

  const finish = () => {
    const last = cur.runs.at(-1);
    if (last && last.context !== null) {
      last.context = null; // a line-final run is shaped without following context
      last.metrics = cache.get(last.text, null);
    }
    if (cur.runs.length) out.push(toVisualLine(line.sourceLine, cur, settings));
    cur = { runs: [], continuation: true };
  };
  const safe = settings.inkSafety;
  const startX = (variants: RunMetrics[]) => {
    const start = box.left + (cur.continuation || out.length ? 0 : indent);
    // Keep a left overhang (e.g. a sweeping j) inside the margin.
    return Math.max(start, box.left + Math.max(0, ...variants.map((v) => (v.ink ? safe - v.ink.left : 0))));
  };
  const reach = (x: number, variants: RunMetrics[]) =>
    Math.max(...variants.map((v) => x + Math.max(v.advance, v.ink ? v.ink.right + safe : 0)));
  const nextX = () => {
    const prev = cur.runs.at(-1)!;
    return prev.x + prev.metrics.advance + prev.metrics.gap;
  };

  for (let i = 0; i < line.words.length; i++) {
    const word = line.words[i]!;
    const column = line.columns[i]!;
    const ctx = contextFor(line.words[i + 1]);
    const variants = () => [cache.get(word, null), ...(ctx !== null ? [cache.get(word, ctx)] : [])];
    const place = (x: number) =>
      cur.runs.push({ text: word, context: ctx, x, metrics: cache.get(word, ctx), sourceLine: line.sourceLine, column });

    if (cur.runs.length) {
      const x = nextX();
      if (reach(x, variants()) <= box.right + EPS) {
        place(x);
        continue;
      }
      finish();
    }
    const x = startX(variants());
    if (reach(x, variants()) <= box.right + EPS) {
      place(x);
      continue;
    }
    // Too long for an empty line: split it into fragments, each on its own line.
    const fragments = await splitToken(word, ctx, line.sourceLine, column, settings, box, cache, startX, reach);
    fragments.forEach((f, k) => {
      const last = k === fragments.length - 1;
      const fctx = last ? ctx : null;
      const metrics = cache.get(f.text, fctx);
      const fx = startX(last ? [cache.get(f.text, null), ...(ctx !== null ? [metrics] : [])] : [metrics]);
      cur.runs.push({
        text: f.text,
        context: fctx,
        x: fx,
        metrics,
        sourceLine: line.sourceLine,
        column: column + f.offset,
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
 * context). Breaks prefer positions after / - ? & = _ . and similar; if none
 * fits, the token is cut at the last grapheme boundary that fits. No hyphen
 * is added and no character is dropped or changed.
 */
async function splitToken(
  word: string,
  ctx: string | null,
  sourceLine: number,
  column: number,
  settings: LetterSettings,
  box: ReturnType<typeof contentBox>,
  cache: RunCache,
  startX: (v: RunMetrics[]) => number,
  reach: (x: number, v: RunMetrics[]) => number,
): Promise<{ text: string; offset: number }[]> {
  const g = graphemes(word);
  const fragments: { text: string; offset: number }[] = [];
  const textOf = (a: number, b: number) => g.slice(a, b).map((x) => x.text).join("");
  const fitsAlone = (t: string) => {
    const v = [cache.get(t, null)];
    return reach(startX(v), v) <= box.right + EPS;
  };
  let pos = 0;
  let offsetCp = 0;
  while (pos < g.length) {
    const rest = textOf(pos, g.length);
    const restRuns: RunRequest[] = [{ text: rest, context: null }, ...(ctx !== null ? [{ text: rest, context: ctx }] : [])];
    await cache.ensure(restRuns);
    const restVariants = restRuns.map((r) => cache.get(r.text, r.context));
    if (reach(startX(restVariants), restVariants) <= box.right + EPS) {
      fragments.push({ text: rest, offset: offsetCp });
      break;
    }
    // 1. Preferred: the longest prefix ending after a break character.
    const opportunities: number[] = [];
    for (let e = pos + 1; e < g.length; e++) {
      if (BREAK_AFTER.has(g[e - 1]!.text) && !BREAK_AFTER.has(g[e]!.text)) opportunities.push(e);
    }
    await cache.ensure(opportunities.map((e) => ({ text: textOf(pos, e), context: null })));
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
        await cache.ensure(probes.map((e) => ({ text: textOf(pos, e), context: null })));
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
        await cache.ensure([{ text: one, context: null }]);
        const v = [cache.get(one, null)];
        const x = startX(v);
        throw new GraphemeTooWideError(one, sourceLine, column + offsetCp, reach(x, v) - box.left, box.width);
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

function toVisualLine(sourceLine: number, cur: Cursor, _settings: LetterSettings): VisualLine {
  const runs = cur.runs.map((r) => ({ ...r, x: round(r.x) }));
  let inkTop = 0;
  let inkBottom = 0;
  for (const r of runs) {
    if (r.metrics.ink) {
      inkTop = Math.min(inkTop, r.metrics.ink.top);
      inkBottom = Math.max(inkBottom, r.metrics.ink.bottom);
    }
  }
  // Report line ink with the safety allowance, so page checks stay conservative.
  const safe = _settings.inkSafety;
  return { sourceLine, continuation: cur.continuation, runs, inkTop: Math.min(0, inkTop - safe), inkBottom: inkBottom + safe };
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
