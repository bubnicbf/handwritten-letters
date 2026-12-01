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
  return openPage(browser, { width: PAGE.widthPx, height: PAGE.heightPx, scale });
}

/**
 * A light-mode page with no network access (only data:, about:blank and
 * local file: URLs load), at the given CSS size and device scale.
 */
export async function openPage(
  browser: Browser,
  { width, height, scale = 1 }: { width: number; height: number; scale?: number },
): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: Math.ceil(width), height: Math.ceil(height) },
    deviceScaleFactor: scale,
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  // tsx/esbuild wraps named helpers in page functions with __name(); give the
  // page a no-op so functions passed to page.evaluate() run unchanged.
  await context.addInitScript({ content: "globalThis.__name = globalThis.__name || ((fn) => fn);" });
  // Pages are static and self-contained: refuse any network request.
  await context.route("**/*", (route) => {
    const url = route.request().url();
    return url.startsWith("data:") || url.startsWith("file:") || url === "about:blank" ? route.continue() : route.abort();
  });
  return context.newPage();
}

export async function loadHtml(page: Page, html: string): Promise<void> {
  await page.setContent(html, { waitUntil: "load" });
  await waitForFonts(page);
}

/** Ask for every declared face explicitly, then wait until all font requests settle. */
export async function waitForFonts(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.allSettled([...document.fonts].map((f) => f.load()));
    await document.fonts.ready;
  });
}
