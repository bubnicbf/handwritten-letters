/** Chromium checks for letter pages that do not need Olicana Rough installed. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { FallbackGlyphError, wrapLetter } from "../../src/letter/layout.js";
import { ChromiumMeasurer, INK_SCALE } from "../../src/letter/measure-chromium.js";
import { paginate } from "../../src/letter/paginate.js";
import { renderLetter, renderLetterFile } from "../../src/letter/render-letter.js";
import { PX_PER_PT, resolveLetterSettings } from "../../src/letter/settings.js";
import { renderPageSvg } from "../../src/letter/svg.js";
import { parseLetterText } from "../../src/letter/text.js";
import { launchChromium, openPage } from "../../src/render/browser.js";
import { FontUnavailableError } from "../../src/render/font-check.js";
import { inspectPdf } from "../../src/render/pdf.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";
import { STAND_IN_FACES } from "../helpers/letter-render.js";

const MISSING = { fullName: "Olicana Rough Missing Test Face", postScriptName: "OlicanaRough-MissingTestFace" };
const fixturePath = new URL("../fixtures/letter-sample.txt", import.meta.url);
const fixture = readFileSync(fixturePath, "utf8");
const longFixture = readFileSync(new URL("../fixtures/letter-long.txt", import.meta.url), "utf8");

describe("letter pages in Chromium (no Olicana Rough needed)", () => {
  let browser: Browser;
  let standIn: (typeof STAND_IN_FACES)[number] | undefined;
  before(async () => {
    browser = await launchChromium();
    for (const face of STAND_IN_FACES) {
      try {
        const m = await ChromiumMeasurer.open(browser, resolveLetterSettings({ face }));
        await m.close();
        standIn = face;
        break;
      } catch {
        // not installed here
      }
    }
  });
  after(async () => {
    await browser?.close();
  });

  async function writePages(text: string) {
    const letter = await wrapLetter(text, {}, new FakeMeasurer({ charWidth: 8 }));
    const { pages } = paginate(letter);
    const dir = mkdtempSync(join(tmpdir(), "letter-"));
    const paths = pages.map((p, i) => {
      const path = join(dir, `page-${i + 1}.svg`);
      writeFileSync(path, renderPageSvg(p, pages.length, letter.settings));
      return path;
    });
    return { letter, pages, paths };
  }

  it("opens each page as well-formed SVG whose words read back exactly, with markup-like text kept literal", async () => {
    const text = fixture + "\nTom & Jerry <script>x</script>";
    const { paths } = await writePages(text);
    const page = await openPage(browser, { width: 816, height: 1056 });
    const words: string[] = [];
    try {
      for (const p of paths) {
        await page.goto(pathToFileURL(p).href, { waitUntil: "load" });
        const r = await page.evaluate(() => ({
          errors: document.getElementsByTagName("parsererror").length,
          scripts: document.getElementsByTagName("script").length,
          words: [...document.querySelectorAll("text.word")].map((t) =>
            [...t.childNodes]
              .filter((n) => n.nodeType === Node.TEXT_NODE)
              .map((n) => n.textContent)
              .join("")
              // the context space before the hidden next character belongs to the gap, not the word
              .replace(t.querySelector("tspan.ctx") ? / $/ : /$^/, ""),
          ),
        }));
        assert.equal(r.errors, 0);
        assert.equal(r.scripts, 0);
        words.push(...r.words);
      }
    } finally {
      await page.context().close();
    }
    assert.deepEqual(words, parseLetterText(text).flatMap((l) => (l.kind === "text" ? l.words : [])));
  });

  it("renders every page at 8.5 × 11 in and prints each to exactly one US Letter page", async () => {
    const { paths } = await writePages(longFixture);
    assert.ok(paths.length >= 3, `expected several pages, got ${paths.length}`);
    const page = await openPage(browser, { width: 816, height: 1056 });
    try {
      for (const p of paths) {
        await page.goto(pathToFileURL(p).href, { waitUntil: "load" });
        const geo = await page.evaluate(() => {
          const r = document.documentElement.getBoundingClientRect();
          const t = document.querySelector("text.word") as SVGTextElement;
          return { w: r.width, h: r.height, unit: t.getScreenCTM()!.a, fontSize: getComputedStyle(t).fontSize };
        });
        assert.deepEqual([geo.w, geo.h], [816, 1056], "8.5in × 11in at 96 CSS px per inch");
        assert.ok(Math.abs(geo.unit - PX_PER_PT) < 1e-9, "one user unit is one point");
        assert.equal(geo.fontSize, "17px"); // 17 user units = 17pt
        const pdf = await inspectPdf(await page.pdf({ width: "8.5in", height: "11in", margin: { top: "0", right: "0", bottom: "0", left: "0" }, printBackground: true }));
        assert.equal(pdf.pageCount, 1, `${p} prints to ${pdf.pageCount} pages`);
        assert.deepEqual(pdf.pageSizesPt, [{ width: 612, height: 792 }]);
      }
    } finally {
      await page.context().close();
    }
  });

  it("agrees with the page on what 17 points means (measured advance = rendered advance)", async (t) => {
    if (!standIn) return t.skip("no stand-in font installed");
    const { letter, svgs } = await renderLetter("Merry Christmas, William! coffee", { face: standIn }, { browser });
    const dir = mkdtempSync(join(tmpdir(), "letter-"));
    const path = join(dir, "page.svg");
    writeFileSync(path, svgs[0]!);
    const page = await openPage(browser, { width: 816, height: 1056, scale: INK_SCALE });
    try {
      await page.goto(pathToFileURL(path).href, { waitUntil: "load" });
      const rendered = await page.evaluate(() =>
        [...document.querySelectorAll("text.word")].map((t) => {
          const el = t as SVGTextElement;
          const n = el.firstChild!.textContent!.replace(/ $/, "").length; // word without its context space
          const hasCtx = el.querySelector("tspan.ctx") !== null;
          return hasCtx ? el.getStartPositionOfChar(n).x - el.getStartPositionOfChar(0).x : el.getComputedTextLength();
        }),
      );
      const measured = letter.paragraphs[0]!.lines[0]!.runs.map((r) => r.metrics.advance);
      assert.equal(rendered.length, measured.length);
      // Chromium positions text in 1/64 CSS px steps, so allow 0.05pt; a unit mix-up (px vs pt) would be off by a third.
      rendered.forEach((a, i) => assert.ok(Math.abs(a - measured[i]!) < 0.05, `run ${i}: page ${a} vs measured ${measured[i]}`));
    } finally {
      await page.context().close();
    }
  });

  it("flags a fallback glyph with its code points and source location, but not composed accents", async (t) => {
    if (!standIn) return t.skip("no stand-in font installed");
    const text = "Dear Zoë and Renée,\n\nSnow falls: 雪 and more 雪!";
    await assert.rejects(renderLetter(text, { face: standIn }, { browser }), (e: unknown) => {
      assert.ok(e instanceof FallbackGlyphError, String(e));
      assert.deepEqual(
        e.diagnostics.map((d) => [d.text, d.codePoints, d.sourceLine, d.column]),
        [
          ["雪", "U+96EA", 3, 13],
          ["雪", "U+96EA", 3, 24],
        ],
      );
      assert.match(e.message, /line 3, column 13: “雪” U\+96EA → drawn with /);
      return true;
    });
  });

  it("fails with FontUnavailableError when the face is not installed, and writes no SVG", async () => {
    await assert.rejects(renderLetter("Dear William,", { face: MISSING }, { browser }), (e: unknown) => {
      assert.ok(e instanceof FontUnavailableError);
      assert.match(e.message, /could not render the installed face "Olicana Rough Missing Test Face"/);
      return true;
    });
    const out = join(mkdtempSync(join(tmpdir(), "letter-")), "missing.svg");
    await assert.rejects(renderLetterFile(fileURLToPath(fixturePath), out, { face: MISSING }, { browser }), FontUnavailableError);
    assert.equal(existsSync(out), false);
  });
});
