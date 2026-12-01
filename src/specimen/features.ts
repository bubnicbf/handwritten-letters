/**
 * The OpenType feature matrix for the specimen.
 *
 * Controlled rows set every feature that could confound the comparison
 * explicitly. Kerning stays on in every controlled row; required shaping
 * (ccmp, locl, mark, mkmk, rlig) is never touched.
 */

export type FeatureTag =
  | "kern"
  | "liga"
  | "clig"
  | "calt"
  | "dlig"
  | "hlig"
  | "swsh"
  | "cswh"
  | "salt";

export type FeatureState = Readonly<Record<FeatureTag, 0 | 1>>;

/** Tag order used when writing `font-feature-settings`. */
export const FEATURE_ORDER: readonly FeatureTag[] = [
  "kern",
  "liga",
  "clig",
  "calt",
  "dlig",
  "hlig",
  "swsh",
  "cswh",
  "salt",
];

/** Controlled baseline: kerning on, every optional feature off. */
export const CONTROLLED_BASELINE: FeatureState = Object.freeze({
  kern: 1,
  liga: 0,
  clig: 0,
  calt: 0,
  dlig: 0,
  hlig: 0,
  swsh: 0,
  cswh: 0,
  salt: 0,
});

export interface ComparisonCase {
  id: string;
  number: number;
  label: string;
  description: string;
  /** `null` means "no override": the browser's normal shaping. */
  features: FeatureState | null;
}

function withFeatures(overrides: Partial<Record<FeatureTag, 0 | 1>>): FeatureState {
  return Object.freeze({ ...CONTROLLED_BASELINE, ...overrides });
}

export function featureSettingsCss(state: FeatureState | null): string {
  if (state === null) return "normal";
  return FEATURE_ORDER.map((tag) => `"${tag}" ${state[tag]}`).join(", ");
}

/** Compact, still exact, form for on-page labels: `kern 1 · liga 0 · …`. */
export function featureSettingsLabel(state: FeatureState | null): string {
  if (state === null) return "normal (no overrides)";
  return FEATURE_ORDER.map((tag) => `${tag} ${state[tag]}`).join(" · ");
}

export const COMPARISON_CASES: readonly ComparisonCase[] = [
  {
    id: "browser-default",
    number: 1,
    label: "Browser defaults",
    description:
      "No OpenType overrides (font-feature-settings: normal). Chromium applies its normal shaping, which includes liga and calt, so this row can match row 5.",
    features: null,
  },
  {
    id: "controlled-baseline",
    number: 2,
    label: "Controlled baseline",
    description: "Common ligatures, contextual alternates and swashes explicitly off.",
    features: CONTROLLED_BASELINE,
  },
  {
    id: "liga",
    number: 3,
    label: "Common ligatures only",
    description: "Baseline + liga.",
    features: withFeatures({ liga: 1 }),
  },
  {
    id: "calt",
    number: 4,
    label: "Contextual alternates only",
    description: "Baseline + calt.",
    features: withFeatures({ calt: 1 }),
  },
  {
    id: "liga-calt",
    number: 5,
    label: "Ligatures + alternates",
    description: "Baseline + liga + calt.",
    features: withFeatures({ liga: 1, calt: 1 }),
  },
];

export interface SwashCase {
  id: string;
  label: string;
  features: FeatureState;
}

/** Swash comparison: liga and calt held on, only swsh changes. */
export const SWASH_CASES: readonly SwashCase[] = [
  { id: "swash-off", label: "Swashes off", features: withFeatures({ liga: 1, calt: 1, swsh: 0 }) },
  { id: "swash-on", label: "Swashes on (swsh)", features: withFeatures({ liga: 1, calt: 1, swsh: 1 }) },
];

export function caseById(id: string): ComparisonCase {
  const found = COMPARISON_CASES.find((c) => c.id === id);
  if (!found) throw new Error(`Unknown comparison case: ${id}`);
  return found;
}

/** Tags whose value differs between two controlled states. */
export function changedTags(a: FeatureState, b: FeatureState): FeatureTag[] {
  return FEATURE_ORDER.filter((tag) => a[tag] !== b[tag]);
}
