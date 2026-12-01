#!/usr/bin/env node
import { parseArgs } from "node:util";
import { FallbackGlyphError, GraphemeTooWideError } from "./letter/layout.js";
import { PageTooShortError } from "./letter/paginate.js";
import { defaultOutPath, renderLetterFile } from "./letter/render-letter.js";
import { DEFAULT_LETTER_SETTINGS as D, LetterSettingsError, contentBox, parseLength, type LetterSettingsInput } from "./letter/settings.js";
import { LetterTextError } from "./letter/text.js";
import { FontUnavailableError } from "./render/font-check.js";

const box = contentBox(D);
const USAGE = `Usage: npm run letter -- <input.txt> [options]

Lays out a UTF-8 plain-text letter in the installed Olicana Rough face and
writes print-sized SVG pages (${D.page.width}pt × ${D.page.height}pt, US Letter).
A one-page letter is written to output/letters/<name>.svg; longer letters to
<name>-p01.svg, <name>-p02.svg, … in page order.

Handwriting variation:
  --preset natural|none        Natural (default) varies line starts, baselines, word sizes,
                               word spacing, line spacing and word angles; none is unvaried
  --seed <value>               Seed for the Natural preset (default 1); the same input,
                               settings, preset and seed give the same pages

Lengths accept pt (default), in, px, mm or cm, e.g. 0.85in or 17pt.
  --out <file.svg>             Output path (numbered for multi-page letters)
  --margin <len>               All four margins       (default ${D.margins.left}pt = 0.85in)
  --margin-left/-right/-top/-bottom <len>   One margin
  --width <len>                Content width; the right margin takes the rest (default ${box.width}pt)
  --page-width/--page-height <len>          Page size (default ${D.page.width} × ${D.page.height}pt)
  --font-size <len>            (default ${D.fontSize}pt)
  --line-height <len>          Baseline to baseline   (default ${D.lineHeight}pt)
  --paragraph-spacing <len>    Added per blank line   (default ${D.paragraphSpacing}pt)
  --tab-size <n>               Spaces per leading tab (default ${D.tabSize})
  --guides                     Draw the content area as a dashed box
  --no-verify                  Skip re-opening the pages in Chromium to check fonts, size and margins
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    width: { type: "string" },
    margin: { type: "string" },
    "margin-left": { type: "string" },
    "margin-right": { type: "string" },
    "margin-top": { type: "string" },
    "margin-bottom": { type: "string" },
    "page-width": { type: "string" },
    "page-height": { type: "string" },
    "font-size": { type: "string" },
    "line-height": { type: "string" },
    "paragraph-spacing": { type: "string" },
    "tab-size": { type: "string" },
    preset: { type: "string", default: "natural" },
    seed: { type: "string", default: "1" },
    guides: { type: "boolean", default: false },
    "no-verify": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help || positionals.length !== 1) {
  console.log(USAGE);
  process.exit(values.help ? 0 : 1);
}

const len = (v: string | undefined) => (v === undefined ? undefined : parseLength(v));

try {
  const input = positionals[0]!;
  const all = len(values.margin);
  const preset = values.preset;
  if (preset !== "natural" && preset !== "none") throw new LetterSettingsError(`Unknown preset "${preset}" (use natural or none).`);
  const settings: LetterSettingsInput = {
    contentWidth: len(values.width),
    page: { width: len(values["page-width"]), height: len(values["page-height"]) },
    fontSize: len(values["font-size"]),
    lineHeight: len(values["line-height"]),
    paragraphSpacing: len(values["paragraph-spacing"]),
    tabSize: values["tab-size"] === undefined ? undefined : Number(values["tab-size"]),
    variation: { preset, seed: values.seed },
    margins: {
      top: len(values["margin-top"]) ?? all,
      right: len(values["margin-right"]) ?? all,
      bottom: len(values["margin-bottom"]) ?? all,
      left: len(values["margin-left"]) ?? all,
    },
  };
  const result = await renderLetterFile(input, values.out ?? defaultOutPath(input), settings, {
    guides: values.guides,
    verify: !values["no-verify"],
  });
  const s = result.letter.settings;
  const b = contentBox(s);
  if (result.paths.length === 0) {
    console.log("The input has no text; no pages were written.");
    process.exit(0);
  }
  const runs = result.pages.reduce((n, p) => n + p.lines.reduce((m, l) => m + l.line.runs.length, 0), 0);
  console.log(`Wrote ${result.paths.length} page${result.paths.length === 1 ? "" : "s"}:`);
  for (const p of result.paths) console.log(`  ${p}`);
  if (result.removed.length) console.log(`Removed stale pages from an earlier run: ${result.removed.join(", ")}`);
  console.log(
    `  ${s.page.width}×${s.page.height}pt pages, content area ${b.width.toFixed(1)}×${b.height.toFixed(1)}pt, ` +
      `${s.fontSize}pt type on ${s.lineHeight}pt baselines; ${runs} text runs.`,
  );
  console.log(
    s.variation.preset === "none" ? "  Variation: none (unvaried)." : `  Variation: ${s.variation.preset}, seed ${s.variation.seed}.`,
  );
  for (const n of result.notes) console.log(`  page ${n.page}: ${n.rule.replace(/-/g, " ")} rule applied to paragraph ${n.paragraph + 1}`);
  if (result.letter.crowding.length) {
    console.log(`  ${result.letter.crowding.length} neighbouring word pairs have overlapping ink boxes (flourishes reaching under the next word).`);
  }
  if (result.verification) {
    const problems = result.verification.flatMap((v) => v.problems);
    const fonts = new Set(result.verification.flatMap((v) => v.fonts.flatMap((r) => r.fonts.map((f) => `${f.familyName} / ${f.postScriptName ?? "?"}`))));
    console.log(`  Verified in Chromium: every page is ${s.page.width}×${s.page.height}pt; every word drawn with ${[...fonts].join(", ")}.`);
    if (problems.length) {
      console.error(`  Problems:\n  - ${problems.join("\n  - ")}`);
      process.exit(3);
    }
    console.log(`  Ink stays inside the margins on every page.`);
  }
} catch (err) {
  if (
    err instanceof FontUnavailableError ||
    err instanceof FallbackGlyphError ||
    err instanceof GraphemeTooWideError ||
    err instanceof PageTooShortError ||
    err instanceof LetterTextError ||
    err instanceof LetterSettingsError
  ) {
    console.error(`\nERROR: ${err.message}\n`);
    process.exit(2);
  }
  console.error(err);
  process.exit(1);
}
