import { OLICANA_ROUGH, type InstalledFace } from "../specimen/config.js";
import { CONTROLLED_BASELINE, type FeatureState } from "../specimen/features.js";
import { ZERO, resolveVariation, type VariationInput, type VariationSettings } from "./variation.js";

/**
 * All lengths are typographic points (1/72 in). In the SVG, one user unit is
 * one point: each page is 612pt × 792pt with viewBox "0 0 612 792".
 */
export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface PageSize {
  width: number;
  height: number;
}

export interface LetterSettings {
  page: PageSize;
  margins: Margins;
  fontSize: number;
  /** Baseline-to-baseline distance between lines of a paragraph. */
  lineHeight: number;
  /** Extra vertical space added for each blank input line between paragraphs. */
  paragraphSpacing: number;
  /** Spaces per tab when a line is indented with tabs. */
  tabSize: number;
  /**
   * Allowance added around measured ink before margin checks, in points.
   * Ink is measured from pixels (about 0.4pt resolution) and antialiasing
   * shifts slightly with position, so this keeps rendered ink inside.
   */
  inkSafety: number;
  ink: string;
  /** OpenType settings used for both measurement and rendering. */
  features: FeatureState;
  face: InstalledFace;
  /**
   * Draw each word with the following space and the next word's first
   * character as hidden context, so contextual alternates match running text.
   * Measurement always uses the context; switching this off only drops it
   * from the drawn SVG (same positions), for the regression test.
   */
  shapingContext: boolean;
  /** Handwriting variation: zero variation (the default) or the Natural preset with its seed. */
  variation: VariationSettings;
}

export interface LetterSettingsInput extends Partial<Omit<LetterSettings, "margins" | "page" | "variation">> {
  margins?: Partial<Margins>;
  /** e.g. { preset: "natural", seed: "7" } or { preset: "zero" }; individual values may be overridden. */
  variation?: VariationInput;
  page?: Partial<PageSize>;
  /**
   * Shortcut that keeps the left margin and sets the content width; the right
   * margin becomes whatever is left of the page width.
   */
  contentWidth?: number;
}

export const POINTS_PER_INCH = 72;
/** CSS px per point: Chromium lays out at 96 px per inch. */
export const PX_PER_PT = 96 / 72;

/** US Letter portrait, 0.85in margins, 17pt type on 25pt baselines. */
export const DEFAULT_LETTER_SETTINGS: LetterSettings = Object.freeze({
  page: Object.freeze({ width: 612, height: 792 }),
  margins: Object.freeze({ top: 61.2, right: 61.2, bottom: 61.2, left: 61.2 }),
  fontSize: 17,
  lineHeight: 25,
  paragraphSpacing: 12.5,
  tabSize: 4,
  inkSafety: 0.5,
  ink: "#1d2b4f",
  // Same shaping as Chromium's defaults (specimen rows 1 and 5), written out.
  features: Object.freeze({ ...CONTROLLED_BASELINE, liga: 1, calt: 1 }),
  face: OLICANA_ROUGH,
  shapingContext: true,
  variation: ZERO,
}) as LetterSettings;

export class LetterSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LetterSettingsError";
  }
}

const defined = <T extends object>(o: T | undefined): Partial<T> =>
  Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;

export function resolveLetterSettings(input: LetterSettingsInput | LetterSettings = {}): LetterSettings {
  const d = DEFAULT_LETTER_SETTINGS;
  const { contentWidth, margins, page, variation, ...rest } = input as LetterSettingsInput;
  const s: LetterSettings = {
    ...d,
    ...defined(rest),
    page: { ...d.page, ...defined(page) },
    margins: { ...d.margins, ...defined(margins) },
    variation: resolveVariation(variation),
  } as LetterSettings;
  if (contentWidth !== undefined) {
    s.margins = { ...s.margins, right: Math.round((s.page.width - s.margins.left - contentWidth) * 1e6) / 1e6 };
  }
  const check = (name: string, v: number, min: number, strict: boolean) => {
    if (!Number.isFinite(v) || (strict ? v <= min : v < min)) {
      throw new LetterSettingsError(`${name} must be ${strict ? "greater than" : "at least"} ${min} (got ${v}).`);
    }
  };
  check("page width", s.page.width, 0, true);
  check("page height", s.page.height, 0, true);
  check("font size", s.fontSize, 0, true);
  check("line height", s.lineHeight, 0, true);
  check("paragraph spacing", s.paragraphSpacing, 0, false);
  check("tab size", s.tabSize, 0, false);
  check("ink safety", s.inkSafety, 0, false);
  for (const side of ["top", "right", "bottom", "left"] as const) check(`${side} margin`, s.margins[side], 0, false);
  check("content width", contentBox(s).width, 0, true);
  check("content height", contentBox(s).height, 0, true);
  return s;
}

/** The printable area inside the margins, in points. */
export function contentBox(s: LetterSettings): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
  const r = (n: number) => Math.round(n * 1e6) / 1e6; // keep 0.85in arithmetic exact enough to print
  const left = s.margins.left;
  const top = s.margins.top;
  const right = r(s.page.width - s.margins.right);
  const bottom = r(s.page.height - s.margins.bottom);
  return { left, top, right, bottom, width: r(right - left), height: r(bottom - top) };
}

/** Parse "17", "17pt", "0.85in", "24px", "20mm" or "2cm" into points. */
export function parseLength(value: string): number {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(pt|in|px|mm|cm)?\s*$/i.exec(value);
  if (!m) throw new LetterSettingsError(`Not a length: "${value}" (use pt, in, px, mm or cm; a bare number is points).`);
  const n = Number(m[1]);
  const unit = (m[2] ?? "pt").toLowerCase();
  const perUnit: Record<string, number> = { pt: 1, in: 72, px: 72 / 96, mm: 72 / 25.4, cm: 72 / 2.54 };
  return n * perUnit[unit]!;
}
