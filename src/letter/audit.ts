import { boundsOf, boxPoints, horizontalGap, placePoints, verticalGap, type Pt } from "./geometry.js";
import type { PlacedRun } from "./layout.js";
import type { Page } from "./paginate.js";
import { contentBox, type LetterSettings } from "./settings.js";

/**
 * Final ink check, after wrapping and pagination.
 *
 * Every run's ink silhouette is placed in page coordinates exactly as the SVG
 * draws it: origin at (x, baseline + dy), rotated by `angle` degrees about
 * that origin (SVG `rotate(angle x y)`). The placed ink is then checked
 * against all four margins, against the neighbouring run on its line, and
 * against the adjacent line on its page. Layout already resolves these cases
 * (reducing the transform, adding space, wrapping, adding line clearance or
 * moving the line to the next page); this check confirms the final geometry,
 * so a layout bug fails loudly instead of printing collided or clipped ink.
 */

export type InkProblemKind = "margin-left" | "margin-right" | "margin-top" | "margin-bottom" | "neighbour" | "lines";

export interface InkProblem {
  kind: InkProblemKind;
  page: number;
  sourceLine: number;
  text: string;
  /** By how much the rule is broken, in points. */
  amount: number;
}

export interface InkAudit {
  runs: number;
  neighbourPairs: number;
  linePairs: number;
  /** Smallest gap between neighbouring runs' ink found, in points (Infinity if none). */
  closestNeighbours: number;
  /** Smallest gap between adjacent lines' ink found, in points (Infinity if none). */
  closestLines: number;
  /** Smallest distance from any ink to a margin, in points (negative = crossing). */
  closestMargin: number;
  problems: InkProblem[];
}

/** Rounding slack for values stored at 0.001pt. */
const TOL = 0.01;

/** A run's ink silhouette in page coordinates, as the SVG draws it. */
export function pageInk(run: PlacedRun, baseline: number): Pt[] | null {
  if (!run.metrics.ink) return null;
  return placePoints(run.metrics.points ?? boxPoints(run.metrics.ink), { x: run.x, dy: baseline + run.dy, angle: run.angle });
}

export function auditInk(pages: readonly Page[], settings: LetterSettings): InkAudit {
  const box = contentBox(settings);
  const v = settings.variation;
  const audit: InkAudit = {
    runs: 0,
    neighbourPairs: 0,
    linePairs: 0,
    closestNeighbours: Infinity,
    closestLines: Infinity,
    closestMargin: Infinity,
    problems: [],
  };
  const fail = (kind: InkProblemKind, page: number, run: PlacedRun, amount: number) =>
    audit.problems.push({ kind, page, sourceLine: run.sourceLine, text: run.text, amount: Math.round(amount * 1000) / 1000 });

  for (const page of pages) {
    let prevLine: { pts: Pt[]; baseline: number } | null = null;
    for (const pl of page.lines) {
      const linePts: Pt[] = []; // relative to the line's baseline
      // Neighbour gaps are compared in line coordinates (relative to the line's baseline, as the
      // layout measured them), so both use the same 1pt rows of the ink silhouette.
      let prev: { run: PlacedRun; rel: Pt[] } | null = null;
      for (const run of pl.line.runs) {
        audit.runs++;
        const pts = pageInk(run, pl.baseline);
        if (!pts) {
          prev = null;
          continue;
        }
        const b = boundsOf(pts);
        const margins: [InkProblemKind, number][] = [
          ["margin-left", b.left - box.left],
          ["margin-right", box.right - b.right],
          ["margin-top", b.top - box.top],
          ["margin-bottom", box.bottom - b.bottom],
        ];
        for (const [kind, room] of margins) {
          audit.closestMargin = Math.min(audit.closestMargin, room);
          if (room < -TOL) fail(kind, page.number, run, -room);
        }
        const rel = placePoints(run.metrics.points ?? boxPoints(run.metrics.ink!), run);
        linePts.push(...rel);
        if (prev) {
          audit.neighbourPairs++;
          const gap = horizontalGap(prev.rel, rel);
          audit.closestNeighbours = Math.min(audit.closestNeighbours, gap);
          const required = run.variation.requiredInkGap;
          if (v.minInkGap !== null && required !== null && gap < required - TOL) fail("neighbour", page.number, run, required - gap);
        }
        prev = { run, rel };
      }
      if (prevLine && linePts.length) {
        audit.linePairs++;
        const gap = verticalGap(prevLine.pts, linePts, pl.baseline - prevLine.baseline);
        audit.closestLines = Math.min(audit.closestLines, gap);
        if (v.lineClearance !== null && gap < v.lineClearance - TOL) fail("lines", page.number, pl.line.runs[0]!, v.lineClearance - gap);
      }
      if (linePts.length) prevLine = { pts: linePts, baseline: pl.baseline };
    }
  }
  return audit;
}

const describe: Record<InkProblemKind, string> = {
  "margin-left": "ink crosses the left margin",
  "margin-right": "ink crosses the right margin",
  "margin-top": "ink crosses the top margin",
  "margin-bottom": "ink crosses the bottom margin",
  neighbour: "ink comes closer to the previous word than allowed",
  lines: "ink comes closer to the line above than allowed",
};

export class InkCollisionError extends Error {
  constructor(readonly audit: InkAudit) {
    const shown = audit.problems
      .slice(0, 20)
      .map((p) => `  page ${p.page}, line ${p.sourceLine}, “${p.text}”: ${describe[p.kind]} by ${p.amount.toFixed(2)}pt`);
    super(
      `The final ink check found ${audit.problems.length} problem${audit.problems.length === 1 ? "" : "s"} in the laid-out pages. ` +
        `This is a layout bug; no SVG was written.\n` +
        shown.join("\n") +
        (audit.problems.length > 20 ? `\n  … and ${audit.problems.length - 20} more` : ""),
    );
    this.name = "InkCollisionError";
  }
}
