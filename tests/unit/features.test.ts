import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COMPARISON_CASES,
  CONTROLLED_BASELINE,
  FEATURE_ORDER,
  SWASH_CASES,
  caseById,
  changedTags,
  featureSettingsCss,
} from "../../src/specimen/features.js";

describe("feature matrix", () => {
  it("has the five comparison cases in order", () => {
    assert.deepEqual(
      COMPARISON_CASES.map((c) => [c.number, c.id]),
      [
        [1, "browser-default"],
        [2, "controlled-baseline"],
        [3, "liga"],
        [4, "calt"],
        [5, "liga-calt"],
      ],
    );
  });

  it("browser defaults use no overrides while the baseline sets liga, calt and swsh off explicitly", () => {
    const def = caseById("browser-default");
    const base = caseById("controlled-baseline");
    assert.equal(def.features, null);
    assert.equal(featureSettingsCss(def.features), "normal");
    const css = featureSettingsCss(base.features);
    assert.notEqual(css, "normal");
    for (const tag of ["liga", "calt", "swsh"]) assert.match(css, new RegExp(`"${tag}" 0`));
    assert.match(css, /"kern" 1/);
    assert.match(def.label, /default/i);
  });

  it("each controlled case changes only its own tags from the baseline", () => {
    const expected: Record<string, string[]> = {
      "controlled-baseline": [],
      liga: ["liga"],
      calt: ["calt"],
      "liga-calt": ["liga", "calt"],
    };
    for (const [id, tags] of Object.entries(expected)) {
      const f = caseById(id).features;
      assert.ok(f, `${id} must be controlled`);
      assert.deepEqual(changedTags(CONTROLLED_BASELINE, f), tags, id);
    }
  });

  it("keeps kerning on and every other optional feature off in controlled cases", () => {
    for (const c of COMPARISON_CASES.filter((c) => c.features)) {
      const f = c.features!;
      assert.equal(f.kern, 1, `${c.id} kern`);
      for (const tag of ["clig", "dlig", "hlig", "swsh", "cswh", "salt"] as const) assert.equal(f[tag], 0, `${c.id} ${tag}`);
    }
  });

  it("writes every tag explicitly, in a fixed order, for controlled cases", () => {
    for (const c of [...COMPARISON_CASES.filter((c) => c.features), ...SWASH_CASES]) {
      const css = featureSettingsCss(c.features);
      const tags = [...css.matchAll(/"(\w{4})" [01]/g)].map((m) => m[1]);
      assert.deepEqual(tags, FEATURE_ORDER, c.id);
    }
  });

  it("swash pair holds liga and calt on and changes only swsh", () => {
    const [off, on] = SWASH_CASES;
    assert.ok(off && on);
    assert.deepEqual(changedTags(off.features, on.features), ["swsh"]);
    for (const c of SWASH_CASES) {
      assert.equal(c.features.liga, 1);
      assert.equal(c.features.calt, 1);
    }
    assert.equal(off.features.swsh, 0);
    assert.equal(on.features.swsh, 1);
  });
});
