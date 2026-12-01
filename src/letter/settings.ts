import { OLICANA_ROUGH, type InstalledFace } from "../specimen/config.js";
import { CONTROLLED_BASELINE, type FeatureState } from "../specimen/features.js";

/** Lengths are SVG user units (CSS px, 96 per inch). */
export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface LetterSettings {
  /** Usable text width between the left and right margins. */
  contentWidth: number;
  margins: Margins;
  fontSize: number;
  /** Baseline-to-baseline distance between consecutive text lines. */
  lineHeight: number;
  /** Extra vertical space added for each blank input line. */
  paragraphSpacing: number;
  /** Spaces per tab when a line is indented with tabs. */
  tabSize: number;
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
}

export interface LetterSettingsInput extends Partial<Omit<LetterSettings, "margins">> {
  margins?: Partial<Margins>;
}

/** Letter-size defaults: 8.5in wide page, 1in margins, 18pt type. */
export const DEFAULT_LETTER_SETTINGS: LetterSettings = Object.freeze({
  contentWidth: 624,
  margins: Object.freeze({ top: 96, right: 96, bottom: 96, left: 96 }),
  fontSize: 24,
  lineHeight: 36,
  paragraphSpacing: 18,
  tabSize: 4,
  ink: "#1d2b4f",
  // Same shaping as Chromium's defaults (specimen rows 1 and 5), written out.
  features: Object.freeze({ ...CONTROLLED_BASELINE, liga: 1, calt: 1 }),
  face: OLICANA_ROUGH,
  shapingContext: true,
}) as LetterSettings;

export class LetterSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LetterSettingsError";
  }
}

export function resolveLetterSettings(input: LetterSettingsInput = {}): LetterSettings {
  const d = DEFAULT_LETTER_SETTINGS;
  const s: LetterSettings = {
    ...d,
    ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
    margins: { ...d.margins, ...Object.fromEntries(Object.entries(input.margins ?? {}).filter(([, v]) => v !== undefined)) },
  } as LetterSettings;
  const positive: [string, number][] = [
    ["contentWidth", s.contentWidth],
    ["fontSize", s.fontSize],
    ["lineHeight", s.lineHeight],
  ];
  for (const [name, v] of positive) {
    if (!Number.isFinite(v) || v <= 0) throw new LetterSettingsError(`${name} must be a positive number (got ${v}).`);
  }
  const nonNegative: [string, number][] = [
    ["paragraphSpacing", s.paragraphSpacing],
    ["tabSize", s.tabSize],
    ["margins.top", s.margins.top],
    ["margins.right", s.margins.right],
    ["margins.bottom", s.margins.bottom],
    ["margins.left", s.margins.left],
  ];
  for (const [name, v] of nonNegative) {
    if (!Number.isFinite(v) || v < 0) throw new LetterSettingsError(`${name} must be zero or more (got ${v}).`);
  }
  return s;
}

/** Parse "624", "624px", "6.5in", "18pt" or "25mm" into px. */
export function parseLength(value: string): number {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(px|in|pt|mm|cm)?\s*$/i.exec(value);
  if (!m) throw new LetterSettingsError(`Not a length: "${value}" (use px, in, pt, mm or cm).`);
  const n = Number(m[1]);
  const unit = (m[2] ?? "px").toLowerCase();
  const perUnit: Record<string, number> = { px: 1, in: 96, pt: 96 / 72, mm: 96 / 25.4, cm: 96 / 2.54 };
  return n * perUnit[unit]!;
}
