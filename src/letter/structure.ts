import type { InputLine, TextLine } from "./text.js";

/**
 * Paragraph structure of a plain-text letter.
 *
 * A paragraph is a run of consecutive non-blank input lines; blank lines
 * separate paragraphs. Lines inside a paragraph are hard line breaks.
 *
 * Closings are recognised conservatively:
 * - A sign-off is a one-line paragraph that is a common complimentary close
 *   ending in a comma, e.g. “Your friend,”, “Love,”, “Sincerely yours,”.
 * - A signature is the paragraph right after a sign-off, if it has 1–3 short
 *   lines (≤ 6 words each), none ending in . ? ! or : and not a postscript.
 * - A one-paragraph closing (“Love,” then “Grandma” on the next line) is a
 *   sign-off line followed by 1–3 such short lines in the same paragraph.
 * - A postscript is a paragraph starting with P.S., PS, P.P.S. and similar.
 *   It is always its own block and never part of a closing.
 * Anything that does not match exactly is treated as an ordinary paragraph.
 */

export type ParagraphKind = "body" | "signoff" | "signature" | "closing" | "postscript";

export interface Paragraph {
  index: number;
  kind: ParagraphKind;
  /** Blank input lines immediately before this paragraph. */
  blankBefore: number;
  lines: TextLine[];
  /** For a sign-off: keep it on the same page as the next paragraph (its signature). */
  keepWithNext: boolean;
}

export interface LetterStructure {
  paragraphs: Paragraph[];
  /** Blank lines after the last paragraph (they add no page). */
  trailingBlank: number;
}

const SIGN_OFF = new RegExp(
  "^(?:" +
    [
      "yours(?: (?:truly|sincerely|faithfully|always|ever|affectionately))?",
      "your (?:friend|pal|buddy|loving [a-z]+)",
      "(?:very )?sincerely(?: yours)?",
      "(?:with |all my |lots of |much )?love(?: always)?",
      "best(?: wishes| regards)?",
      "(?:kind|warm|warmest|best) regards",
      "regards",
      "warmly",
      "fondly",
      "cheers",
      "hugs(?: and kisses)?",
      "affectionately",
      "respectfully(?: yours)?",
      "cordially",
      "(?:many )?thanks",
      "thank you",
      "with (?:gratitude|thanks|best wishes)",
    ].join("|") +
    "),$",
  "i",
);

const POSTSCRIPT = /^p\.?\s?(?:p\.?\s?)*s\b\.?:?/i;

export const lineText = (l: TextLine) => l.words.join(" ");

export function isSignOffLine(l: TextLine): boolean {
  return SIGN_OFF.test(lineText(l));
}

export function isPostscript(p: { lines: TextLine[] }): boolean {
  return POSTSCRIPT.test(p.lines[0]?.words[0] ?? "");
}

function isSignatureLine(l: TextLine): boolean {
  return l.words.length <= 6 && !/[.?!:]$/.test(l.words.at(-1) ?? "") && !POSTSCRIPT.test(l.words[0] ?? "");
}

function looksLikeSignature(p: { lines: TextLine[] }): boolean {
  return p.lines.length >= 1 && p.lines.length <= 3 && !isPostscript(p) && p.lines.every(isSignatureLine);
}

export function letterStructure(input: readonly InputLine[]): LetterStructure {
  const paragraphs: Paragraph[] = [];
  let blank = 0;
  let current: TextLine[] | null = null;
  const flush = () => {
    if (current) {
      paragraphs.push({ index: paragraphs.length, kind: "body", blankBefore: pendingBlank, lines: current, keepWithNext: false });
      current = null;
    }
  };
  let pendingBlank = 0;
  for (const line of input) {
    if (line.kind === "blank") {
      flush();
      blank++;
      continue;
    }
    if (!current) {
      pendingBlank = blank;
      blank = 0;
      current = [];
    }
    current.push(line);
  }
  flush();

  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i]!;
    if (isPostscript(p)) {
      p.kind = "postscript";
      continue;
    }
    const [first, ...rest] = p.lines;
    if (!first || !isSignOffLine(first)) continue;
    if (rest.length === 0) {
      p.kind = "signoff";
      const next = paragraphs[i + 1];
      if (next && looksLikeSignature(next)) {
        p.keepWithNext = true;
        next.kind = "signature";
      }
    } else if (rest.length <= 3 && rest.every(isSignatureLine)) {
      p.kind = "closing";
    }
  }
  return { paragraphs, trailingBlank: blank };
}
