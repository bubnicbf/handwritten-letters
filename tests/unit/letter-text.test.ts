import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LetterTextError, decodeUtf8, normalizeNewlines, parseLetterText } from "../../src/letter/text.js";

const words = (text: string) => parseLetterText(text).map((l) => (l.kind === "text" ? l.words : null));

describe("newline normalisation", () => {
  it("turns CRLF, CR, NEL and Unicode line/paragraph separators into LF", () => {
    assert.equal(normalizeNewlines("a\r\nb\rc\u0085d\u2028e\u2029f"), "a\nb\nc\nd\ne\nf");
  });
  it("drops a leading byte-order mark only", () => {
    assert.equal(normalizeNewlines("\uFEFFDear\uFEFF"), "Dear\uFEFF");
  });
  it("parses CRLF input exactly like LF input", () => {
    assert.deepEqual(parseLetterText("Dear William,\r\n\r\nThank you\r\n"), parseLetterText("Dear William,\n\nThank you\n"));
  });
});

describe("lines", () => {
  it("returns no lines for empty input", () => {
    assert.deepEqual(parseLetterText(""), []);
    assert.deepEqual(parseLetterText("\uFEFF"), []);
  });
  it("treats every newline as a hard break and a final newline as the end of the last line", () => {
    assert.deepEqual(words("one\ntwo"), [["one"], ["two"]]);
    assert.deepEqual(words("one\n"), [["one"]]);
    assert.deepEqual(words("\n"), [null]);
  });
  it("keeps every blank line, including consecutive and leading/trailing ones", () => {
    assert.deepEqual(words("\na\n\n\nb\n\n"), [null, ["a"], null, null, ["b"], null]);
    assert.deepEqual(parseLetterText("a\n\n\nb").map((l) => l.sourceLine), [1, 2, 3, 4]);
  });
  it("treats a line of only spaces and tabs as blank", () => {
    assert.deepEqual(parseLetterText(" \t \nx")[0], { kind: "blank", sourceLine: 1 });
  });
});

describe("whitespace inside a line", () => {
  it("splits words on spaces and tabs, collapsing runs into one gap", () => {
    assert.deepEqual(words("a  b\t\tc \t d"), [["a", "b", "c", "d"]]);
  });
  it("drops trailing spaces and tabs", () => {
    assert.deepEqual(words("end.   \t"), [["end."]]);
  });
  it("records leading spaces and tabs as an indent", () => {
    const [line] = parseLetterText("  \t\tYour friend,");
    assert.ok(line?.kind === "text");
    assert.deepEqual(line.indent, { spaces: 2, tabs: 2 });
    assert.deepEqual(line.words, ["Your", "friend,"]);
  });
  it("keeps no-break spaces and other characters inside words", () => {
    assert.deepEqual(words("Mr.\u00A0Claus\u2009x"), [["Mr.\u00A0Claus\u2009x"]]);
  });
});

describe("literal text", () => {
  it("keeps punctuation, quotes, apostrophes, hyphens, dashes and accents attached and unchanged", () => {
    const src = "“Coffee?” I’ll see—maybe. Well-meaning rude…but Zoë & <Renée>!";
    assert.deepEqual(words(src), [["“Coffee?”", "I’ll", "see—maybe.", "Well-meaning", "rude…but", "Zoë", "&", "<Renée>!"]]);
    assert.equal(words(src)[0]!.join(" "), src);
  });
  it("keeps capitalisation and combining marks as supplied", () => {
    assert.deepEqual(words("RenE\u0301e reNée"), [["RenE\u0301e", "reNée"]]);
  });
  it("rejects control characters that SVG cannot carry, with their position", () => {
    assert.throws(() => parseLetterText("ok\nbe\u0007ll"), (e: unknown) => e instanceof LetterTextError && /U\+0007 on line 2, column 3/.test(e.message));
  });
  it("rejects input that is not valid UTF-8", () => {
    assert.throws(() => decodeUtf8(new Uint8Array([0x44, 0xff, 0x65]), "bad.txt"), /bad\.txt is not valid UTF-8/);
    assert.equal(decodeUtf8(new TextEncoder().encode("Zoë ’")), "Zoë ’");
  });
});
