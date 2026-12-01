import type { Page } from "playwright";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SampleLayout {
  caseId: string;
  box: Box;
  /** Text actually visible in the sample, line by line. */
  lines: string[];
  overflowX: number;
  overflowY: number;
  /** Whether the sample box hides content that overflows it (overflow not visible). */
  clipsOverflow: boolean;
  /** Computed styles that must match between comparison rows. */
  style: Record<string, string>;
}

export interface PageLayout {
  page: Box;
  content: Box;
  samples: SampleLayout[];
  rows: { id: string; box: Box }[];
  /** Top-level blocks of the page (header, sections, footer), in order. */
  blocks: { name: string; box: Box }[];
  /** True when the document is taller or wider than one Letter page. */
  pageOverflow: boolean;
}

/** Computed properties compared across rows. */
export const SHARED_STYLE_PROPS = [
  "font-family",
  "font-size",
  "line-height",
  "color",
  "text-align",
  "letter-spacing",
  "word-spacing",
  "font-weight",
  "font-style",
  "font-kerning",
  "font-variant-ligatures",
  "font-synthesis-weight",
  "transform",
  "white-space",
] as const;

export async function measureLayout(page: Page): Promise<PageLayout> {
  return page.evaluate((props) => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const main = document.querySelector(".page")!;
    const cs = getComputedStyle(main);
    const pageBox = box(main);
    const content = {
      x: pageBox.x + parseFloat(cs.paddingLeft),
      y: pageBox.y + parseFloat(cs.paddingTop),
      width: pageBox.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
      height: pageBox.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom),
    };
    const samples = [...document.querySelectorAll<HTMLElement>("[data-specimen-text]")].map((el) => {
      const s = getComputedStyle(el);
      const style: Record<string, string> = {};
      for (const p of props) style[p] = s.getPropertyValue(p);
      return {
        caseId: el.dataset.case!,
        box: box(el),
        lines: [...el.querySelectorAll(".line")].map((l) => l.textContent ?? ""),
        overflowX: el.scrollWidth - el.clientWidth,
        overflowY: el.scrollHeight - el.clientHeight,
        clipsOverflow: s.overflowX !== "visible" || s.overflowY !== "visible",
        style,
      };
    });
    const rows = [...document.querySelectorAll<HTMLElement>("[data-row]")].map((el) => ({
      id: el.dataset.row!,
      box: box(el),
    }));
    const blocks = [...main.children].map((el) => ({
      name: el.tagName.toLowerCase() + (el.className ? `.${el.className}` : ""),
      box: box(el),
    }));
    const doc = document.documentElement;
    return {
      page: pageBox,
      content,
      samples,
      rows,
      blocks,
      pageOverflow: doc.scrollHeight > window.innerHeight || doc.scrollWidth > window.innerWidth,
    };
  }, [...SHARED_STYLE_PROPS]);
}

/** Human-readable layout problems: clipping, overlap, crowding, overflow. */
export function layoutProblems(layout: PageLayout, minRowGapPx = 0): string[] {
  const problems: string[] = [];
  if (layout.pageOverflow) problems.push("Document is larger than one US Letter page.");
  const c = layout.content;
  const inside = (b: { x: number; y: number; width: number; height: number }) =>
    b.x >= c.x - 0.5 && b.y >= c.y - 0.5 && b.x + b.width <= c.x + c.width + 0.5 && b.y + b.height <= c.y + c.height + 0.5;
  for (const s of layout.samples) {
    if (!inside(s.box)) problems.push(`${s.caseId}: sample extends outside the printable area.`);
    // Script ascenders and descenders legitimately extend past the line boxes.
    // That is only clipping when the box hides overflow; otherwise the ink
    // check (edges, collisions) decides whether the marks fit.
    if (s.overflowX > 0 && (s.clipsOverflow || s.box.x + s.box.width + s.overflowX > layout.content.x + layout.content.width + 0.5)) {
      problems.push(`${s.caseId}: text runs ${s.overflowX}px past its column.`);
    }
    if (s.overflowY > 0 && s.clipsOverflow) problems.push(`${s.caseId}: text is clipped vertically by ${s.overflowY}px.`);
  }
  for (const b of layout.blocks) {
    if (!inside(b.box)) problems.push(`${b.name}: extends outside the printable area.`);
  }
  for (let i = 1; i < layout.blocks.length; i++) {
    const prev = layout.blocks[i - 1]!;
    const cur = layout.blocks[i]!;
    if (cur.box.y < prev.box.y + prev.box.height - 0.5) problems.push(`${prev.name} runs into ${cur.name}.`);
  }
  const rows = layout.rows;
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i]!.box;
      const b = rows[j]!.box;
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (overlapX > 0.5 && overlapY > -minRowGapPx + 0.5) {
        problems.push(`${rows[i]!.id} and ${rows[j]!.id} overlap or are crowded.`);
      }
    }
  }
  return problems;
}
