/**
 * Plain-text input model for letters.
 *
 * Rules (documented in docs/letter-layout.md):
 * - Input is literal UTF-8 text; a leading byte-order mark is dropped.
 * - CRLF, CR, NEL (U+0085), LINE SEPARATOR (U+2028) and PARAGRAPH SEPARATOR
 *   (U+2029) become LF. Every LF is a hard line break.
 * - A final LF ends the last line; it does not add a blank line.
 * - A line that is empty or holds only spaces/tabs is a blank line.
 * - Spaces and tabs separate words. Runs of them inside a line act as one
 *   word gap; trailing spaces/tabs are dropped; leading spaces/tabs become an
 *   indent on the first visual line of that input line.
 * - Every other character, including no-break spaces, belongs to a word, so
 *   punctuation, quotes, apostrophes, hyphens and dashes stay attached.
 * - Other control characters cannot be represented in SVG and are rejected.
 */

export interface TextLine {
  kind: "text";
  /** 1-based line number in the normalised input. */
  sourceLine: number;
  indent: { spaces: number; tabs: number };
  words: string[];
  /** 1-based column (in Unicode code points) where each word starts. */
  columns: number[];
}

export interface BlankLine {
  kind: "blank";
  sourceLine: number;
}

export type InputLine = TextLine | BlankLine;

export class LetterTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LetterTextError";
  }
}

export function normalizeNewlines(text: string): string {
  return text.replace(/^\uFEFF/, "").replace(/\r\n|\r|\u0085|\u2028|\u2029/g, "\n");
}

// C0/C1 controls other than TAB and LF (already normalised), plus DEL.
const DISALLOWED = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F\uFFFE\uFFFF]/u;

export function parseLetterText(text: string): InputLine[] {
  const normalized = normalizeNewlines(text);
  if (normalized === "") return [];
  const rawLines = normalized.split("\n");
  if (rawLines.at(-1) === "") rawLines.pop(); // final newline terminates the last line
  return rawLines.map((raw, i): InputLine => {
    const sourceLine = i + 1;
    const bad = DISALLOWED.exec(raw);
    if (bad) {
      const cp = bad[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
      throw new LetterTextError(`Unsupported control character U+${cp} on line ${sourceLine}, column ${bad.index + 1}.`);
    }
    if (/^[ \t]*$/.test(raw)) return { kind: "blank", sourceLine };
    const lead = /^[ \t]*/.exec(raw)![0];
    const words: string[] = [];
    const columns: number[] = [];
    for (const m of raw.matchAll(/[^ \t]+/g)) {
      words.push(m[0]);
      columns.push(codePointLength(raw.slice(0, m.index)) + 1);
    }
    return {
      kind: "text",
      sourceLine,
      indent: { spaces: [...lead].filter((c) => c === " ").length, tabs: [...lead].filter((c) => c === "\t").length },
      words,
      columns,
    };
  });
}

/** Decode bytes as strict UTF-8, with a clear error for invalid input. */
export function decodeUtf8(bytes: Uint8Array, name = "input"): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new LetterTextError(`${name} is not valid UTF-8.`);
  }
}

/** First code point of a word, used as shaping context for the word before it. */
export function firstCodePoint(word: string): string {
  return String.fromCodePoint(word.codePointAt(0)!);
}

export function codePointLength(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

export interface Grapheme {
  text: string;
  /** UTF-16 offset in the source string. */
  index: number;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Extended grapheme clusters: combining marks and emoji sequences stay whole. */
export function graphemes(s: string): Grapheme[] {
  return [...segmenter.segment(s)].map((g) => ({ text: g.segment, index: g.index }));
}

/** "U+0065 U+0301" */
export function codePoints(s: string): string {
  return [...s].map((c) => "U+" + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")).join(" ");
}
