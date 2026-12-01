#!/usr/bin/env node
import { parseArgs } from "node:util";
import { InkCollisionError } from "./letter/audit.js";
import { FallbackGlyphError, GraphemeTooWideError } from "./letter/layout.js";
import { PageTooShortError } from "./letter/paginate.js";
import { defaultPdfPath, exportLetterPdf, letterSnapshot, LetterPdfError, PDF_DPI } from "./letter/pdf-export.js";
import { defaultOutPath, renderLetterFile } from "./letter/render-letter.js";
import { DEFAULT_LETTER_SETTINGS as D, LetterSettingsError, contentBox, parseLength, type LetterSettingsInput } from "./letter/settings.js";
import { LetterTextError } from "./letter/text.js";
import { DEFAULT_SEED, VariationSettingsError } from "./letter/variation.js";
import { launchChromium } from "./render/browser.js";
import { FontUnavailableError } from "./render/font-check.js";

const box = contentBox(D);
const USAGE = `Usage: npm run letter -- <input.txt> [options]

Lays out a UTF-8 plain-text letter in the installed Olicana Rough face and
writes print-sized SVG pages (${D.page.width}pt × ${D.page.height}pt, US Letter).
A one-page letter is written to output/letters/<name>.svg; longer letters to
<name>-p01.svg, <name>-p02.svg, … in page order.

Handwriting variation:
  --preset natural|zero        natural (default) varies line starts, baselines, word sizes,
                               word spacing, line spacing and word angles; zero turns every
                               randomized layer off (none is accepted for zero)
  --zero-variation             Same as --preset zero
  --seed <text>                Seed for natural: any text or number up to 64 characters,
                               compared exactly ("7" and "07" differ). Default ${DEFAULT_SEED}.
                               The same text, settings and seed give the same pages with the
                               same font, Chromium and package versions. Ignored by zero.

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
  --no-verify                  Skip re-opening the SVG pages in Chromium to check fonts, size and margins

Print-ready PDF:
  --pdf                        Also write one PDF with every page, next to the SVGs
                               (output/letters/<name>.pdf, or <out>.pdf with --out)
  --pdf-out <file.pdf>         Write the PDF here instead (implies --pdf)
                               Each page is a static ${PDF_DPI} dpi image of the SVG page at its full
                               physical size; no font is embedded and there is no text layer.
                               Edit the text file and export again to revise. Print at Actual
                               Size (100%). The PDF is written only after every page has
                               rendered with the installed face and passed its checks; on any
                               failure an existing PDF at that path is left unchanged.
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
    preset: { type: "string" },
    "zero-variation": { type: "boolean", default: false },
    seed: { type: "string" },
    guides: { type: "boolean", default: false },
    "no-verify": { type: "boolean", default: false },
    pdf: { type: "boolean", default: false },
    "pdf-out": { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
if (positionals.length !== 1) {
  console.error(
    positionals.length === 0
      ? "ERROR: Give one input text file.\n"
      : `ERROR: Expected one input file but got ${positionals.length} arguments: ${positionals.map((p) => JSON.stringify(p)).join(" ")}.\n` +
          `(A trailing "# comment" on the command line is passed as arguments in zsh unless interactive comments are on.)\n`,
  );
  console.log(USAGE);
  process.exit(1);
}

const len = (v: string | undefined) => (v === undefined ? undefined : parseLength(v));

const browser = await launchChromium().catch((err: Error) => {
  console.error(`\nERROR: ${err.message}\n`);
  process.exit(2);
});
process.exitCode = await main().finally(() => browser.close());

async function main(): Promise<number> {
  try {
    const input = positionals[0]!;
    const wantPdf = values.pdf || values["pdf-out"] !== undefined;
    if (values["pdf-out"] !== undefined && !/\.pdf$/i.test(values["pdf-out"])) {
      throw new LetterSettingsError(`--pdf-out must name a .pdf file (got "${values["pdf-out"]}").`);
    }
    const all = len(values.margin);
    if (values["zero-variation"] && values.preset !== undefined && values.preset !== "zero" && values.preset !== "none") {
      throw new LetterSettingsError(`--zero-variation conflicts with --preset ${values.preset}.`);
    }
    const preset = values["zero-variation"] ? "zero" : (values.preset ?? "natural");
    if (preset !== "natural" && preset !== "zero" && preset !== "none") throw new LetterSettingsError(`Unknown preset "${preset}" (use natural or zero).`);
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
    const outPath = values.out ?? defaultOutPath(input);
    const result = await renderLetterFile(input, outPath, settings, {
      guides: values.guides,
      verify: !values["no-verify"],
      browser,
    });
    // Everything the PDF is made from, frozen now: the text as read, the resolved settings and seed,
    // and the SVG pages just written.
    const snapshot = letterSnapshot(result, result.source);
    const s = result.letter.settings;
    const b = contentBox(s);
    if (result.paths.length === 0) {
      console.log(`The input has no text; no pages were written${wantPdf ? " and no PDF" : ""}.`);
      return 0;
    }
    const runs = result.pages.reduce((n, p) => n + p.lines.reduce((m, l) => m + l.line.runs.length, 0), 0);
    console.log(`Wrote ${result.paths.length} page${result.paths.length === 1 ? "" : "s"}:`);
    for (const p of result.paths) console.log(`  ${p}`);
    if (result.removed.length) console.log(`Removed stale pages from an earlier run: ${result.removed.join(", ")}`);
    console.log(
      `  ${s.page.width}×${s.page.height}pt pages, content area ${b.width.toFixed(1)}×${b.height.toFixed(1)}pt, ` +
        `${s.fontSize}pt type on ${s.lineHeight}pt baselines; ${runs} text runs.`,
    );
    if (s.variation.preset === "zero") {
      console.log(`  Variation: zero (every randomized layer off${values.seed !== undefined ? "; the seed is ignored" : ""}).`);
      console.log(`  Reproduce with: --preset zero`);
    } else {
      console.log(`  Variation: ${s.variation.preset}, seed ${JSON.stringify(s.variation.seed)}${values.seed === undefined ? " (default)" : ""}.`);
      console.log(`  Reproduce with: --preset ${s.variation.preset} --seed ${shellQuote(s.variation.seed)}`);
    }
    for (const n of result.notes) console.log(`  page ${n.page}: ${n.rule.replace(/-/g, " ")} rule applied to paragraph ${n.paragraph + 1}`);
    const a = result.inkAudit;
    const pt = (n: number) => (Number.isFinite(n) ? `${n.toFixed(2)}pt` : "n/a");
    console.log(
      `  Final ink check: ${a.runs} runs, ${a.neighbourPairs} neighbouring pairs, ${a.linePairs} adjacent line pairs and all four margins clear ` +
        `(closest margin ${pt(a.closestMargin)}, closest lines ${pt(a.closestLines)}).`,
    );
    if (result.letter.crowding.length) {
      console.log(`  ${result.letter.crowding.length} neighbouring word pairs have overlapping ink boxes (flourishes reaching under the next word).`);
    }
    if (result.verification) {
      const problems = result.verification.flatMap((v) => v.problems);
      const fonts = new Set(result.verification.flatMap((v) => v.fonts.flatMap((r) => r.fonts.map((f) => `${f.familyName} / ${f.postScriptName ?? "?"}`))));
      console.log(`  Verified in Chromium: every page is ${s.page.width}×${s.page.height}pt; every word drawn with ${[...fonts].join(", ")}.`);
      if (problems.length) {
        console.error(`  Problems:\n  - ${problems.join("\n  - ")}`);
        if (wantPdf) console.error("  No PDF was written; an existing PDF was left unchanged.");
        return 3;
      }
      console.log(`  Ink stays inside the margins on every page.`);
    }
    if (wantPdf) {
      const pdfPath = values["pdf-out"] ?? defaultPdfPath(outPath);
      const pdf = await exportLetterPdf(browser, snapshot, pdfPath);
      console.log(`Wrote PDF: ${pdf.path}`);
      console.log(
        `  ${pdf.pages} page${pdf.pages === 1 ? "" : "s"}, each ${pdf.pageSizePt.width}×${pdf.pageSizePt.height}pt with one ` +
          `${pdf.imageSizePx.width}×${pdf.imageSizePx.height} px image (${PDF_DPI} dpi, lossless) at full page size; ` +
          `no fonts embedded, no text layer. Print at Actual Size (100%).`,
      );
    }
    return 0;
  } catch (err) {
    if (
      err instanceof FontUnavailableError ||
      err instanceof FallbackGlyphError ||
      err instanceof GraphemeTooWideError ||
      err instanceof PageTooShortError ||
      err instanceof LetterTextError ||
      err instanceof LetterSettingsError ||
      err instanceof VariationSettingsError ||
      err instanceof InkCollisionError ||
      err instanceof LetterPdfError
    ) {
      console.error(`\nERROR: ${err.message}\n`);
      if (values.pdf || values["pdf-out"] !== undefined) console.error("No PDF was written; an existing PDF at that path was left unchanged.\n");
      return 2;
    }
    console.error(err);
    return 1;
  }
}

function shellQuote(v: string): string {
  return /^[A-Za-z0-9._:+-]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`;
}
