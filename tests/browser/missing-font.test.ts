import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launchChromium, loadHtml, openLetterPage } from "../../src/render/browser.js";
import { FontUnavailableError, isInstalledFace, verifyRenderedFace } from "../../src/render/font-check.js";
import { OLICANA_ROUGH } from "../../src/specimen/config.js";
import { PDF_NAME, generateSpecimen } from "../../src/specimen/generate.js";
import { buildSpecimenHtml } from "../../src/specimen/html.js";

// A face that cannot exist on any machine, so Chromium has to fall back.
const MISSING = { fullName: "Olicana Rough Missing Test Face", postScriptName: "OlicanaRough-MissingTestFace" };

describe("missing installed face", () => {
  let browser: Browser;
  before(async () => {
    browser = await launchChromium();
  });
  after(async () => {
    await browser?.close();
  });

  it("generateSpecimen fails with a clear FontUnavailableError and writes no PDF", async () => {
    const outDir = mkdtempSync(join(tmpdir(), "specimen-missing-"));
    await assert.rejects(generateSpecimen({ outDir, face: MISSING, browser }), (err: unknown) => {
      assert.ok(err instanceof FontUnavailableError);
      assert.match(err.message, /could not render the installed face "Olicana Rough Missing Test Face"/);
      assert.match(err.message, /Refusing to produce a specimen with a fallback font/);
      return true;
    });
    assert.equal(existsSync(join(outDir, PDF_NAME)), false);
  });

  it("the rendered-font check rejects text that Chromium drew with a fallback font", async () => {
    const page = await openLetterPage(browser, 1);
    try {
      await loadHtml(page, buildSpecimenHtml({ face: MISSING }));
      await assert.rejects(verifyRenderedFace(page, MISSING), FontUnavailableError);
    } finally {
      await page.context().close();
    }
  });

  it("the DevTools rendered-font check rejects a different installed face standing in for Olicana Rough", async (t) => {
    // Resolve the specimen family to some other font that is installed, so the
    // CSS local() lookup succeeds and only the CDP platform-font check can catch it.
    const standIns = [
      { fullName: "Helvetica", postScriptName: "Helvetica" },
      { fullName: "Arial", postScriptName: "ArialMT" },
      { fullName: "DejaVu Sans", postScriptName: "DejaVuSans" },
      { fullName: "Liberation Sans", postScriptName: "LiberationSans" },
    ];
    const page = await openLetterPage(browser, 1);
    try {
      for (const standIn of standIns) {
        await loadHtml(page, buildSpecimenHtml({ face: standIn }));
        const loaded = await page.evaluate(() => [...document.fonts].some((f) => f.status === "loaded"));
        if (!loaded) continue;
        await assert.rejects(verifyRenderedFace(page, OLICANA_ROUGH), (err: unknown) => {
          assert.ok(err instanceof FontUnavailableError);
          assert.match(err.message, /drew specimen text with other fonts/);
          return true;
        });
        return;
      }
      t.skip("none of the stand-in fonts is installed here");
    } finally {
      await page.context().close();
    }
  });

  it("matches the face by full name or PostScript name only", () => {
    const face = { fullName: "Olicana Rough", postScriptName: "Olicana-Rough" };
    assert.ok(isInstalledFace({ familyName: "Olicana Rough", isCustomFont: false, glyphCount: 3 }, face));
    assert.ok(isInstalledFace({ familyName: "x", postScriptName: "Olicana-Rough", isCustomFont: false, glyphCount: 3 }, face));
    assert.ok(!isInstalledFace({ familyName: "Times", postScriptName: "Times-Roman", isCustomFont: false, glyphCount: 3 }, face));
    assert.ok(!isInstalledFace({ familyName: "Olicana Smooth", postScriptName: "Olicana-Smooth", isCustomFont: false, glyphCount: 3 }, face));
  });
});
