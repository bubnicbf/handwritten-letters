import { featureSettingsCss } from "../specimen/features.js";
import type { Page } from "./paginate.js";
import { contentBox, type LetterSettings } from "./settings.js";

/** CSS family that only ever resolves to the installed face via local(). */
export const LETTER_FAMILY = "Letter Olicana Rough";

/** Escape text for XML element content and attribute values. */
export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const cssString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const num = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * The one stylesheet used for both measurement and the final SVG, so the font,
 * size, kerning and OpenType settings can never drift apart.
 *
 * Both documents map one SVG user unit to one point (width in pt, viewBox in
 * points). Inside SVG, CSS px are user units, so `font-size: 17px` here is
 * 17 user units = 17pt on paper.
 */
export function letterCss(settings: LetterSettings): string {
  return [
    `@font-face { font-family: ${cssString(LETTER_FAMILY)}; src: local(${cssString(settings.face.fullName)}), local(${cssString(settings.face.postScriptName)}); font-display: block; }`,
    `text.word { font-family: ${cssString(LETTER_FAMILY)}; font-size: ${num(settings.fontSize)}px; font-weight: 400; font-style: normal;` +
      ` font-kerning: normal; font-synthesis: none; font-feature-settings: ${featureSettingsCss(settings.features)};` +
      ` letter-spacing: 0; word-spacing: 0; white-space: pre; fill: ${settings.ink}; }`,
    `text.word tspan.ctx { fill-opacity: 0; }`,
  ].join("\n");
}

/**
 * Where the hidden context is split: the space stays in the run's own text
 * node and only the next character goes in the hidden tspan. Chromium breaks
 * shaping at a tspan boundary placed just before the space in a scaled (pt)
 * coordinate system, which changed the y of “Merry” and shifted the next
 * word by about 2pt; with the boundary after the space, words match running
 * text exactly.
 */
export function splitContext(context: string | null): { lead: string; hidden: string } {
  if (context === null) return { lead: "", hidden: "" };
  return context.startsWith(" ") ? { lead: " ", hidden: context.slice(1) } : { lead: "", hidden: context };
}

/** One run as an SVG text element: visible text, then the hidden shaping context. */
export function wordElement(text: string, context: string | null, x: number, y: number, extra = ""): string {
  const { lead, hidden } = splitContext(context);
  const ctx = hidden ? `<tspan class="ctx" aria-hidden="true">${escapeXml(hidden)}</tspan>` : "";
  return `<text class="word" x="${num(x)}" y="${num(y)}"${extra}>${escapeXml(text + lead)}${ctx}</text>`;
}

/** Opening tag for a physical page: width/height in pt and a viewBox in points. */
export function pageSvgOpen(settings: LetterSettings, extra = ""): string {
  const { width, height } = settings.page;
  return `<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" width="${num(width)}pt" height="${num(height)}pt" viewBox="0 0 ${num(width)} ${num(height)}"${extra}>`;
}

export interface SvgOptions {
  /** Draw the content area (margins) as a faint dashed box. */
  guides?: boolean;
  title?: string;
}

export function renderPageSvg(page: Page, pageCount: number, settings: LetterSettings, options: SvgOptions = {}): string {
  const box = contentBox(settings);
  const out: string[] = [];
  out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  const v = settings.variation;
  const variation = v.preset === "none" ? ` data-variation="none"` : ` data-variation="${escapeXml(v.preset)}" data-seed="${escapeXml(v.seed)}"`;
  out.push(pageSvgOpen(settings, ` data-page="${page.number}" data-pages="${pageCount}"${variation}`));
  const title = options.title ? `${options.title} — page ${page.number} of ${pageCount}` : `Page ${page.number} of ${pageCount}`;
  out.push(`<title>${escapeXml(title)}</title>`);
  out.push(`<style>\n${letterCss(settings)}\n</style>`);
  out.push(`<rect width="100%" height="100%" fill="#ffffff"/>`);
  if (options.guides) {
    out.push(
      `<rect class="guides" x="${num(box.left)}" y="${num(box.top)}" width="${num(box.width)}" height="${num(box.height)}" ` +
        `fill="none" stroke="#e0473f" stroke-width="0.4" stroke-dasharray="3 2" opacity="0.6"/>`,
    );
  }
  for (const pl of page.lines) {
    const l = pl.line;
    out.push(
      `<g class="line" data-paragraph="${pl.paragraph}" data-source-line="${l.sourceLine}"${l.continuation ? ` data-continuation="true"` : ""}>`,
    );
    for (const r of l.runs) {
      const frag = r.fragment ? ` data-fragment="${r.fragment.part}/${r.fragment.parts}"` : "";
      const y = pl.baseline + r.dy;
      // Size, offset and rotation apply to the whole run (one shaped text element), so joins and ligatures stay intact.
      const size = r.size !== settings.fontSize ? ` style="font-size: ${num(r.size)}px"` : "";
      const rot = r.angle !== 0 ? ` transform="rotate(${num(r.angle)} ${num(r.x)} ${num(y)})"` : "";
      out.push(wordElement(r.text, r.context, r.x, y, ` data-column="${r.column}"${frag}${size}${rot}`));
    }
    out.push(`</g>`);
  }
  out.push(`</svg>`);
  return out.join("\n") + "\n";
}
