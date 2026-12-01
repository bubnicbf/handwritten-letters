import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { letterStructure } from "../../src/letter/structure.js";
import { parseLetterText } from "../../src/letter/text.js";

const kinds = (text: string) => letterStructure(parseLetterText(text)).paragraphs.map((p) => [p.kind, p.keepWithNext]);

describe("letter structure", () => {
  it("splits paragraphs on blank lines and counts the blank lines", () => {
    const s = letterStructure(parseLetterText("\na\nb\n\n\nc\n\n"));
    assert.deepEqual(s.paragraphs.map((p) => [p.blankBefore, p.lines.map((l) => l.sourceLine)]), [[1, [2, 3]], [2, [6]]]);
    assert.equal(s.trailingBlank, 1);
  });
  it("recognises a sign-off followed by a signature, across a blank line", () => {
    assert.deepEqual(kinds("Merry Christmas, William!\n\nYour friend,\n\nSanta Claus\n\nP.S. Please leave a snack."), [
      ["body", false],
      ["signoff", true],
      ["signature", false],
      ["postscript", false],
    ]);
  });
  it("accepts common closings and a two-line signature", () => {
    for (const close of ["Love,", "With love,", "Sincerely,", "Yours truly,", "Best wishes,", "Kind regards,", "Thank you,"]) {
      assert.deepEqual(kinds(`Text.\n\n${close}\nGrandma Zoë\nNorth Pole`)[1], ["closing", false], close);
    }
  });
  it("is conservative about what counts as a closing", () => {
    assert.deepEqual(kinds("Your friend, as always, is here."), [["body", false]]);
    assert.deepEqual(kinds("Love\n\nSanta"), [["body", false], ["body", false]]); // no comma
    assert.deepEqual(kinds("Love,\n\nI will see you soon."), [["signoff", false], ["body", false]]); // sentence, not a signature
    assert.deepEqual(kinds("Thanks,\n\nP.S. Bring cocoa"), [["signoff", false], ["postscript", false]]);
  });
  it("recognises postscripts", () => {
    for (const ps of ["P.S. hi", "PS: hi", "P.P.S. hi", "p.s. hi"]) assert.deepEqual(kinds(ps), [["postscript", false]], ps);
    assert.deepEqual(kinds("Please write"), [["body", false]]);
  });
});
