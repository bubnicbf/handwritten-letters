import type { InkBox, Measurer, RunMetrics, RunRequest } from "../../src/letter/layout.js";

/**
 * Deterministic stand-in for Chromium: every code point advances `charWidth`,
 * the context space advances `gap`, and ink matches the advance unless a
 * word (all forms) or "word|context" (one form) overrides it.
 */
export class FakeMeasurer implements Measurer {
  readonly calls: RunRequest[][] = [];
  constructor(
    readonly opts: {
      charWidth?: number;
      gap?: number;
      ink?: Record<string, Partial<InkBox>>;
      advance?: Record<string, number>;
    } = {},
  ) {}

  async measure(runs: readonly RunRequest[]): Promise<RunMetrics[]> {
    this.calls.push([...runs]);
    const cw = this.opts.charWidth ?? 10;
    return runs.map((r) => {
      const key = r.context === null ? r.text : `${r.text}|${r.context}`;
      // advance["word"] sets the line-final form only; advance["word| x"] a contextual form.
      const advance = this.opts.advance?.[key] ?? [...r.text].length * cw;
      const ink = { left: 0, right: advance, top: -15, bottom: 5, ...(this.opts.ink?.[r.text] ?? {}), ...(this.opts.ink?.[key] ?? {}) };
      return { advance, gap: r.context === null ? 0 : (this.opts.gap ?? 5), ink };
    });
  }
}
