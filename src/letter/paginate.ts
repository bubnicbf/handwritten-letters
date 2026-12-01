import type { VisualLine, WrappedLetter, WrappedParagraph } from "./layout.js";
import { verticalGap } from "./geometry.js";
import { contentBox } from "./settings.js";

/**
 * Pagination rules (documented in docs/letter-layout.md):
 *
 * - Lines of a paragraph are one line height apart, plus the line's own
 *   interval change under the Natural preset. Between paragraphs the gap
 *   adds the paragraph spacing for each blank line. With line clearance on
 *   (Natural), the interval grows where needed to keep the final visible ink
 *   of adjacent lines apart, and that extra space counts when deciding
 *   whether a line fits on the page.
 * - The first line on a page sits at the top margin plus the larger of the
 *   typical ascent and that line's own ink, so its ink clears the margin.
 *   Spacing from blank lines before it is dropped (a page break replaces the
 *   gap). Blank lines at the very start of the letter are kept on page 1.
 * - A line fits if its ink bottom stays above the bottom margin. Blank lines
 *   after the last line of a page, and at the end of the letter, add nothing,
 *   so no empty page is ever produced.
 * - Orphans: a paragraph never leaves just its first line at the bottom of a
 *   page if the page already holds other text; the whole paragraph moves on.
 * - Widows: if only the last line would spill over, one more line moves to
 *   the next page when at least two stay behind; for a three-line paragraph
 *   starting on a page with other text, the whole paragraph moves.
 * - A sign-off and its signature move to a fresh page together when they do
 *   not fit at the bottom but do fit on an empty page.
 * - The rules yield when they cannot be met (e.g. a page that holds fewer
 *   than four lines, or a paragraph starting at the top of a page): the
 *   lines are split where they fit. Every page receives at least one line,
 *   so pagination always advances. A line that cannot fit on an empty page
 *   is an error.
 */

export interface PageLine {
  baseline: number;
  paragraph: number;
  line: VisualLine;
}

export interface Page {
  number: number;
  lines: PageLine[];
}

export interface PaginationNote {
  page: number;
  paragraph: number;
  rule: "orphan" | "widow" | "keep-closing" | "yielded-orphan" | "yielded-widow" | "yielded-closing";
}

export interface Pagination {
  pages: Page[];
  notes: PaginationNote[];
}

export class PageTooShortError extends Error {
  constructor(
    readonly sourceLine: number,
    readonly neededHeight: number,
    readonly availableHeight: number,
  ) {
    super(
      `Line ${sourceLine} needs ${neededHeight.toFixed(1)}pt from the top margin to the bottom of its ink, ` +
        `but the content area is only ${availableHeight.toFixed(1)}pt tall. Reduce the margins or the font size.`,
    );
    this.name = "PageTooShortError";
  }
}

const EPS = 1e-6;
const round = (n: number) => Math.round(n * 1000) / 1000;

export function paginate(letter: WrappedLetter): Pagination {
  const s = letter.settings;
  const box = contentBox(s);
  const pages: Page[] = [];
  const notes: PaginationNote[] = [];
  let page: Page = { number: 1, lines: [] };
  let docStart = true;

  const firstBaseline = (line: VisualLine) => box.top + Math.max(letter.ascent, -line.inkTop);
  const fits = (line: VisualLine, baseline: number) => baseline + Math.max(0, line.inkBottom) <= box.bottom + EPS;
  const newPage = () => {
    if (page.lines.length) pages.push(page);
    page = { number: pages.length + 1, lines: [] };
  };

  const clearance = s.variation.lineClearance;
  /**
   * Baseline of `line` below `prev`: the nominal interval (line height plus
   * this line's interval change and any blank-line spacing), increased if
   * needed so the visible ink of the two lines stays `lineClearance` apart.
   */
  const below = (prev: { line: VisualLine; baseline: number }, line: VisualLine, gap: number) => {
    let interval = s.lineHeight + line.variation.intervalDelta + gap;
    if (clearance !== null) {
      const g = verticalGap(prev.line.inkPoints, line.inkPoints, interval);
      if (g < clearance) interval += clearance - g;
    }
    return prev.baseline + interval;
  };

  /** Baselines for `lines` placed from the current position (stopping where they no longer fit). */
  const simulate = (lines: VisualLine[], gapBefore: number, startEmpty = page.lines.length === 0) => {
    const out: number[] = [];
    let prev: { line: VisualLine; baseline: number } | null = startEmpty ? null : page.lines.at(-1)!;
    for (let j = 0; j < lines.length; j++) {
      const line = lines[j]!;
      const g = j === 0 ? gapBefore : 0;
      const b = prev === null ? firstBaseline(line) + g : below(prev, line, g);
      if (!fits(line, b)) break;
      out.push(b);
      prev = { line, baseline: b };
    }
    return out;
  };

  const paragraphs = letter.paragraphs;
  for (let pi = 0; pi < paragraphs.length; pi++) {
    const para = paragraphs[pi]!;
    const gap = para.blankBefore * s.paragraphSpacing;

    // Keep a sign-off with its signature when the pair fits on a fresh page.
    if (para.keepWithNext && page.lines.length) {
      const next = paragraphs[pi + 1];
      if (next) {
        const here = blockFits(para, next, gap, false);
        if (!here) {
          if (blockFits(para, next, 0, true)) {
            notes.push({ page: page.number, paragraph: para.index, rule: "keep-closing" });
            newPage();
          } else {
            notes.push({ page: page.number, paragraph: para.index, rule: "yielded-closing" });
          }
        }
      }
    }

    let i = 0;
    let firstChunk = true;
    while (i < para.lines.length) {
      const remaining = para.lines.slice(i);
      const pageWasEmpty = page.lines.length === 0;
      // Spacing before a paragraph is dropped at the top of a page, except at the start of the letter.
      let g = firstChunk && (!pageWasEmpty || docStart) ? gap : 0;
      let placed = simulate(remaining, g);
      if (pageWasEmpty && placed.length === 0 && g > 0) {
        g = 0; // leading blank lines that would push the first line off the page are dropped
        placed = simulate(remaining, 0);
      }
      let k = placed.length;
      const r = remaining.length;
      if (k === 0) {
        if (pageWasEmpty) {
          const line = remaining[0]!;
          throw new PageTooShortError(line.sourceLine, firstBaseline(line) + Math.max(0, line.inkBottom) - box.top, box.height);
        }
        newPage();
        continue;
      }
      if (k < r) {
        const startsHere = i === 0;
        if (startsHere && para.kind === "closing" && !pageWasEmpty) {
          notes.push({ page: page.number, paragraph: para.index, rule: "keep-closing" });
          k = 0;
        } else if (startsHere && k === 1 && !pageWasEmpty) {
          notes.push({ page: page.number, paragraph: para.index, rule: "orphan" });
          k = 0;
        } else if (startsHere && k === 1) {
          notes.push({ page: page.number, paragraph: para.index, rule: "yielded-orphan" });
        } else if (r - k === 1) {
          if (k - 1 >= 2) {
            notes.push({ page: page.number, paragraph: para.index, rule: "widow" });
            k -= 1;
          } else if (startsHere && !pageWasEmpty) {
            notes.push({ page: page.number, paragraph: para.index, rule: "widow" });
            k = 0;
          } else {
            notes.push({ page: page.number, paragraph: para.index, rule: "yielded-widow" });
          }
        }
      }
      for (let j = 0; j < k; j++) page.lines.push({ baseline: round(placed[j]!), paragraph: para.index, line: remaining[j]! });
      if (k > 0) {
        docStart = false;
        firstChunk = false;
      }
      i += k;
      if (i < para.lines.length) newPage();
    }
  }
  if (page.lines.length) pages.push(page);
  return { pages, notes };

  function blockFits(a: WrappedParagraph, b: WrappedParagraph, gapA: number, fresh: boolean): boolean {
    const linesA = a.lines;
    const placedA = simulate(linesA, gapA, fresh);
    if (placedA.length < linesA.length) return false;
    let prev = { line: linesA.at(-1)!, baseline: placedA.at(-1)! };
    const gapB = b.blankBefore * s.paragraphSpacing;
    for (let j = 0; j < b.lines.length; j++) {
      const bl = below(prev, b.lines[j]!, j === 0 ? gapB : 0);
      if (!fits(b.lines[j]!, bl)) return false;
      prev = { line: b.lines[j]!, baseline: bl };
    }
    return true;
  }
}
