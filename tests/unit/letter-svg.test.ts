import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { wrapLetter } from "../../src/letter/layout.js";
import { paginate } from "../../src/letter/paginate.js";
import { pagePaths } from "../../src/letter/render-letter.js";
import { DEFAULT_LETTER_SETTINGS, contentBox, parseLength, resolveLetterSettings } from "../../src/letter/settings.js";
import { escapeXml, letterCss, renderPageSvg, wordElement } from "../../src/letter/svg.js";
import { parseLetterText } from "../../src/letter/text.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

const fixture = readFileSync(new URL("../fixtures/letter-sample.txt", import.meta.url), "utf8");
const unescape = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function wordElements(svg: string): { visible: string; context: string | null; raw: string }[] {
  return [...svg.matchAll(/<text class="word"[^>]*>([\s\S]*?)<\/text>/g)].map((m) => {
    const raw = m[1]!;
    const ctx = /<tspan class="ctx" aria-hidden="true">([\s\S]*?)<\/tspan>$/.exec(raw);
    // With context, the word's own text node ends with the context space; only the next character is hidden.
    const own = ctx ? raw.slice(0, ctx.index) : raw;
    if (ctx) assert.match(own, / $/, "the context space stays in the word's text node");
    const visible = ctx ? own.slice(0, -1) : own;
    assert.doesNotMatch(visible, /</, "visible text must not contain markup");
    return { visible: unescape(visible), context: ctx ? " " + unescape(ctx[1]!) : null, raw };
  });
}

async function render(text: string, fake = new FakeMeasurer({ charWidth: 8 })) {
  const letter = await wrapLetter(text, {}, fake);
  const { pages } = paginate(letter);
  return { letter, pages, svgs: pages.map((p) => renderPageSvg(p, pages.length, letter.settings, { title: "Test & <letter>" })) };
}

describe("print defaults", () => {
  it("uses US Letter portrait, 0.85in margins, 17pt type on 25pt baselines", () => {
    const s = DEFAULT_LETTER_SETTINGS;
    assert.deepEqual(s.page, { width: 612, height: 792 });
    assert.deepEqual(s.margins, { top: 61.2, right: 61.2, bottom: 61.2, left: 61.2 });
    assert.equal(s.fontSize, 17);
    assert.equal(s.lineHeight, 25);
    const box = contentBox(s);
    assert.ok(Math.abs(box.width - 489.6) < 1e-9 && Math.abs(box.height - 669.6) < 1e-9, JSON.stringify(box));
  });
  it("parses lengths into points and keeps the --width override", () => {
    assert.ok(Math.abs(parseLength("0.85in") - 61.2) < 1e-9);
    assert.equal(parseLength("17"), 17);
    assert.equal(parseLength("24px"), 18);
    assert.ok(Math.abs(parseLength("25.4mm") - 72) < 1e-9);
    const s = resolveLetterSettings({ contentWidth: 400 });
    assert.equal(contentBox(s).width, 400);
    assert.equal(s.margins.left, 61.2);
  });
  it("names pages in order, keeping the single-page name", () => {
    assert.deepEqual(pagePaths("out/x.svg", 1), ["out/x.svg"]);
    assert.deepEqual(pagePaths("out/x.svg", 3), ["out/x-p01.svg", "out/x-p02.svg", "out/x-p03.svg"]);
    assert.equal(pagePaths("x.svg", 120)[0], "x-p001.svg");
    assert.deepEqual(pagePaths("x.svg", 0), []);
  });
});

describe("page SVG", () => {
  it("is 612pt × 792pt with a matching point viewBox and 17 user units = 17pt type", async () => {
    const { svgs } = await render(fixture);
    assert.match(svgs[0]!, /<svg [^>]*width="612pt" height="792pt" viewBox="0 0 612 792"/);
    assert.match(letterCss(DEFAULT_LETTER_SETTINGS), /font-size: 17px;/);
  });
  it("renders each word with its attached punctuation as exactly one text element, in source order", async () => {
    const { svgs } = await render(fixture);
    const expected = parseLetterText(fixture).flatMap((l) => (l.kind === "text" ? l.words : []));
    assert.deepEqual(svgs.flatMap((s) => wordElements(s).map((w) => w.visible)), expected);
  });
  it("keeps curly apostrophes, accents, paired quotes, hyphens and ellipses inside their word", async () => {
    const { svgs } = await render("Dear Zoë & Renée, “Coffee?” I’ll be well-meaning, rude…but kind.");
    const visible = wordElements(svgs[0]!).map((w) => w.visible);
    for (const w of ["Zoë", "Renée,", "“Coffee?”", "I’ll", "well-meaning,", "rude…but"]) assert.ok(visible.includes(w), w);
  });
  it("escapes XML-sensitive characters in text, context and title", async () => {
    const { svgs } = await render(`Tom & Jerry <script>alert("x")</script> 'quoted' a<b`);
    const svg = svgs[0]!;
    assert.doesNotMatch(svg, /<script/);
    assert.match(svg, /<title>Test &amp; &lt;letter&gt; — page 1 of 1<\/title>/);
    assert.deepEqual(wordElements(svg).map((w) => w.visible), ["Tom", "&", "Jerry", `<script>alert("x")</script>`, "'quoted'", "a<b"]);
    assert.doesNotMatch(svg, /&(?!amp;|lt;|gt;|quot;|apos;)/);
  });
  it("labels pages, paragraphs, source lines, columns and token fragments", async () => {
    const { svgs } = await render("See https://example.org/" + "a".repeat(80) + "\n\nEnd");
    assert.match(svgs[0]!, /data-page="1" data-pages="1"/);
    assert.match(svgs[0]!, /data-fragment="1\/\d"/);
    assert.match(svgs[0]!, /<g class="line" data-paragraph="1" data-source-line="3">/);
    assert.match(svgs[0]!, /data-column="5"/);
  });
  it("draws the content area guide only when asked", async () => {
    const { letter, pages } = await render("a");
    assert.doesNotMatch(renderPageSvg(pages[0]!, 1, letter.settings), /class="guides"/);
    assert.match(renderPageSvg(pages[0]!, 1, letter.settings, { guides: true }), /<rect class="guides" x="61.2" y="61.2" width="489.6" height="669.6"/);
  });
  it("keeps the context space in the word's text node and hides only the next character", () => {
    assert.equal(wordElement("Merry", " C", 1, 2), `<text class="word" x="1" y="2">Merry <tspan class="ctx" aria-hidden="true">C</tspan></text>`);
    assert.equal(wordElement("Tom", " &", 1, 2), `<text class="word" x="1" y="2">Tom <tspan class="ctx" aria-hidden="true">&amp;</tspan></text>`);
    assert.equal(wordElement("end.", null, 1, 2), `<text class="word" x="1" y="2">end.</text>`);
  });
  it("hides the shaping context and uses one stylesheet with the installed face only", () => {
    const css = letterCss(DEFAULT_LETTER_SETTINGS);
    assert.match(css, /src: local\("Olicana Rough"\), local\("Olicana-Rough"\)/);
    assert.match(css, /tspan\.ctx \{ fill-opacity: 0; \}/);
    assert.doesNotMatch(css, /url\(|\.(otf|ttf|woff2?)\b/i);
  });
  it("escapeXml covers the five XML specials", () => {
    assert.equal(escapeXml(`&<>"'`), "&amp;&lt;&gt;&quot;&apos;");
  });
});
