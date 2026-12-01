import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { layoutLetter } from "../../src/letter/layout.js";
import { DEFAULT_LETTER_SETTINGS } from "../../src/letter/settings.js";
import { escapeXml, letterCss, renderLetterSvg } from "../../src/letter/svg.js";
import { parseLetterText } from "../../src/letter/text.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

const fixture = readFileSync(new URL("../fixtures/letter-sample.txt", import.meta.url), "utf8");

const unescape = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Each word element as { visible, context } (the context tspan is the hidden shaping context). */
function wordElements(svg: string): { visible: string; context: string | null; raw: string }[] {
  return [...svg.matchAll(/<text class="word"[^>]*>([\s\S]*?)<\/text>/g)].map((m) => {
    const raw = m[1]!;
    const ctx = /<tspan class="ctx" aria-hidden="true">([\s\S]*?)<\/tspan>$/.exec(raw);
    const visible = ctx ? raw.slice(0, ctx.index) : raw;
    assert.doesNotMatch(visible, /</, "visible text must not contain markup");
    return { visible: unescape(visible), context: ctx ? unescape(ctx[1]!) : null, raw };
  });
}

async function render(text: string) {
  const layout = await layoutLetter(text, { contentWidth: 2000 }, new FakeMeasurer());
  return { layout, svg: renderLetterSvg(layout, { title: "Test & <letter>" }) };
}

describe("letter SVG", () => {
  it("renders each word with its attached punctuation as exactly one text element", async () => {
    const { svg } = await render(fixture);
    const expected = parseLetterText(fixture).flatMap((l) => (l.kind === "text" ? l.words : []));
    assert.deepEqual(wordElements(svg).map((w) => w.visible), expected);
  });

  it("keeps curly apostrophes, accents, paired quotes, hyphens and ellipses inside their word", async () => {
    const { svg } = await render("Dear Zoë & Renée, “Coffee?” I’ll be well-meaning, rude…but kind.");
    const visible = wordElements(svg).map((w) => w.visible);
    for (const w of ["Zoë", "Renée,", "“Coffee?”", "I’ll", "well-meaning,", "rude…but"]) assert.ok(visible.includes(w), w);
    assert.equal(visible.length, 10);
  });

  it("escapes XML-sensitive characters in text, context and title", async () => {
    const { svg } = await render(`Tom & Jerry <script>alert("x")</script> 'quoted' a<b`);
    assert.doesNotMatch(svg, /<script/);
    assert.match(svg, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
    assert.match(svg, /<title>Test &amp; &lt;letter&gt;<\/title>/);
    const els = wordElements(svg);
    assert.deepEqual(els.map((w) => w.visible), ["Tom", "&", "Jerry", `<script>alert("x")</script>`, "'quoted'", "a<b"]);
    // The hidden context before "&" and "<script>" is escaped too.
    assert.equal(els[0]!.context, " &");
    assert.match(els[0]!.raw, /<tspan class="ctx" aria-hidden="true"> &amp;<\/tspan>$/);
    // No raw ampersand that is not an entity, anywhere.
    assert.doesNotMatch(svg, /&(?!amp;|lt;|gt;|quot;|apos;)/);
  });

  it("hides the shaping context and uses one stylesheet with the installed face only", () => {
    const css = letterCss(DEFAULT_LETTER_SETTINGS);
    assert.match(css, /src: local\("Olicana Rough"\), local\("Olicana-Rough"\)/);
    assert.match(css, /tspan\.ctx \{ fill-opacity: 0; \}/);
    assert.match(css, /font-feature-settings: "kern" 1, "liga" 1, "clig" 0, "calt" 1, "dlig" 0, "hlig" 0, "swsh" 0, "cswh" 0, "salt" 0/);
    assert.match(css, /white-space: pre/);
    assert.doesNotMatch(css, /url\(|\.(otf|ttf|woff2?)\b/i);
  });

  it("keeps the complete source text, in order, across wrapped lines", async () => {
    const layout = await layoutLetter(fixture, { contentWidth: 150 }, new FakeMeasurer());
    const svg = renderLetterSvg(layout);
    const expected = parseLetterText(fixture).flatMap((l) => (l.kind === "text" ? l.words : []));
    assert.ok(layout.lines.length > expected.length / 3, "should wrap");
    assert.deepEqual(wordElements(svg).map((w) => w.visible), expected);
  });

  it("draws margin guides only when asked", async () => {
    const { layout } = await render("a");
    assert.doesNotMatch(renderLetterSvg(layout), /class="guides"/);
    assert.match(renderLetterSvg(layout, { guides: true }), /class="guides"/);
  });

  it("escapeXml covers the five XML specials", () => {
    assert.equal(escapeXml(`&<>"'`), "&amp;&lt;&gt;&quot;&apos;");
  });
});
