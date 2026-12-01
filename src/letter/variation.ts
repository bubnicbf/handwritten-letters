/**
 * Handwriting variation presets.
 *
 * Every random choice comes from a seeded hash of (seed, layer, stable key),
 * never from a running random stream, so choices do not depend on the order in
 * which layout happens to ask for them:
 * - word choices (size, following gap, tilt jitter) are keyed by the word's
 *   source position, so a word keeps them when it is retried on a new line;
 * - line choices (start offset, baseline curve, interval change) are keyed by
 *   the line's identity (source line and wrap index), so a line keeps them
 *   when it moves to another page.
 *
 * Seeds are strings, compared exactly ("7" and "07" are different seeds).
 * The zero-variation preset ignores the seed: none of its layers draw a random value.
 */

export type PresetName = "zero" | "natural";
/** Accepted on input as another name for "zero". */
export type PresetAlias = PresetName | "none";

export interface VariationSettings {
  preset: PresetName;
  seed: string;
  /** Max |start offset| of a line, in points. */
  lineStartOffset: number;
  /** Max |baseline drift| along a line, in points. */
  baselineDrift: number;
  /** Max |size change| of a word, as a fraction of the base size. */
  sizeVariation: number;
  /** Correlation of neighbouring word sizes (0 = independent, 1 = constant). */
  sizeCorrelation: number;
  /** Max |change| of the measured interword space, as a fraction. */
  wordSpacing: number;
  /** Max |change| of the nominal baseline interval, in points. */
  lineSpacing: number;
  /** Max |tilt| of a word, in degrees. */
  tilt: number;
  /** Max random tilt added to the baseline slope, in degrees (within `tilt`). */
  tiltJitter: number;
  /**
   * Minimum horizontal gap between the visible ink of neighbouring words, in
   * points (null = off). A pair the font itself sets closer than this keeps
   * its own gap as the minimum.
   */
  minInkGap: number | null;
  /** Minimum vertical gap between the visible ink of adjacent lines, in points (null = off). */
  lineClearance: number | null;
}

/**
 * Zero variation: every randomized layer is off (no start offset, drift, size,
 * spacing, line-spacing or tilt changes), so the seed has no effect. The ink
 * checks stay on. The minimum ink gap then equals each pair's own gap at the
 * font's spacing, so no word moves. Line clearance is 0pt: adjacent lines get
 * extra space only where their ink would actually overlap, so a letter whose
 * lines do not collide keeps exactly the established unvaried layout (with
 * the default settings Olicana Rough's lines come within about 0.4pt of each
 * other but never overlap; Natural keeps a 1pt clearance).
 */
export const ZERO: VariationSettings = Object.freeze({
  preset: "zero",
  seed: "",
  lineStartOffset: 0,
  baselineDrift: 0,
  sizeVariation: 0,
  sizeCorrelation: 0,
  wordSpacing: 0,
  lineSpacing: 0,
  tilt: 0,
  tiltJitter: 0,
  minInkGap: 1.5,
  lineClearance: 0,
}) as VariationSettings;

/** @deprecated The zero-variation preset (kept as a name for older callers). */
export const UNVARIED = ZERO;

/** The Natural preset: its starting values, layer by layer. */
export const NATURAL: VariationSettings = Object.freeze({
  preset: "natural",
  seed: "1",
  lineStartOffset: 3, // 1. line alignment: start offset
  baselineDrift: 2, //   1. line alignment: smooth baseline drift
  sizeVariation: 0.04, // 2. font size, whole words
  sizeCorrelation: 0.6, // 2. neighbouring words tend to similar sizes
  wordSpacing: 0.12, // 3. word spacing
  minInkGap: 1.5, //     3. minimum gap between neighbouring ink
  lineSpacing: 1.5, //   4. line spacing
  lineClearance: 1, //   4. minimum gap between adjacent lines' ink
  tilt: 0.75, //         5. word angle
  tiltJitter: 0.25, //   5. random part added to the baseline slope
}) as VariationSettings;

export const PRESETS: Record<PresetName, VariationSettings> = { zero: ZERO, natural: NATURAL };
/** The seed used when none is given. */
export const DEFAULT_SEED = "1";

export class VariationSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VariationSettingsError";
  }
}

export interface VariationInput extends Partial<Omit<VariationSettings, "preset" | "seed">> {
  preset?: PresetAlias;
  seed?: string | number;
}

/** Layers that draw random values; the zero preset forces all of them to 0. */
const RANDOM_LAYERS = ["lineStartOffset", "baselineDrift", "sizeVariation", "sizeCorrelation", "wordSpacing", "lineSpacing", "tilt", "tiltJitter"] as const;

/**
 * Resolve a preset and overrides. Seeds: any non-empty string of up to 64
 * characters after trimming (a number is used as its decimal string); the
 * default is "1". In the zero preset the seed is cleared and every random
 * layer is 0, so no seed can change the layout.
 */
export function resolveVariation(input: VariationInput | undefined): VariationSettings {
  const name = input?.preset === "none" ? "zero" : (input?.preset ?? "zero");
  const base = PRESETS[name as PresetName];
  if (!base) throw new VariationSettingsError(`Unknown variation preset "${input?.preset}" (use natural or zero).`);
  const overrides = Object.fromEntries(Object.entries(input ?? {}).filter(([k, v]) => v !== undefined && k !== "preset" && k !== "seed"));
  const out = { ...base, ...overrides, preset: name } as VariationSettings;
  if (name === "zero") {
    for (const k of RANDOM_LAYERS) out[k] = 0;
    out.seed = "";
    return out;
  }
  out.seed = normaliseSeed(input?.seed);
  return out;
}

export function normaliseSeed(seed: string | number | undefined): string {
  if (seed === undefined) return DEFAULT_SEED;
  const s = String(seed).trim();
  if (s.length === 0) throw new VariationSettingsError("The seed is empty; give any text or number, e.g. --seed 7.");
  if ([...s].length > 64) throw new VariationSettingsError("The seed is longer than 64 characters.");
  if (/[\u0000-\u001f\u007f]/.test(s)) throw new VariationSettingsError("The seed contains control characters.");
  return s;
}

/** xmur3-style string hash → 32-bit, then one mulberry32 step → [0, 1). */
export function random01(seed: string, ...key: (string | number)[]): number {
  const s = `${seed}\u0000${key.join("\u0000")}`;
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  let t = (h ^= h >>> 16) >>> 0;
  t = (t + 0x6d2b79f5) | 0;
  let r = Math.imul(t ^ (t >>> 15), 1 | t);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
}

/** Uniform in [-1, 1]. */
export const signed = (seed: string, ...key: (string | number)[]) => 2 * random01(seed, ...key) - 1;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Word sizes for one paragraph, in source order: a bounded first-order
 * autoregressive walk, v_i = ρ·v_{i-1} + (1-ρ)·u_i·max with u_i in [-1, 1].
 * Because each step is a convex combination, |v_i| ≤ max always holds.
 * Sizes are rounded to 0.01pt so measurement caches and output are stable.
 */
export function wordSizes(v: VariationSettings, baseSize: number, paragraph: number, words: { key: string }[]): number[] {
  if (v.sizeVariation === 0) return words.map(() => baseSize);
  let prev = 0;
  return words.map((w, i) => {
    const u = signed(v.seed, "size", paragraph, w.key);
    const f = i === 0 ? u * v.sizeVariation : v.sizeCorrelation * prev + (1 - v.sizeCorrelation) * u * v.sizeVariation;
    prev = f;
    return Math.round(baseSize * (1 + f) * 100) / 100;
  });
}

/** Factor applied to the measured gap after a word: 1 ± wordSpacing. */
export function gapFactor(v: VariationSettings, key: string): number {
  return v.wordSpacing === 0 ? 1 : 1 + signed(v.seed, "gap", key) * v.wordSpacing;
}

/** Random part of a word's tilt, in degrees. */
export function tiltJitter(v: VariationSettings, key: string): number {
  return v.tiltJitter === 0 ? 0 : signed(v.seed, "tilt", key) * Math.min(v.tiltJitter, v.tilt);
}

export interface LineVariation {
  /** Offset of the line's start, in points (before margin clamping). */
  startOffset: number;
  /** Change of the baseline interval above this line, in points. */
  intervalDelta: number;
  /** Baseline drift (points, + = down) at a distance `t` across the content width (0…1). */
  drift: (t: number) => number;
  /** Slope of the drift in points per point of x. */
  slope: (t: number) => number;
}

/**
 * Line choices. The drift is a sum of two sines with random phases and
 * wavelengths (one slow, one faster) whose amplitudes add up to at most
 * `baselineDrift`, so the curve is smooth, continuous across words and
 * bounded.
 */
export function lineVariation(v: VariationSettings, key: string, contentWidth: number): LineVariation {
  if (v.lineStartOffset === 0 && v.baselineDrift === 0 && v.lineSpacing === 0) {
    return { startOffset: 0, intervalDelta: 0, drift: () => 0, slope: () => 0 };
  }
  const R = (layer: string) => random01(v.seed, "line", layer, key);
  const total = v.baselineDrift * (0.5 + 0.5 * R("amp"));
  const a1 = total * (0.55 + 0.3 * R("split"));
  const a2 = total - a1;
  const l1 = 1.4 + 1.4 * R("l1"); // wavelengths in content widths
  const l2 = 0.5 + 0.4 * R("l2");
  const p1 = 2 * Math.PI * R("p1");
  const p2 = 2 * Math.PI * R("p2");
  const w1 = (2 * Math.PI) / l1;
  const w2 = (2 * Math.PI) / l2;
  return {
    startOffset: r3(signed(v.seed, "line", "start", key) * v.lineStartOffset),
    intervalDelta: r3(signed(v.seed, "line", "interval", key) * v.lineSpacing),
    drift: (t) => a1 * Math.sin(w1 * t + p1) + a2 * Math.sin(w2 * t + p2),
    slope: (t) => (a1 * w1 * Math.cos(w1 * t + p1) + a2 * w2 * Math.cos(w2 * t + p2)) / contentWidth,
  };
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
