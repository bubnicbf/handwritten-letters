import { chromium, type Browser, type Page } from "playwright";
import { PAGE, PRINT_DPI } from "../specimen/config.js";

/**
 * Launch local Chromium. By default this is Playwright's Chromium
 * (`npm run setup:chromium`); set CHROMIUM_PATH to use another local build.
 */
export async function launchChromium(): Promise<Browser> {
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  try {
    return await chromium.launch({ executablePath, headless: true });
  } catch (err) {
    const hint = executablePath
      ? `CHROMIUM_PATH=${executablePath} could not be launched.`
      : "Run `npm run setup:chromium` once, or set CHROMIUM_PATH to a local Chromium/Chrome binary.";
    throw new Error(`Could not start Chromium. ${hint}\n${(err as Error).message}`);
  }
}

/** A page sized to one US Letter sheet, rendered at print resolution. */
export async function openLetterPage(browser: Browser, scale = PRINT_DPI / 96): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: PAGE.widthPx, height: PAGE.heightPx },
    deviceScaleFactor: scale,
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  // tsx/esbuild wraps named helpers in page functions with __name(); give the
  // page a no-op so functions passed to page.evaluate() run unchanged.
  await context.addInitScript({ content: "globalThis.__name = globalThis.__name || ((fn) => fn);" });
  // The specimen is static and self-contained: refuse any network request.
  await context.route("**/*", (route) => {
    const url = route.request().url();
    return url.startsWith("data:") || url === "about:blank" ? route.continue() : route.abort();
  });
  return context.newPage();
}

export async function loadHtml(page: Page, html: string): Promise<void> {
  await page.setContent(html, { waitUntil: "load" });
  // Ask for the face explicitly, then wait until every font request settles.
  await page.evaluate(async () => {
    await Promise.allSettled([...document.fonts].map((f) => f.load()));
    await document.fonts.ready;
  });
}
