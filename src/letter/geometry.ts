import type { InkBox } from "./layout.js";

/**
 * Ink silhouettes. A run's visible ink is kept as a set of extreme points
 * relative to its origin and baseline: the leftmost and rightmost ink in each
 * 1pt row, and the highest and lowest ink in each 1pt column. Transforming
 * those points (size is measured, not scaled; offsets and rotation are
 * applied here) gives the final ink bounds, the horizontal gap to a
 * neighbouring word and the vertical gap to an adjacent line.
 */
export interface Pt {
  x: number;
  y: number;
}

export interface Placement {
  /** Origin of the run, in points. */
  x: number;
  /** Baseline offset from the line's nominal baseline (+ = down), in points. */
  dy: number;
  /** Rotation around the run's own baseline origin, in degrees (+ = clockwise, as SVG rotate()). */
  angle: number;
}

/** Points along the edges of an ink box (used when no silhouette was measured). */
export function boxPoints(box: InkBox): Pt[] {
  const pts: Pt[] = [];
  for (let y = box.top; y < box.bottom; y += 1) pts.push({ x: box.left, y: Math.min(y + 0.5, box.bottom) }, { x: box.right, y: Math.min(y + 0.5, box.bottom) });
  for (let x = box.left; x < box.right; x += 1) pts.push({ x: Math.min(x + 0.5, box.right), y: box.top }, { x: Math.min(x + 0.5, box.right), y: box.bottom });
  pts.push({ x: box.left, y: box.top }, { x: box.right, y: box.bottom });
  return pts;
}

/** Points of a run placed on a line, relative to the line's nominal baseline. */
export function placePoints(points: readonly Pt[], p: Placement): Pt[] {
  if (p.angle === 0) return points.map((q) => ({ x: q.x + p.x, y: q.y + p.dy }));
  const a = (p.angle * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return points.map((q) => ({ x: p.x + q.x * c - q.y * s, y: p.dy + q.x * s + q.y * c }));
}

/** Ink box of a placed run; exact (no point sampling) when it is not rotated. */
export function placedBox(box: InkBox, points: readonly Pt[] | undefined, p: Placement): InkBox {
  if (p.angle === 0) return { left: box.left + p.x, right: box.right + p.x, top: box.top + p.dy, bottom: box.bottom + p.dy };
  return boundsOf(placePoints(points ?? boxPoints(box), p));
}

export function boundsOf(points: readonly Pt[]): InkBox {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const q of points) {
    if (q.x < left) left = q.x;
    if (q.x > right) right = q.x;
    if (q.y < top) top = q.y;
    if (q.y > bottom) bottom = q.y;
  }
  return { left, right, top, bottom };
}

type Profile = Map<number, [number, number]>;

function profile(points: readonly Pt[], axis: "row" | "col"): Profile {
  const m: Profile = new Map();
  for (const q of points) {
    const k = Math.floor(axis === "row" ? q.y : q.x);
    const v = axis === "row" ? q.x : q.y;
    const cur = m.get(k);
    if (!cur) m.set(k, [v, v]);
    else {
      if (v < cur[0]) cur[0] = v;
      if (v > cur[1]) cur[1] = v;
    }
  }
  return m;
}

/**
 * Smallest horizontal distance from the ink of `left` to the ink of `right`
 * over the rows they share (each row is also compared with its neighbours,
 * to stay conservative between samples). Infinity if no row is shared.
 */
export function horizontalGap(left: readonly Pt[], right: readonly Pt[]): number {
  const a = profile(left, "row");
  const b = profile(right, "row");
  let gap = Infinity;
  for (const [row, [, aMax]] of a) {
    for (const d of [-1, 0, 1]) {
      const r = b.get(row + d);
      if (r) gap = Math.min(gap, r[0] - aMax);
    }
  }
  return gap;
}

/**
 * Smallest vertical distance from the ink of the line above to the ink of the
 * line below (both relative to their own nominal baselines), if the lower
 * baseline sits `interval` below the upper one. Infinity if no column is shared.
 */
export function verticalGap(upper: readonly Pt[], lower: readonly Pt[], interval: number): number {
  const a = profile(upper, "col");
  const b = profile(lower, "col");
  let gap = Infinity;
  for (const [col, [, aMax]] of a) {
    for (const d of [-1, 0, 1]) {
      const r = b.get(col + d);
      if (r) gap = Math.min(gap, r[0] + interval - aMax);
    }
  }
  return gap;
}
