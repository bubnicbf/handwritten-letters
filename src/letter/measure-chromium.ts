import { PNG } from "pngjs";
import type { Browser, Page } from "playwright";
import { openPage, waitForFonts } from "../render/browser.js";
import { FontUnavailableError, verifyRenderedFace } from "../render/font-check.js";
import type { InkBox, Measurer, RunMetrics, RunRequest } from "./layout.js";
import type { LetterSettings } from "./settings.js";
import { LETTER_FAMILY, letterCss } from "./svg.js";

/** Device pixels per CSS px when measuring ink (0.5px precision). */
export const INK_SCALE = 2;
const SHEET_WIDTH = 1600;
const MAX_SHEET_HEIGHT = 2400;
/** Non-white threshold: any channel below this counts as ink. */
const INK_THRESHOLD = 245;

export class MissingGlyphError extends FontUnavailableError {
  constructor(
    face: LetterSettings["face"],
    readonly words: { word: string; fonts: string[] }[],
  ) {
    super(
      face,
      `Some characters are missing from the face and fell back to other fonts: ` +
        words
          .slice(0, 6)
          .map((w) => `“${w.word}” (${w.fonts.join(", ")})`)
          .join("; ") +
        (words.length > 6 ? `; and ${words.length - 6} more` : "") +
        ".",
    );
    this.name = "MissingGlyphError";
  }
}

interface Cell {
  x: number;
  y: number;
  width: number;
  height: number;
  originX: number;
  baseline: number;
  advance: number;
  gap: number;
}

/**
 * Measures runs in local Chromium with the letter stylesheet: advances from
 * the SVG text layout (getStartPositionOfChar), ink from pixels. Each run
 * is drawn alone, with its hidden context, in its own padded cell.
 */
export class ChromiumMeasurer implements Measurer {
  private constructor(
    private readonly page: Page,
    private readonly settings: LetterSettings,
  ) {}

  static async open(browser: Browser, settings: LetterSettings): Promise<ChromiumMeasurer> {
    const page = await openPage(browser, { width: SHEET_WIDTH, height: 400, scale: INK_SCALE });
    await page.setContent(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}svg{display:block}</style></head>` +
        `<body><svg id="sheet" xmlns="http://www.w3.org/2000/svg" width="${SHEET_WIDTH}" height="10"><style>${letterCss(settings)}</style><rect width="100%" height="100%" fill="#fff"/><g id="cells"></g></svg></body></html>`,
      { waitUntil: "load" },
    );
    await waitForFonts(page);
    const status = await page.evaluate((family) => [...document.fonts].filter((f) => f.family.replace(/^["']|["']$/g, "") === family).map((f) => f.status), LETTER_FAMILY);
    if (!status.includes("loaded")) {
      await page.context().close();
      throw new FontUnavailableError(settings.face, `CSS local() lookup failed (FontFace status: ${status.join(", ") || "none"}).`);
    }
    return new ChromiumMeasurer(page, settings);
  }

  async close(): Promise<void> {
    await this.page.context().close();
  }

  async measure(runs: readonly RunRequest[]): Promise<RunMetrics[]> {
    const results: RunMetrics[] = [];
    let start = 0;
    while (start < runs.length) {
      const { cells, count } = await this.layoutSheet(runs.slice(start));
      await this.checkFonts(runs.slice(start, start + count));
      const png = PNG.sync.read(await this.page.screenshot({ scale: "device", animations: "disabled" }));
      for (let i = 0; i < count; i++) results.push(this.metricsFor(png, cells[i]!, runs[start + i]!));
      start += count;
    }
    return results;
  }

  /** Place as many runs as fit on one sheet; returns their cells. */
  private async layoutSheet(runs: readonly RunRequest[]): Promise<{ cells: Cell[]; count: number }> {
    const fs = this.settings.fontSize;
    const pad = { x: Math.ceil(fs * 2.5), top: Math.ceil(fs * 2.25), bottom: Math.ceil(fs * 1.75) };
    const result = await this.page.evaluate(
      ({ runs, pad, sheetWidth, maxHeight }) => {
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.getElementById("sheet") as unknown as SVGSVGElement;
        const g = document.getElementById("cells")!;
        g.replaceChildren();
        const cells: Cell[] = [];
        let x = 0;
        let y = 0;
        const rowHeight = pad.top + pad.bottom;
        for (const run of runs) {
          const t = document.createElementNS(NS, "text") as SVGTextElement;
          t.setAttribute("class", "word");
          t.setAttribute("data-label", run.text);
          t.textContent = run.text;
          if (run.context !== null) {
            const c = document.createElementNS(NS, "tspan");
            c.setAttribute("class", "ctx");
            c.textContent = run.context;
            t.appendChild(c);
          }
          t.setAttribute("x", "0");
          t.setAttribute("y", "0");
          g.appendChild(t);
          const n = run.text.length;
          const x0 = n > 0 ? t.getStartPositionOfChar(0).x : 0;
          let advance: number;
          let gap = 0;
          if (run.context !== null) {
            const sp = t.getStartPositionOfChar(n).x;
            advance = sp - x0;
            gap = t.getStartPositionOfChar(n + 1).x - sp;
          } else {
            advance = t.getComputedTextLength();
          }
          const width = Math.ceil(Math.max(advance, 0) + 2 * pad.x);
          if (x + width > sheetWidth && x > 0) {
            x = 0;
            y += rowHeight;
          }
          if (y + rowHeight > maxHeight && cells.length > 0) {
            t.remove();
            break;
          }
          const originX = x + pad.x;
          const baseline = y + pad.top;
          t.setAttribute("x", String(originX));
          t.setAttribute("y", String(baseline));
          cells.push({ x, y, width, height: rowHeight, originX, baseline, advance, gap });
          x += width;
        }
        const height = y + rowHeight;
        svg.setAttribute("height", String(height));
        return { cells, height };
      },
      { runs: [...runs], pad, sheetWidth: SHEET_WIDTH, maxHeight: MAX_SHEET_HEIGHT },
    );
    await this.page.setViewportSize({ width: SHEET_WIDTH, height: Math.ceil(result.height) });
    return { cells: result.cells, count: result.cells.length };
  }

  /** Every glyph must come from the installed face; name the words that fall back. */
  private async checkFonts(runs: readonly RunRequest[]): Promise<void> {
    try {
      await verifyRenderedFace(this.page, this.settings.face, { family: LETTER_FAMILY, selector: "text.word", what: "letter text" });
    } catch (err) {
      if (err instanceof FontUnavailableError && err.report.length) {
        const face = this.settings.face;
        const bad = err.report
          .filter((r) => r.fonts.some((f) => f.familyName !== face.fullName && f.postScriptName !== face.postScriptName))
          .map((r) => ({
            word: runs.find((x) => x.text === r.caseId)?.text ?? r.caseId,
            fonts: r.fonts.filter((f) => f.postScriptName !== face.postScriptName && f.familyName !== face.fullName).map((f) => f.familyName),
          }));
        const unique = [...new Map(bad.map((b) => [b.word, b])).values()];
        throw new MissingGlyphError(face, unique);
      }
      throw err;
    }
  }

  private metricsFor(png: PNG, cell: Cell, run: RunRequest): RunMetrics {
    const s = INK_SCALE;
    const x0 = Math.round(cell.x * s);
    const y0 = Math.round(cell.y * s);
    const x1 = Math.min(png.width, Math.round((cell.x + cell.width) * s));
    const y1 = Math.min(png.height, Math.round((cell.y + cell.height) * s));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -1;
    let maxY = -1;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * png.width + x) * 4;
        if (Math.min(png.data[i]!, png.data[i + 1]!, png.data[i + 2]!) < INK_THRESHOLD) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    let ink: InkBox | null = null;
    if (maxX >= 0) {
      if (minX <= x0 || maxX >= x1 - 1 || minY <= y0 || maxY >= y1 - 1) {
        throw new Error(`Ink of “${run.text}” reaches the edge of its measuring cell; the flourish is larger than expected.`);
      }
      ink = {
        left: minX / s - cell.originX,
        right: (maxX + 1) / s - cell.originX,
        top: minY / s - cell.baseline,
        bottom: (maxY + 1) / s - cell.baseline,
      };
    }
    return { advance: cell.advance, gap: cell.gap, ink };
  }
}
