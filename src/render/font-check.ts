import type { CDPSession, Page } from "playwright";
import type { InstalledFace } from "../specimen/config.js";
import { SPECIMEN_FAMILY } from "../specimen/html.js";

export interface PlatformFontUsage {
  familyName: string;
  postScriptName?: string;
  isCustomFont: boolean;
  glyphCount: number;
}

export interface NodeFontReport {
  caseId: string;
  line: number;
  text: string;
  fonts: PlatformFontUsage[];
}

export class FontUnavailableError extends Error {
  constructor(
    readonly face: InstalledFace,
    readonly detail: string,
    readonly report: NodeFontReport[] = [],
  ) {
    super(
      `Chromium could not render the installed face "${face.fullName}" (PostScript "${face.postScriptName}"). ` +
        `${detail} Refusing to render with a fallback font. ` +
        `Check that the font is installed for this user (macOS Font Book) and that Chromium can see it.`,
    );
    this.name = "FontUnavailableError";
  }
}

export function isInstalledFace(font: PlatformFontUsage, face: InstalledFace): boolean {
  return font.familyName === face.fullName || font.postScriptName === face.postScriptName;
}

/**
 * Ask Chromium which platform fonts actually drew each specimen line
 * (DevTools `CSS.getPlatformFontsForNode`). Throws FontUnavailableError unless
 * every glyph of every specimen line came from the installed face.
 */
export interface VerifyFaceOptions {
  /** CSS family that the page maps to the installed face via local(). */
  family?: string;
  /** Elements whose rendered fonts are checked. */
  selector?: string;
  /** Wording used in error messages ("specimen text", "letter text"). */
  what?: string;
}

export async function verifyRenderedFace(
  page: Page,
  face: InstalledFace,
  options: VerifyFaceOptions = {},
): Promise<NodeFontReport[]> {
  const family = options.family ?? SPECIMEN_FAMILY;
  const selector = options.selector ?? "[data-specimen-text] .line";
  const what = options.what ?? "specimen text";
  const faceStatus = await page.evaluate((family) => {
    const faces = [...document.fonts].filter((f) => f.family.replace(/^["']|["']$/g, "") === family);
    return faces.map((f) => f.status);
  }, family);
  if (!faceStatus.includes("loaded")) {
    throw new FontUnavailableError(
      face,
      `CSS local() lookup failed (FontFace status: ${faceStatus.join(", ") || "none"}).`,
    );
  }

  const cdp: CDPSession = await page.context().newCDPSession(page);
  try {
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
      nodeId: root.nodeId,
      selector,
    });
    if (nodeIds.length === 0) throw new Error(`No ${what} found on the page (${selector}).`);

    const report: NodeFontReport[] = [];
    for (const nodeId of nodeIds) {
      const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
      const meta = await cdp.send("DOM.resolveNode", { nodeId });
      const objectId = meta.object.objectId;
      if (!objectId) throw new Error("Could not resolve specimen node.");
      const { result } = await cdp.send("Runtime.callFunctionOn", {
        objectId,
        returnByValue: true,
        functionDeclaration:
          "function () { const c = this.closest('[data-case]'); return { caseId: c ? c.dataset.case : (this.getAttribute('data-label') || ''), line: Number(this.dataset.line || 0), text: this.textContent }; }",
      });
      const info = result.value as { caseId: string; line: number; text: string };
      report.push({ ...info, fonts: fonts as PlatformFontUsage[] });
    }

    const offenders = report.filter((r) => r.fonts.length === 0 || r.fonts.some((f) => !isInstalledFace(f, face)));
    if (offenders.length > 0) {
      const sample = offenders
        .slice(0, 4)
        .map((r) => `${r.caseId} line ${r.line}: ${r.fonts.map((f) => `${f.familyName} (${f.glyphCount})`).join(", ") || "no fonts"}`)
        .join("; ");
      throw new FontUnavailableError(face, `Chromium drew ${what} with other fonts: ${sample}.`, report);
    }
    return report;
  } finally {
    await cdp.detach().catch(() => {});
  }
}
