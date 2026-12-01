#!/usr/bin/env node
import { FontUnavailableError } from "./render/font-check.js";
import { DEFAULT_OUT_DIR, generateSpecimen } from "./specimen/generate.js";

const outArg = process.argv.indexOf("--out");
const outDir = outArg > -1 ? process.argv[outArg + 1] : DEFAULT_OUT_DIR;

try {
  const report = await generateSpecimen({ outDir });
  const fonts = new Set(report.renderedFonts.flatMap((r) => r.fonts.map((f) => `${f.familyName} / ${f.postScriptName ?? "?"}`)));
  console.log(`Chromium ${report.chromiumVersion} rendered every sample with: ${[...fonts].join(", ")}`);
  console.log(`Wrote ${report.pdfPath} (1 US Letter page, ${report.pdf.fontObjects.length} embedded fonts)`);
  console.log(`Print it at Actual Size / 100% scale.`);
} catch (err) {
  if (err instanceof FontUnavailableError) {
    console.error(`\nERROR: ${err.message}\n`);
    process.exit(2);
  }
  console.error(err);
  process.exit(1);
}
