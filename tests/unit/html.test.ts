import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { OLICANA_ROUGH, SPECIMEN_VARIATION } from "../../src/specimen/config.js";
import { COMPARISON_CASES, SWASH_CASES, featureSettingsCss } from "../../src/specimen/features.js";
import { buildSpecimenHtml } from "../../src/specimen/html.js";
import { COMPARISON_LINES, FEATURE_PROBES, SWASH_LINE } from "../../src/specimen/sample-text.js";

const html = buildSpecimenHtml();
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function sampleBlocks(): Map<string, { style: string; lines: string[] }> {
  const blocks = new Map<string, { style: string; lines: string[] }>();
  const re = /<div class="sample[^"]*" data-case="([^"]+)" data-specimen-text\s+style="([^"]*)">([\s\S]*?)<\/div>/g;
  for (const m of html.matchAll(re)) {
    const lines = [...m[3]!.matchAll(/<span class="line" data-line="\d+">([\s\S]*?)<\/span>/g)].map((l) => decode(l[1]!));
    blocks.set(m[1]!, { style: decode(m[2]!), lines });
  }
  return blocks;
}

describe("specimen HTML", () => {
  it("resolves only the installed face through local(), with no font file or remote resource", () => {
    assert.match(html, /src: local\("Olicana Rough"\), local\("Olicana-Rough"\);/);
    assert.equal(OLICANA_ROUGH.fullName, "Olicana Rough");
    assert.equal(OLICANA_ROUGH.postScriptName, "Olicana-Rough");
    assert.doesNotMatch(html, /url\(/);
    assert.doesNotMatch(html, /https?:\/\//);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /\.(otf|ttf|woff2?)\b/i);
  });

  it("renders every case once, with its exact feature settings and the same visible text", () => {
    const blocks = sampleBlocks();
    assert.deepEqual([...blocks.keys()], [...COMPARISON_CASES, ...SWASH_CASES].map((c) => c.id));
    for (const c of COMPARISON_CASES) {
      const b = blocks.get(c.id)!;
      assert.equal(b.style, `font-feature-settings: ${featureSettingsCss(c.features)}`, c.id);
      assert.deepEqual(b.lines, COMPARISON_LINES.map((l) => l.text), c.id);
    }
    for (const c of SWASH_CASES) assert.deepEqual(blocks.get(c.id)!.lines, [SWASH_LINE.text]);
  });

  it("sets no per-row size, spacing, colour or alignment (only font-feature-settings varies)", () => {
    for (const [id, b] of sampleBlocks()) assert.match(b.style, /^font-feature-settings: [^;]+$/, id);
  });

  it("disables handwriting drift, rotation and size jitter", () => {
    assert.deepEqual({ ...SPECIMEN_VARIATION }, { baselineDriftPt: 0, rotationDeg: 0, sizeJitterPct: 0 });
    assert.match(html, /transform: translateY\(0pt\) rotate\(0deg\) scale\(1\);/);
    assert.doesNotMatch(html, /Math\.random/);
  });

  it("labels the browser-default row as possibly matching the combined row", () => {
    assert.match(html, /Browser defaults/);
    assert.match(html, /may match row 5/);
  });
});

describe("sample text", () => {
  const all = COMPARISON_LINES.map((l) => l.text).join("\n");

  it("includes a greeting with accented names, repeated letters, curly quotes and a closing", () => {
    assert.match(COMPARISON_LINES[0]!.text, /^Dear .*[éë].*,$/);
    for (const word of ["little", "stickers", "Coffee", "giggled"]) assert.ok(all.includes(word), word);
    for (const ch of ["’", "“", "”"]) assert.ok(all.includes(ch), ch);
    assert.match(COMPARISON_LINES.at(-1)!.text, /^Your friend, Santa Claus$/);
  });

  it("marks the lines that are not from the letter as diagnostic", () => {
    assert.deepEqual(COMPARISON_LINES.map((l) => l.source), ["diagnostic", "letter", "diagnostic", "letter"]);
  });

  const letterPath = new URL("../../specimen.txt", import.meta.url);
  it("uses verbatim excerpts from the Santa letter", { skip: !existsSync(letterPath) && "specimen.txt not present" }, () => {
    const letter = readFileSync(letterPath, "utf8");
    for (const line of [...COMPARISON_LINES, SWASH_LINE].filter((l) => l.source === "letter")) {
      // The closing joins the letter's last two lines; check each part.
      for (const part of line.text.split(/(?<=friend,) /)) assert.ok(letter.includes(part), `missing from letter: ${part}`);
    }
    for (const line of COMPARISON_LINES.filter((l) => l.source === "diagnostic")) {
      assert.ok(!letter.includes(line.text), `diagnostic line is actually in the letter: ${line.text}`);
    }
    assert.doesNotMatch(letter, /[éë“”]/, "diagnostic characters should not already be in the letter");
  });

  it("has feature-specific probes", () => {
    assert.deepEqual(Object.keys(FEATURE_PROBES), ["liga", "calt", "swsh"]);
  });
});
