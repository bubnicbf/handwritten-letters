import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser } from "playwright";
import { launchChromium, loadHtml, openLetterPage } from "../render/browser.js";
import { verifyRenderedFace, type NodeFontReport } from "../render/font-check.js";
import { boxesOverlap, sampleInkBounds } from "../render/ink.js";
import { layoutProblems, measureLayout, type PageLayout } from "../render/layout.js";
import { inspectPdf, pngToLetterPdf, type PdfInspection } from "../render/pdf.js";
import { OLICANA_ROUGH, PAGE, PRINT_DPI, type InstalledFace } from "./config.js";
import { COMPARISON_CASES, SWASH_CASES, featureSettingsCss } from "./features.js";
import { buildSpecimenHtml } from "./html.js";
import { COMPARISON_LINES, SWASH_LINE } from "./sample-text.js";

export const DEFAULT_OUT_DIR = "output/specimen";
export const PDF_NAME = "olicana-opentype-specimen.pdf";

export class SpecimenLayoutError extends Error {
  constructor(readonly problems: string[]) {
    super(`Specimen layout check failed:\n- ${problems.join("\n- ")}`);
    this.name = "SpecimenLayoutError";
  }
}

export interface GenerateOptions {
  outDir?: string;
  face?: InstalledFace;
  /** Reuse an existing browser (tests); otherwise one is launched and closed. */
  browser?: Browser;
}

export interface SpecimenReport {
  face: InstalledFace;
  chromiumVersion: string;
  pdfPath: string;
  htmlPath: string;
  cases: { id: string; label: string; fontFeatureSettings: string }[];
  sampleLines: typeof COMPARISON_LINES;
  swashLine: typeof SWASH_LINE;
  renderedFonts: NodeFontReport[];
  layout: PageLayout;
  pdf: PdfInspection;
}

/** Ink must stay inside the page margins and must not touch another sample's ink. */
export function inkProblems(ink: Map<string, { x: number; y: number; width: number; height: number } | null>): string[] {
  const problems: string[] = [];
  const edge = 0.3 * 96; // keep ink at least 0.3in from the paper edge
  const entries = [...ink.entries()];
  for (const [id, box] of entries) {
    if (!box) {
      problems.push(`${id}: no ink was rendered.`);
      continue;
    }
    if (box.x < edge || box.y < edge || box.x + box.width > PAGE.widthPx - edge || box.y + box.height > PAGE.heightPx - edge) {
      problems.push(`${id}: ink reaches within 0.3in of the paper edge.`);
    }
  }
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const [a, ba] = entries[i]!;
      const [b, bb] = entries[j]!;
      if (ba && bb && boxesOverlap(ba, bb)) problems.push(`${a} and ${b}: ink collides.`);
    }
  }
  return problems;
}

export async function generateSpecimen(options: GenerateOptions = {}): Promise<SpecimenReport> {
  const outDir = options.outDir ?? DEFAULT_OUT_DIR;
  const face = options.face ?? OLICANA_ROUGH;
  const html = buildSpecimenHtml({ face });
  const browser = options.browser ?? (await launchChromium());
  try {
    const page = await openLetterPage(browser, PRINT_DPI / 96);
    try {
      await loadHtml(page, html);
      // 1. The installed face, and only that face, must have drawn the samples.
      const renderedFonts = await verifyRenderedFace(page, face);

      // 2. Layout: one page, nothing clipped, crowded or colliding.
      const layout = await measureLayout(page);
      const problems = [...layoutProblems(layout), ...inkProblems(await sampleInkBounds(page))];
      if (problems.length) throw new SpecimenLayoutError(problems);

      // 3. Static artwork: rasterise at print resolution, wrap in a Letter PDF.
      const png = await page.screenshot({ scale: "device", animations: "disabled" });
      const cases = [...COMPARISON_CASES, ...SWASH_CASES].map((c) => ({
        id: c.id,
        label: c.label,
        fontFeatureSettings: featureSettingsCss(c.features),
      }));
      const pdfBytes = await pngToLetterPdf(png, {
        title: `${face.fullName} OpenType feature comparison`,
        subject: "Browser defaults, controlled baseline, liga, calt, liga+calt, and a swash pair.",
        keywords: cases.map((c) => c.id),
      });

      // 4. Check the PDF we are about to hand over.
      const pdf = await inspectPdf(pdfBytes);
      const pdfProblems: string[] = [];
      if (pdf.pageCount !== 1) pdfProblems.push(`PDF has ${pdf.pageCount} pages.`);
      const size = pdf.pageSizesPt[0];
      if (!size || size.width !== PAGE.widthPt || size.height !== PAGE.heightPt) pdfProblems.push("PDF page is not US Letter.");
      if (pdf.fontObjects.length) pdfProblems.push(`PDF contains font objects: ${pdf.fontObjects.join(", ")}`);
      if (pdfProblems.length) throw new Error(`PDF check failed: ${pdfProblems.join(" ")}`);

      await mkdir(outDir, { recursive: true });
      const pdfPath = join(outDir, PDF_NAME);
      const htmlPath = join(outDir, "olicana-opentype-specimen.html");
      await writeFile(pdfPath, pdfBytes);
      await writeFile(htmlPath, html);
      const report: SpecimenReport = {
        face,
        chromiumVersion: browser.version(),
        pdfPath,
        htmlPath,
        cases,
        sampleLines: COMPARISON_LINES,
        swashLine: SWASH_LINE,
        renderedFonts,
        layout,
        pdf,
      };
      await writeFile(join(outDir, "specimen-report.json"), JSON.stringify(report, null, 2) + "\n");
      return report;
    } finally {
      await page.context().close();
    }
  } finally {
    if (!options.browser) await browser.close();
  }
}
