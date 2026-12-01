/** Chromium checks for the letter SVG that do not need Olicana Rough installed. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { layoutLetter } from "../../src/letter/layout.js";
import { renderLetter, renderLetterFile } from "../../src/letter/render-letter.js";
import { renderLetterSvg } from "../../src/letter/svg.js";
import { parseLetterText } from "../../src/letter/text.js";
import { launchChromium, openPage } from "../../src/render/browser.js";
import { FontUnavailableError } from "../../src/render/font-check.js";
import { FakeMeasurer } from "../helpers/fake-measurer.js";

const MISSING = { fullName: "Olicana Rough Missing Test Face", postScriptName: "OlicanaRough-MissingTestFace" };
const fixturePath = new URL("../fixtures/letter-sample.txt", import.meta.url);
const fixture = readFileSync(fixturePath, "utf8");

describe("letter SVG in Chromium (no font needed)", () => {
  let browser: Browser;
  before(async () => {
    browser = await launchChromium();
  });
  after(async () => {
    await browser?.close();
  });

  it("is well-formed SVG whose words read back exactly, with markup-like text kept literal", async () => {
    const layout = await layoutLetter(fixture + "\nTom & Jerry <script>x</script>", { contentWidth: 300 }, new FakeMeasurer());
    const svgPath = join(mkdtempSync(join(tmpdir(), "letter-")), "fixture.svg");
    writeFileSync(svgPath, renderLetterSvg(layout));
    const page = await openPage(browser, { width: layout.width, height: 400 });
    try {
      await page.goto(pathToFileURL(svgPath).href, { waitUntil: "load" });
      const result = await page.evaluate(() => ({
        root: document.documentElement.namespaceURI + " " + document.documentElement.localName,
        errors: document.getElementsByTagName("parsererror").length,
        scripts: document.getElementsByTagName("script").length,
        words: [...document.querySelectorAll("text.word")].map((t) =>
          [...t.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(""),
        ),
      }));
      assert.equal(result.root, "http://www.w3.org/2000/svg svg");
      assert.equal(result.errors, 0);
      assert.equal(result.scripts, 0);
      const expected = parseLetterText(fixture + "\nTom & Jerry <script>x</script>").flatMap((l) => (l.kind === "text" ? l.words : []));
      assert.deepEqual(result.words, expected);
    } finally {
      await page.context().close();
    }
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
