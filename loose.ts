import { exportLetterPdf, letterSnapshot } from "./src/letter/pdf-export.js";
import { renderLetterFile } from "./src/letter/render-letter.js";
import { launchChromium } from "./src/render/browser.js";

const browser = await launchChromium();
try {
  const result = await renderLetterFile(
    "specimen.txt",
    "output/review/specimen-loose.svg",
    {
      variation: {
        preset: "natural",
        seed: "1239",
        wordSpacing: 0.25,
        sizeVariation: 0.15,
        sizeCorrelation: 0.4,
        baselineDrift: 6,
        lineStartOffset: 5,
        lineSpacing: 2.5,
        tilt: 2.5,
        tiltJitter: 0.9,
      },
    },
    { browser },
  );

  console.log(`Wrote ${result.paths.length} SVG pages:`);
  for (const p of result.paths) console.log(`  ${p}`);

  const problems = (result.verification ?? []).flatMap((v) => v.problems);
  if (problems.length) {
    console.error(`Problems, so no PDF was written:\n  ${problems.join("\n  ")}`);
    process.exitCode = 3;
  } else {
    const pdf = await exportLetterPdf(browser, letterSnapshot(result, result.source), "output/review/specimen-loose.pdf");
    console.log(`Wrote PDF: ${pdf.path} (${pdf.pages} pages, ${pdf.imageSizePx.width}×${pdf.imageSizePx.height} px each)`);
  }
} finally {
  await browser.close();
}