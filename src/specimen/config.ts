/**
 * Fixed settings for the Olicana Rough OpenType comparison specimen.
 *
 * Everything here is deliberately static: no handwriting drift, rotation or
 * random size changes, so any visible change between rows comes from the
 * OpenType feature settings alone.
 */

/** The installed face, resolved by Chromium through CSS `local()`. */
export interface InstalledFace {
  /** Full font name, as reported by the OS (Font Book "Full name"). */
  fullName: string;
  /** PostScript name of the same face. */
  postScriptName: string;
}

export const OLICANA_ROUGH: InstalledFace = {
  fullName: "Olicana Rough",
  postScriptName: "Olicana-Rough",
};

/**
 * Handwriting variation used by the letter renderer. The specimen pins every
 * source of variation to zero so letterform changes can be attributed to the
 * font settings.
 */
export const SPECIMEN_VARIATION = Object.freeze({
  baselineDriftPt: 0,
  rotationDeg: 0,
  sizeJitterPct: 0,
});

/** US Letter, in CSS pixels (96 px per inch). */
export const PAGE = Object.freeze({
  widthIn: 8.5,
  heightIn: 11,
  widthPx: 816,
  heightPx: 1056,
  /** PDF points (72 per inch). */
  widthPt: 612,
  heightPt: 792,
  marginIn: 0.5,
});

/** Raster resolution of the static print artwork. */
export const PRINT_DPI = 300;

/** Shared typography for every comparison row. */
export const SAMPLE_STYLE = Object.freeze({
  fontSizePt: 18,
  lineHeight: 1.2,
  ink: "#1d2b4f",
  letterSpacing: "0",
  wordSpacing: "0",
  textAlign: "left" as const,
});

/** Typography for the swash section (larger, so the swash strokes read). */
export const SWASH_STYLE = Object.freeze({
  fontSizePt: 24,
  lineHeight: 1.45,
});
