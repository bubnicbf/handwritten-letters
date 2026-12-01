import { PNG } from "pngjs";
import type { Browser, CDPSession, Page } from "playwright";
import { openPage, waitForFonts } from "../render/browser.js";
import { FontUnavailableError, isInstalledFace, type PlatformFontUsage } from "../render/font-check.js";
import type { Pt } from "./geometry.js";
import type { GraphemeFallback, InkBox, Measurer, RunMetrics, RunRequest } from "./layout.js";
import { PX_PER_PT, type LetterSettings } from "./settings.js";
import { LETTER_FAMILY, letterCss } from "./svg.js";
import { graphemes } from "./text.js";

/** Device pixels per CSS px when measuring ink (0.375pt precision). */
export const INK_SCALE = 2;
/** Measuring sheet size, in points (1 SVG user unit = 1pt, as on a page). */
const SHEET_WIDTH = 1200;
const MAX_SHEET_HEIGHT = 1800;
/** Non-white threshold: any channel below this counts as ink. */
const INK_THRESHOLD = 245;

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
 * Measures runs in local Chromium with the letter stylesheet inside an SVG
 * whose user unit is one point, exactly like a page: advances from the SVG
 * text layout (getStartPositionOfChar), ink from pixels. Each run is drawn
 * alone, with its hidden context, in its own padded cell. Runs whose glyphs
 * fall back to another font are examined grapheme by grapheme, in context.
 */
export class ChromiumMeasurer implements Measurer {
  private constructor(
    private readonly page: Page,
    private readonly cdp: CDPSession,
    private readonly settings: LetterSettings,
  ) {}

  static async open(browser: Browser, settings: LetterSettings): Promise<ChromiumMeasurer> {
    const page = await openPage(browser, { width: SHEET_WIDTH * PX_PER_PT, height: 400, scale: INK_SCALE });
    await page.setContent(
      `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}svg{display:block}</style></head>` +
        `<body><svg id="sheet" xmlns="http://www.w3.org/2000/svg" xml:space="preserve" width="${SHEET_WIDTH}pt" height="10pt" viewBox="0 0 ${SHEET_WIDTH} 10">` +
        `<style>${letterCss(settings)}</style><rect width="100%" height="100%" fill="#fff"/><g id="cells"></g><g id="probes"></g></svg></body></html>`,
      { waitUntil: "load" },
    );
    await waitForFonts(page);
    const status = await page.evaluate(
      (family) => [...document.fonts].filter((f) => f.family.replace(/^["']|["']$/g, "") === family).map((f) => f.status),
      LETTER_FAMILY,
    );
    if (!status.includes("loaded")) {
      await page.context().close();
      throw new FontUnavailableError(settings.face, `CSS local() lookup failed (FontFace status: ${status.join(", ") || "none"}).`);
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    return new ChromiumMeasurer(page, cdp, settings);
  }

  async close(): Promise<void> {
    await this.page.context().close();
  }

  async measure(runs: readonly RunRequest[]): Promise<RunMetrics[]> {
    const results: RunMetrics[] = [];
    let start = 0;
    while (start < runs.length) {
      const batch = runs.slice(start);
      const { cells, count, height, width } = await this.layoutSheet(batch);
      await this.page.setViewportSize({ width: Math.ceil(width * PX_PER_PT), height: Math.ceil(height * PX_PER_PT) });
      const flagged = await this.fallbackRuns(count);
      const png = PNG.sync.read(await this.page.screenshot({ scale: "device", animations: "disabled" }));
      for (let i = 0; i < count; i++) results.push(this.metricsFor(png, cells[i]!, batch[i]!));
      for (const i of flagged) results[start + i]!.fallback = await this.graphemeFallback(batch[i]!);
      start += count;
    }
    return results;
  }

  /** Place as many runs as fit on one sheet; returns their cells (in points). */
  private async layoutSheet(runs: readonly RunRequest[]): Promise<{ cells: Cell[]; count: number; height: number; width: number }> {
    const fs = Math.max(this.settings.fontSize, ...runs.map((r) => r.size ?? 0));
    const pad = { x: Math.ceil(fs * 2.5), top: Math.ceil(fs * 2.25), bottom: Math.ceil(fs * 1.75) };
    return this.page.evaluate(
      ({ runs, pad, sheetWidth, maxHeight }) => {
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.getElementById("sheet") as unknown as SVGSVGElement;
        const g = document.getElementById("cells")!;
        g.replaceChildren();
        document.getElementById("probes")!.replaceChildren();
        const cells: Cell[] = [];
        let x = 0;
        let y = 0;
        let sheet = sheetWidth; // grows for a run wider than the sheet (a long token)
        const rowHeight = pad.top + pad.bottom;
        for (let i = 0; i < runs.length; i++) {
          const run = runs[i]!;
          const t = document.createElementNS(NS, "text") as SVGTextElement;
          t.setAttribute("class", "word");
          t.setAttribute("data-index", String(i));
          // Measure at the size it will render (same inline style as the page SVG).
          if (run.size !== undefined) t.setAttribute("style", `font-size: ${Math.round(run.size * 1000) / 1000}px`);
          // Same split as wordElement(): the space stays in the run's text node,
          // only the next character is hidden (see splitContext in svg.ts).
          const lead = run.context !== null && run.context.startsWith(" ") ? " " : "";
          t.textContent = run.text + lead;
          if (run.context !== null && run.context.length > lead.length) {
            const c = document.createElementNS(NS, "tspan");
            c.setAttribute("class", "ctx");
            c.textContent = run.context.slice(lead.length);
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
          if (x + width > sheet && x > 0) {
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
          sheet = Math.max(sheet, x + width);
          x += Math.max(width, 1);
        }
        const height = y + rowHeight;
        svg.setAttribute("width", `${sheet}pt`);
        svg.setAttribute("height", `${height}pt`);
        svg.setAttribute("viewBox", `0 0 ${sheet} ${height}`);
        return { cells, count: cells.length, height, width: sheet };
      },
      { runs: [...runs], pad, sheetWidth: SHEET_WIDTH, maxHeight: MAX_SHEET_HEIGHT },
    );
  }

  private async fontsFor(selector: string): Promise<{ index: number; fonts: PlatformFontUsage[] }[]> {
    const { root } = await this.cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeIds } = await this.cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector });
    const out: { index: number; fonts: PlatformFontUsage[] }[] = [];
    for (const nodeId of nodeIds) {
      const { fonts } = await this.cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      const { attributes } = await this.cdp.send("DOM.getAttributes", { nodeId });
      const at = attributes.indexOf("data-index");
      out.push({ index: Number(attributes[at + 1]), fonts: fonts as PlatformFontUsage[] });
    }
    return out;
  }

  /** Runs (by batch index) where any glyph, context included, came from another font. */
  private async fallbackRuns(count: number): Promise<number[]> {
    const face = this.settings.face;
    return (await this.fontsFor("#cells text.word"))
      .filter((r) => r.index < count && r.fonts.some((f) => !isInstalledFace(f, face)))
      .map((r) => r.index);
  }

  /**
   * Check each grapheme of a run on its own, but shaped in context: the rest
   * of the run (and its hidden context) sits around it in hidden tspans, and
   * only the grapheme's own tspan is asked which font drew it. Combining
   * sequences that the face composes are therefore not flagged.
   */
  private async graphemeFallback(run: RunRequest): Promise<GraphemeFallback[]> {
    const parts = graphemes(run.text);
    await this.page.evaluate(
      ({ run, parts }) => {
        const NS = "http://www.w3.org/2000/svg";
        const probes = document.getElementById("probes")!;
        probes.replaceChildren();
        parts.forEach((p, i) => {
          const t = document.createElementNS(NS, "text");
          t.setAttribute("class", "word");
          t.setAttribute("x", "0");
          t.setAttribute("y", "-100");
          const before = document.createElementNS(NS, "tspan");
          before.setAttribute("class", "ctx");
          before.textContent = run.text.slice(0, p.index);
          const me = document.createElementNS(NS, "tspan");
          me.setAttribute("data-index", String(i));
          me.textContent = p.text;
          const after = document.createElementNS(NS, "tspan");
          after.setAttribute("class", "ctx");
          after.textContent = run.text.slice(p.index + p.text.length) + (run.context ?? "");
          t.append(before, me, after);
          probes.appendChild(t);
        });
        // Force text layout now, so DevTools reports the fonts actually used.
        for (const t of probes.querySelectorAll("text")) (t as SVGTextElement).getComputedTextLength();
      },
      { run, parts },
    );
    const face = this.settings.face;
    const out: GraphemeFallback[] = [];
    for (const r of await this.fontsFor("#probes tspan[data-index]")) {
      const bad = r.fonts.filter((f) => !isInstalledFace(f, face));
      if (bad.length) out.push({ index: parts[r.index]!.index, text: parts[r.index]!.text, fonts: bad.map((f) => f.familyName) });
    }
    await this.page.evaluate(() => document.getElementById("probes")!.replaceChildren());
    return out.sort((a, b) => a.index - b.index);
  }

  private metricsFor(png: PNG, cell: Cell, run: RunRequest): RunMetrics {
    const s = INK_SCALE * PX_PER_PT; // device px per point
    const x0 = Math.round(cell.x * s);
    const y0 = Math.round(cell.y * s);
    const x1 = Math.min(png.width, Math.round((cell.x + cell.width) * s));
    const y1 = Math.min(png.height, Math.round((cell.y + cell.height) * s));
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -1;
    let maxY = -1;
    // Silhouette: extreme ink per 1pt row and per 1pt column, relative to origin and baseline.
    const rows = new Map<number, [number, number]>();
    const cols = new Map<number, [number, number]>();
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * png.width + x) * 4;
        if (Math.min(png.data[i]!, png.data[i + 1]!, png.data[i + 2]!) < INK_THRESHOLD) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          const rx0 = x / s - cell.originX;
          const rx1 = (x + 1) / s - cell.originX;
          const ry0 = y / s - cell.baseline;
          const ry1 = (y + 1) / s - cell.baseline;
          const rk = Math.floor((ry0 + ry1) / 2);
          const r = rows.get(rk);
          if (!r) rows.set(rk, [rx0, rx1]);
          else {
            if (rx0 < r[0]) r[0] = rx0;
            if (rx1 > r[1]) r[1] = rx1;
          }
          const ck = Math.floor((rx0 + rx1) / 2);
          const c = cols.get(ck);
          if (!c) cols.set(ck, [ry0, ry1]);
          else {
            if (ry0 < c[0]) c[0] = ry0;
            if (ry1 > c[1]) c[1] = ry1;
          }
        }
      }
    }
    let ink: InkBox | null = null;
    let points: Pt[] | undefined;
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
      points = [];
      for (const [k, [l, r]] of rows) points.push({ x: l, y: k + 0.5 }, { x: r, y: k + 0.5 });
      for (const [k, [t, b]] of cols) points.push({ x: Math.min(Math.max(k + 0.5, ink.left), ink.right), y: t }, { x: Math.min(Math.max(k + 0.5, ink.left), ink.right), y: b });
    }
    return { advance: cell.advance, gap: cell.gap, ink, points };
  }
}
