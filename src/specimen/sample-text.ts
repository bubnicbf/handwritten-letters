/**
 * Sample text for the comparison specimen.
 *
 * Lines marked `letter` are verbatim excerpts from the Santa letter in
 * specimen.txt. Lines marked `diagnostic` were added because the letter does
 * not contain the characters or combinations they exercise.
 */

export type LineSource = "letter" | "diagnostic";

export interface SampleLine {
  text: string;
  source: LineSource;
  /** What the line is there to exercise. */
  purpose: string;
}

export const COMPARISON_LINES: readonly SampleLine[] = [
  {
    text: "Dear Zoë, Renée & William,",
    source: "diagnostic",
    purpose:
      "Greeting with accented names (the letter itself opens “Dear William,” and has no accented letters).",
  },
  {
    text: "Poop stickers are a little bit rude…",
    source: "letter",
    purpose: "Repeated letters (tt, ck), word-final s, and the letter’s ellipsis.",
  },
  {
    text: "“Coffee?” Chloé’s elves giggled.",
    source: "diagnostic",
    purpose:
      "Curly double quotes, curly apostrophe, ff/ee and gg pairs, accented name (none of these quotes or ff occur in the letter).",
  },
  {
    text: "Your friend, Santa Claus",
    source: "letter",
    purpose: "Closing (the letter’s last two lines, set on one line).",
  },
];

/** Swash section: one line from the letter, shown with swashes off and on. */
export const SWASH_LINE: SampleLine = {
  text: "Merry Christmas, William!",
  source: "letter",
  purpose:
    "Capitals M, C and W, the y descender and the final s all take swash forms in the installed face.",
};

/**
 * Short, feature-specific inputs used by the shaping tests. Each one was
 * checked against the installed face to change when only that feature is
 * toggled from the controlled baseline.
 */
export const FEATURE_PROBES = Object.freeze({
  liga: "coffee little",
  calt: "stickers.",
  swsh: "Merry Christmas",
});

export function comparisonText(): string {
  return COMPARISON_LINES.map((l) => l.text).join("\n");
}
