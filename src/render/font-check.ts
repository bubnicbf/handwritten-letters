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
        `${detail} Refusing to produce a specimen with a fallback font. ` +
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
export async function verifyRenderedFace(page: Page, face: InstalledFace): Promise<NodeFontReport[]> {
  const faceStatus = await page.evaluate((family) => {
    const faces = [...document.fonts].filter((f) => f.family.replace(/^["']|["']$/g, "") === family);
    return faces.map((f) => f.status);
  }, SPECIMEN_FAMILY);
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
      selector: "[data-specimen-text] .line",
    });
    if (nodeIds.length === 0) throw new Error("No specimen text found on the page.");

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
          "function () { return { caseId: this.closest('[data-case]').dataset.case, line: Number(this.dataset.line), text: this.textContent }; }",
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
      throw new FontUnavailableError(face, `Chromium drew specimen text with other fonts: ${sample}.`, report);
    }
    return report;
  } finally {
    await cdp.detach().catch(() => {});
  }
}
