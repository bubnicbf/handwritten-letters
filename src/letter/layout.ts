import { resolveLetterSettings, type LetterSettings, type LetterSettingsInput } from "./settings.js";
import { firstCodePoint, parseLetterText, type InputLine, type TextLine } from "./text.js";

/**
 * A run to shape: one word, optionally followed by hidden context (a space
 * and the next word's first character) that is shaped but never drawn.
 */
export interface RunRequest {
  text: string;
  /** Hidden context drawn after the word, e.g. " C"; null at the end of a line. */
  context: string | null;
}

export interface InkBox {
  /** Relative to the run's origin (x) and baseline (y), in px. */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface RunMetrics {
  /** Pen advance of the word's own glyphs (context excluded). */
  advance: number;
  /** Advance of the context space, i.e. the word gap. 0 without context. */
  gap: number;
  /** Visible ink of the word; null if it draws nothing. */
  ink: InkBox | null;
}

export interface Measurer {
  /** Metrics for each request, in order. Must be deterministic. */
  measure(runs: readonly RunRequest[]): Promise<RunMetrics[]>;
}

export interface PlacedWord {
  text: string;
  context: string | null;
  /** Origin of the word's first glyph. */
  x: number;
  baseline: number;
  metrics: RunMetrics;
  /** Ink in page coordinates. */
  ink: InkBox | null;
}

export interface LaidOutLine {
  /** 1-based visual line number. */
  line: number;
  sourceLine: number;
  /** True for lines that continue a wrapped input line. */
  continuation: boolean;
  baseline: number;
  words: PlacedWord[];
}

export interface Crowding {
  line: number;
  left: string;
  right: string;
  /** How far the left word's ink box reaches past the right word's ink box. */
  overlap: number;
}

export interface LetterLayout {
  settings: LetterSettings;
  width: number;
  height: number;
  lines: LaidOutLine[];
  /** Neighbouring words whose ink boxes overlap (reported, not moved). */
  crowding: Crowding[];
  /** The measured advance of a space, used for indents. */
  spaceAdvance: number;
}

export class OverlongWordError extends Error {
  constructor(
    readonly word: string,
    readonly sourceLine: number,
    readonly neededWidth: number,
    readonly availableWidth: number,
  ) {
    super(
      `The word “${word}” (line ${sourceLine}) does not fit on an empty line: it needs ${neededWidth.toFixed(1)}px from the left margin including its ink, ` +
        `but the content width is ${availableWidth.toFixed(1)}px. ` +
        `Widen the content area, narrow the margins or reduce the font size; the word is not split.`,
    );
    this.name = "OverlongWordError";
  }
}

/** Measurement of a neutral space, used for indentation. */
export const SPACE_PROBE: RunRequest = { text: "n", context: " n" };

const EPS = 1e-6;

/** Hidden context for a word followed by `next` on the same line. */
export function contextFor(next: string | undefined): string | null {
  return next !== undefined ? ` ${firstCodePoint(next)}` : null;
}

export const runKey = (r: RunRequest): string => JSON.stringify([r.text, r.context]);

function inkAt(m: RunMetrics, x: number, baseline: number): InkBox | null {
  return m.ink && { left: x + m.ink.left, right: x + m.ink.right, top: baseline + m.ink.top, bottom: baseline + m.ink.bottom };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

interface HLine {
  sourceLine: number;
  continuation: boolean;
  words: Omit<PlacedWord, "baseline" | "ink">[];
}

/**
 * Lay out plain text. Each input line is wrapped greedily within the content
 * width; a word moves to the next line if either its advance or its visible
 * ink would cross the right edge. Positions come from measured advances, the
 * margin and crowding checks from measured ink.
 */
export async function layoutLetter(
  text: string | readonly InputLine[],
  settingsInput: LetterSettingsInput | LetterSettings,
  measurer: Measurer,
): Promise<LetterLayout> {
  const settings = resolveLetterSettings(settingsInput);
  const input = typeof text === "string" ? parseLetterText(text) : text;
  const textLines = input.filter((l): l is TextLine => l.kind === "text");

  // 1. Measure every run that might be drawn: each word followed by the next
  //    word (shaped with context) and each word ending a line (no context).
  const requests = new Map<string, RunRequest>([[runKey(SPACE_PROBE), SPACE_PROBE]]);
  for (const line of textLines) {
    line.words.forEach((w, i) => {
      const final = { text: w, context: null };
      requests.set(runKey(final), final);
      const ctx = contextFor(line.words[i + 1]);
      if (ctx !== null) requests.set(runKey({ text: w, context: ctx }), { text: w, context: ctx });
    });
  }
  const runs = [...requests.values()];
  const measured = await measurer.measure(runs);
  const metrics = new Map(runs.map((r, i) => [runKey(r), measured[i]!]));
  const m = (text: string, context: string | null) => metrics.get(runKey({ text, context }))!;
  const spaceAdvance = m(SPACE_PROBE.text, SPACE_PROBE.context).gap;

  // 2. Horizontal layout.
  const left = settings.margins.left;
  const right = left + settings.contentWidth;
  const hLines = new Map<TextLine, HLine[]>();
  for (const line of textLines) {
    const out: HLine[] = [];
    let cur: HLine = { sourceLine: line.sourceLine, continuation: false, words: [] };
    const indent = (line.indent.spaces + settings.tabSize * line.indent.tabs) * spaceAdvance;
    const finish = () => {
      const last = cur.words.at(-1);
      if (last && last.context !== null) {
        last.context = null; // a line-final word is shaped without following context
        last.metrics = m(last.text, null);
      }
      out.push(cur);
    };
    for (let i = 0; i < line.words.length; i++) {
      const word = line.words[i]!;
      const ctx = contextFor(line.words[i + 1]);
      const variants = [m(word, null), ...(ctx !== null ? [m(word, ctx)] : [])];
      // It must fit whichever way it is shaped: as a line-final word or followed by the next word.
      const reach = (x: number) => Math.max(...variants.map((v) => x + Math.max(v.advance, v.ink?.right ?? 0)));
      for (;;) {
        let x: number;
        const prev = cur.words.at(-1);
        if (prev) {
          x = prev.x + prev.metrics.advance + prev.metrics.gap;
        } else {
          const start = left + (cur.continuation ? 0 : indent);
          // Keep a left overhang (e.g. a sweeping j) inside the margin.
          const overhang = Math.max(0, ...variants.map((v) => -(v.ink?.left ?? 0)));
          x = Math.max(start, left + overhang);
        }
        if (reach(x) <= right + EPS) {
          cur.words.push({ text: word, context: ctx, x, metrics: ctx !== null ? m(word, ctx) : m(word, null) });
          break;
        }
        if (!prev) {
          // Already alone on a line: it cannot fit anywhere. Keep it whole.
          throw new OverlongWordError(word, line.sourceLine, reach(x) - left, settings.contentWidth);
        }
        finish();
        cur = { sourceLine: line.sourceLine, continuation: true, words: [] };
      }
    }
    finish();
    hLines.set(line, out);
  }

  // 3. Vertical layout: hard line breaks advance one line height; each blank
  //    line adds paragraph spacing.
  const lines: LaidOutLine[] = [];
  let extra = 0;
  let baseline: number | null = null;
  for (const line of input) {
    if (line.kind === "blank") {
      extra += settings.paragraphSpacing;
      continue;
    }
    for (const h of hLines.get(line)!) {
      if (baseline === null) {
        // First baseline: one font size below the top margin, lowered if a
        // tall flourish on the first line would cross the margin.
        const tallest = Math.max(0, ...h.words.map((w) => -(w.metrics.ink?.top ?? 0)));
        baseline = settings.margins.top + extra + Math.max(settings.fontSize, tallest);
      } else {
        baseline = baseline + settings.lineHeight + extra;
      }
      extra = 0;
      const b = baseline;
      lines.push({
        line: lines.length + 1,
        sourceLine: h.sourceLine,
        continuation: h.continuation,
        baseline: round(b),
        words: h.words.map((w) => ({
          ...w,
          // With shapingContext off (regression comparison only) positions stay
          // identical; the words are just drawn without their hidden context.
          context: settings.shapingContext ? w.context : null,
          x: round(w.x),
          baseline: round(b),
          ink: inkAt(w.metrics, round(w.x), round(b)),
        })),
      });
    }
  }

  let height: number;
  if (baseline === null) {
    height = settings.margins.top + extra + settings.margins.bottom;
  } else {
    const last = lines.at(-1)!;
    const descent = Math.max(
      settings.lineHeight - settings.fontSize,
      ...last.words.map((w) => w.metrics.ink?.bottom ?? 0),
    );
    height = baseline + descent + extra + settings.margins.bottom;
  }

  const crowding: Crowding[] = [];
  for (const line of lines) {
    for (let i = 1; i < line.words.length; i++) {
      const a = line.words[i - 1]!;
      const b = line.words[i]!;
      if (a.ink && b.ink && a.ink.right > b.ink.left + EPS) {
        crowding.push({ line: line.line, left: a.text, right: b.text, overlap: round(a.ink.right - b.ink.left) });
      }
    }
  }

  return {
    settings,
    width: round(settings.margins.left + settings.contentWidth + settings.margins.right),
    height: round(Math.ceil(height)),
    lines,
    crowding,
    spaceAdvance,
  };
}
