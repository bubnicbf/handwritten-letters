import { featureSettingsCss } from "../specimen/features.js";
import type { LetterLayout } from "./layout.js";
import type { LetterSettings } from "./settings.js";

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

/** One word as an SVG text element: visible word plus hidden shaping context. */
export function wordElement(text: string, context: string | null, x: number, y: number, extra = ""): string {
  const ctx = context === null ? "" : `<tspan class="ctx" aria-hidden="true">${escapeXml(context)}</tspan>`;
  return `<text class="word" x="${num(x)}" y="${num(y)}"${extra}>${escapeXml(text)}${ctx}</text>`;
}

export interface SvgOptions {
  /** Draw the margins and content box as faint guides. */
  guides?: boolean;
  title?: string;
}

export function renderLetterSvg(layout: LetterLayout, options: SvgOptions = {}): string {
  const s = layout.settings;
  const m = s.margins;
  const out: string[] = [];
  out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" width="${num(layout.width)}" height="${num(layout.height)}" viewBox="0 0 ${num(layout.width)} ${num(layout.height)}">`,
  );
  if (options.title) out.push(`<title>${escapeXml(options.title)}</title>`);
  out.push(`<style>\n${letterCss(s)}\n</style>`);
  out.push(`<rect width="100%" height="100%" fill="#ffffff"/>`);
  if (options.guides) {
    const r = m.left + s.contentWidth;
    out.push(
      `<g class="guides" fill="none" stroke="#e0473f" stroke-width="0.5" stroke-dasharray="4 3" opacity="0.6">` +
        `<line x1="${num(m.left)}" y1="0" x2="${num(m.left)}" y2="${num(layout.height)}"/>` +
        `<line x1="${num(r)}" y1="0" x2="${num(r)}" y2="${num(layout.height)}"/>` +
        `<line x1="0" y1="${num(m.top)}" x2="${num(layout.width)}" y2="${num(m.top)}"/>` +
        `<line x1="0" y1="${num(layout.height - m.bottom)}" x2="${num(layout.width)}" y2="${num(layout.height - m.bottom)}"/>` +
        `</g>`,
    );
  }
  for (const line of layout.lines) {
    out.push(`<g class="line" data-line="${line.line}" data-source-line="${line.sourceLine}">`);
    for (const w of line.words) out.push(wordElement(w.text, w.context, w.x, w.baseline));
    out.push(`</g>`);
  }
  out.push(`</svg>`);
  return out.join("\n") + "\n";
}
