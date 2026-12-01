import {
  OLICANA_ROUGH,
  PAGE,
  SAMPLE_STYLE,
  SPECIMEN_VARIATION,
  SWASH_STYLE,
  type InstalledFace,
} from "./config.js";
import {
  COMPARISON_CASES,
  SWASH_CASES,
  featureSettingsCss,
  featureSettingsLabel,
  type ComparisonCase,
  type SwashCase,
} from "./features.js";
import { COMPARISON_LINES, SWASH_LINE, type SampleLine } from "./sample-text.js";

/** CSS family name that only ever points at the installed face via local(). */
export const SPECIMEN_FAMILY = "Specimen Olicana Rough";

export interface SpecimenHtmlOptions {
  /** Installed face to resolve. Tests swap this to exercise the missing-font path. */
  face?: InstalledFace;
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const cssString = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function sampleLines(lines: readonly SampleLine[]): string {
  return lines
    .map((line, i) => `<span class="line" data-line="${i + 1}">${escapeHtml(line.text)}</span>`)
    .join("");
}

function comparisonRow(c: ComparisonCase): string {
  const settings = featureSettingsCss(c.features);
  return `
    <div class="row" data-row="${c.id}">
      <div class="row-label">
        <div class="row-title"><span class="num">${c.number}</span>${escapeHtml(c.label)}</div>
        <div class="row-desc">${escapeHtml(c.description)}</div>
        <div class="row-code">${escapeHtml(featureSettingsLabel(c.features))}</div>
      </div>
      <div class="sample" data-case="${c.id}" data-specimen-text
           style="font-feature-settings: ${escapeHtml(settings)}">${sampleLines(COMPARISON_LINES)}</div>
    </div>`;
}

function swashRow(c: SwashCase): string {
  const settings = featureSettingsCss(c.features);
  return `
    <div class="swash-cell" data-row="${c.id}">
      <div class="row-title">${escapeHtml(c.label)}</div>
      <div class="row-code">${escapeHtml(featureSettingsLabel(c.features))}</div>
      <div class="sample swash-sample" data-case="${c.id}" data-specimen-text
           style="font-feature-settings: ${escapeHtml(settings)}">${sampleLines([SWASH_LINE])}</div>
    </div>`;
}

function sampleKey(): string {
  const items = COMPARISON_LINES.map(
    (line, i) => `
      <li><span class="key-num">L${i + 1}</span><span class="tag tag-${line.source}">${line.source === "letter" ? "Letter excerpt" : "Diagnostic"}</span>
        <span class="key-text">${escapeHtml(line.text)}</span></li>`,
  ).join("");
  return `<ol class="key">${items}</ol>
    <p class="key-note">Excerpts are verbatim from the Santa letter (L4 joins its two closing lines). Diagnostic lines add what it lacks: accented names, curly double quotes, “ff”.</p>`;
}

/**
 * Build the self-contained specimen page. The page is static: no scripts, no
 * remote resources, and no handwriting variation.
 */
export function buildSpecimenHtml(options: SpecimenHtmlOptions = {}): string {
  const face = options.face ?? OLICANA_ROUGH;
  const v = SPECIMEN_VARIATION;
  const transform = `translateY(${v.baselineDriftPt}pt) rotate(${v.rotationDeg}deg) scale(${1 + v.sizeJitterPct / 100})`;
  const m = PAGE.marginIn;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(face.fullName)} — OpenType feature comparison</title>
<style>
  @font-face {
    font-family: ${cssString(SPECIMEN_FAMILY)};
    src: local(${cssString(face.fullName)}), local(${cssString(face.postScriptName)});
    font-display: block;
  }
  @page { size: ${PAGE.widthIn}in ${PAGE.heightIn}in; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    width: ${PAGE.widthPx}px; height: ${PAGE.heightPx}px; overflow: hidden;
    font-family: "Helvetica Neue", Helvetica, Arial, "Liberation Sans", sans-serif;
    color: #2b2b2b; -webkit-font-smoothing: antialiased;
  }
  .page {
    width: ${PAGE.widthPx}px; height: ${PAGE.heightPx}px;
    padding: ${m}in ${m}in ${m - 0.08}in;
    display: flex; flex-direction: column;
  }
  header h1 { font-size: 15pt; font-weight: 700; margin: 0; letter-spacing: 0.01em; }
  header p { font-size: 8pt; margin: 3pt 0 0; color: #555; line-height: 1.35; }
  h2 {
    font-size: 8.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em;
    margin: 0 0 4pt; padding-bottom: 3pt; border-bottom: 0.75pt solid #222; color: #222;
  }
  section { margin-top: 7pt; }
  .key {
    list-style: none; margin: 0; padding: 0; font-size: 7.5pt; line-height: 1.55; color: #333;
    display: grid; grid-template-columns: 1fr 1fr; column-gap: 14pt;
  }
  .key li { display: flex; gap: 5pt; align-items: baseline; white-space: nowrap; }
  .key-num { font-weight: 700; width: 11pt; }
  .key-note { font-size: 6.6pt; color: #666; margin: 2pt 0 0; line-height: 1.4; }
  .tag {
    display: inline-block; width: 64pt; text-align: center; font-size: 6pt; font-weight: 700;
    text-transform: uppercase; letter-spacing: 0.05em; padding: 0.5pt 0; border-radius: 2pt;
  }
  .tag-letter { border: 0.6pt solid #888; color: #555; }
  .tag-diagnostic { background: #222; color: #fff; border: 0.6pt solid #222; }
  .row {
    display: grid; grid-template-columns: 1.95in 1fr; column-gap: 14pt;
    padding: 4pt 0 3pt; border-bottom: 0.5pt solid #c9c9c9; align-items: start;
  }
  .row:last-child { border-bottom: none; }
  .row-title { font-size: 8.5pt; font-weight: 700; color: #111; }
  .num {
    display: inline-block; width: 12pt; height: 12pt; line-height: 12pt; text-align: center;
    border-radius: 6pt; background: #111; color: #fff; font-size: 7pt; margin-right: 5pt;
  }
  .row-desc { font-size: 6.8pt; color: #555; line-height: 1.35; margin-top: 2pt; }
  .row-code {
    font-family: Menlo, "DejaVu Sans Mono", "Liberation Mono", monospace; font-size: 6pt;
    color: #666; line-height: 1.4; margin-top: 2.5pt;
  }
  .sample {
    font-family: ${cssString(SPECIMEN_FAMILY)};
    font-size: ${SAMPLE_STYLE.fontSizePt}pt; line-height: ${SAMPLE_STYLE.lineHeight};
    color: ${SAMPLE_STYLE.ink}; text-align: ${SAMPLE_STYLE.textAlign};
    letter-spacing: ${SAMPLE_STYLE.letterSpacing}; word-spacing: ${SAMPLE_STYLE.wordSpacing};
    font-weight: 400; font-style: normal; font-synthesis: none;
    font-kerning: normal; font-variant-ligatures: normal; font-optical-sizing: auto;
    transform: ${transform}; white-space: nowrap;
  }
  .sample .line { display: block; }
  .swash-sample { font-size: ${SWASH_STYLE.fontSizePt}pt; line-height: ${SWASH_STYLE.lineHeight}; }
  .swash-grid { display: grid; grid-template-columns: 1fr 1fr; column-gap: 6pt; margin-left: -12pt; }
  .swash-cell { border-left: 0.5pt solid transparent; padding-left: 12pt; }
  .swash-cell + .swash-cell { border-left-color: #c9c9c9; }
  .swash-sample { margin-top: 2pt; }
  footer {
    margin-top: auto; padding-top: 5pt; border-top: 0.5pt solid #c9c9c9;
    font-size: 6.6pt; color: #555; line-height: 1.45;
  }
  footer strong { color: #222; }
</style>
</head>
<body>
<main class="page">
  <header>
    <h1>${escapeHtml(face.fullName)} · OpenType feature comparison</h1>
    <p>Every row sets the same passage at ${SAMPLE_STYLE.fontSizePt} pt, line height ${SAMPLE_STYLE.lineHeight}, ink ${SAMPLE_STYLE.ink}, left-aligned.
      Handwriting drift, rotation and random size changes are off, so differences between rows come from OpenType features alone.
      Print on US Letter at Actual Size (100%).</p>
  </header>

  <section class="sample-key">
    <h2>Sample passage</h2>
    ${sampleKey()}
  </section>

  <section class="matrix">
    <h2>Main comparison</h2>
    ${COMPARISON_CASES.map(comparisonRow).join("")}
  </section>

  <section class="swash">
    <h2>Swashes · liga and calt held on, only swsh changes</h2>
    <div class="swash-grid">${SWASH_CASES.map(swashRow).join("")}</div>
  </section>

  <footer>
    <strong>Face:</strong> ${escapeHtml(face.fullName)} (${escapeHtml(face.postScriptName)}), installed copy resolved by Chromium via CSS local(); this page is static artwork and embeds no font.
    <strong>Rows 2–5 and the swash pair</strong> set every listed tag; kerning on, required shaping (ccmp, locl, mark, mkmk, rlig) untouched. <strong>Row 1</strong> uses Chromium’s normal shaping and may match row 5.
  </footer>
</main>
</body>
</html>`;
}
