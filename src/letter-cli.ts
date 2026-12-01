#!/usr/bin/env node
import { parseArgs } from "node:util";
import { FontUnavailableError } from "./render/font-check.js";
import { OverlongWordError } from "./letter/layout.js";
import { defaultOutPath, renderLetterFile } from "./letter/render-letter.js";
import { DEFAULT_LETTER_SETTINGS, LetterSettingsError, parseLength, type LetterSettingsInput } from "./letter/settings.js";
import { LetterTextError } from "./letter/text.js";

const USAGE = `Usage: npm run letter -- <input.txt> [options]

Lays out a UTF-8 plain-text letter in the installed Olicana Rough face and
writes an SVG (default: output/letters/<input name>.svg).

Lengths accept px (default), in, pt, mm or cm, e.g. 6.5in or 18pt.
  --out <file.svg>             Output path
  --width <len>                Content width          (default ${DEFAULT_LETTER_SETTINGS.contentWidth}px = 6.5in)
  --margin <len>               All four margins       (default ${DEFAULT_LETTER_SETTINGS.margins.left}px = 1in)
  --margin-left/-right/-top/-bottom <len>   One margin
  --font-size <len>            (default ${DEFAULT_LETTER_SETTINGS.fontSize}px = 18pt)
  --line-height <len>          Baseline to baseline   (default ${DEFAULT_LETTER_SETTINGS.lineHeight}px)
  --paragraph-spacing <len>    Added per blank line   (default ${DEFAULT_LETTER_SETTINGS.paragraphSpacing}px)
  --tab-size <n>               Spaces per leading tab (default ${DEFAULT_LETTER_SETTINGS.tabSize})
  --guides                     Draw the margins as dashed guides
  --no-verify                  Skip re-opening the SVG in Chromium to check fonts and margins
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
    "font-size": { type: "string" },
    "line-height": { type: "string" },
    "paragraph-spacing": { type: "string" },
    "tab-size": { type: "string" },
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
  const settings: LetterSettingsInput = {
    contentWidth: len(values.width),
    fontSize: len(values["font-size"]),
    lineHeight: len(values["line-height"]),
    paragraphSpacing: len(values["paragraph-spacing"]),
    tabSize: values["tab-size"] === undefined ? undefined : Number(values["tab-size"]),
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
  const { layout, verification } = result;
  const words = layout.lines.reduce((n, l) => n + l.words.length, 0);
  const s = layout.settings;
  console.log(`Wrote ${result.outPath}`);
  console.log(
    `  ${layout.lines.length} lines, ${words} words; ${layout.width}×${layout.height}px; content width ${s.contentWidth}px, ` +
      `margins ${s.margins.top}/${s.margins.right}/${s.margins.bottom}/${s.margins.left}px (top/right/bottom/left)`,
  );
  if (layout.crowding.length) console.log(`  ${layout.crowding.length} neighbouring word pairs have overlapping ink boxes (flourishes reaching under the next word).`);
  if (verification) {
    const fonts = new Set(verification.fonts.flatMap((r) => r.fonts.map((f) => `${f.familyName} / ${f.postScriptName ?? "?"}`)));
    console.log(`  Verified in Chromium: every word drawn with ${[...fonts].join(", ") || "(no text)"}`);
    if (verification.problems.length) {
      console.error(`  Problems:\n  - ${verification.problems.join("\n  - ")}`);
      process.exit(3);
    }
    console.log(`  Ink stays inside the left/right margins.`);
  }
} catch (err) {
  if (err instanceof FontUnavailableError || err instanceof OverlongWordError || err instanceof LetterTextError || err instanceof LetterSettingsError) {
    console.error(`\nERROR: ${err.message}\n`);
    process.exit(2);
  }
  console.error(err);
  process.exit(1);
}
