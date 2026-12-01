# Plain-text letter layout

Lays out a UTF-8 plain-text letter in the installed **Olicana Rough** face and
writes an SVG with one `<text>` element per word. Measurement and rendering
both happen in local Chromium with the same stylesheet, so line breaks are
decided by the glyphs that are actually drawn.

Out of scope for this milestone: pagination, editing UI, handwriting
variation and PDF export.

## Command

```sh
npm run letter -- specimen.txt                     # -> output/letters/specimen.svg
npm run letter -- specimen.txt --guides            # draw the margins as dashed lines
npm run letter -- specimen.txt --width 4in --margin 0.75in --out output/letters/narrow.svg
npm run letter -- --help
```

Open the SVG in Chrome or another Chromium browser on the Mac where Olicana
Rough is installed (for example `open -a "Google Chrome" output/letters/specimen.svg`).
The SVG refers to the installed font by name through CSS `local()`; it contains
no font data, so it only looks right on a machine with the font installed.

After writing the file the command opens it in Chromium again and checks that
every word was drawn with Olicana Rough and that no ink crosses the left or
right margin (skip with `--no-verify`). It exits with code 2 and a clear
message if the face is missing, a character falls back to another font, a
word is too long for the line, or the input is not valid text.

### Defaults and overrides

Lengths are SVG px (96 per inch). Options also accept `in`, `pt`, `mm` and `cm`.

| Setting | Default | Option |
| --- | --- | --- |
| Content width | 624px (6.5in) | `--width` |
| Margins | 96px (1in) each | `--margin` (all), `--margin-left`, `--margin-right`, `--margin-top`, `--margin-bottom` |
| Font size | 24px (18pt) | `--font-size` |
| Line height (baseline to baseline) | 36px | `--line-height` |
| Paragraph spacing (added per blank line) | 18px | `--paragraph-spacing` |
| Tab size for leading tabs | 4 spaces | `--tab-size` |
| OpenType features | `"kern" 1, "liga" 1, "calt" 1`, everything else off | (code: `LetterSettings.features`) |

With the defaults the SVG is 816px (8.5in) wide, the width of a US Letter page.
Its height grows with the text.

## Input rules

- Input is read as strict UTF-8; invalid bytes are an error. A leading
  byte-order mark is dropped. Text, capitalisation, accents and punctuation
  are kept exactly as supplied.
- CRLF, CR, NEL, U+2028 and U+2029 become LF. **Every newline is a hard line
  break.** A final newline ends the last line; it does not add a blank line.
- A line that is empty or holds only spaces/tabs is a **blank line**. Each
  blank line adds the paragraph spacing, so consecutive blank lines add more
  space. Blank lines at the start or end add space at the top or bottom.
- Within a line, **spaces and tabs separate words**. A run of them is one word
  gap (the font's own space, measured in context), so repeated spaces are not
  widened. Trailing spaces/tabs are dropped.
- **Leading** spaces/tabs indent the first visual line of that input line by
  `(spaces + tabSize × tabs) ×` the font's space advance. Wrapped continuation
  lines start at the left margin.
- Every other character belongs to a word, including no-break spaces. So
  quotes, apostrophes, hyphens, dashes, ellipses and other punctuation stay
  attached (`“Coffee?”`, `I’ll`, `well-meaning`, `rude…but`, `workshop—or`).
- Control characters other than tab and newline cannot be stored in SVG and
  are rejected with their line and column.

## SVG structure

```xml
<text class="word" x="96" y="120">Merry<tspan class="ctx" aria-hidden="true"> C</tspan></text>
```

Each word, with its punctuation, is one `<text class="word">` element. Text is
escaped (`& < > " '`), so the input is never read as markup. Lines are grouped
in `<g class="line" data-line data-source-line>`.

### Why words carry a hidden context

The OpenType specimen showed that some of Olicana Rough's contextual
alternates depend on what follows a letter. Checking in Chromium showed that
a word drawn on its own loses the form it has in running text. For example,
the **y** of “Merry” changes when followed by a space and another letter. A
preceding space had no effect.

Each word is therefore shaped with a hidden context: the following space and
the next word's first character, in a transparent `tspan` inside the same
`<text>` element (Chromium shapes across the `tspan` boundary). The same run is
used for measurement and drawing:

- the word's **advance** ends where the context space starts,
- the **gap** is the advance of that context space,
- the next word is placed at `x + advance + gap`, so the gap is counted once.

The last word on a visual line has no following context, matching a line end
in running text. Measured in Chromium on the Mac at 48px, laying out “Merry
Christmas, William!” word by word drew 0 pixels differently from the same
line set as one text element. Without the context, 262 pixels differed, which
is the y of “Merry”. Ligatures sit inside a word (`ff`, `tt`), so they are
unaffected.

## Measurement and wrapping

Every run that might be drawn is measured once in Chromium with the letter
stylesheet. That means each word followed by the next word, and each word as
the last word on a line.

- **Advance and gap** come from the SVG text layout (`getStartPositionOfChar`).
- **Ink** is measured from pixels at 2× resolution, so it includes
  flourishes that reach past the advance or to the left of the origin (for
  example the j of “joy” or the d of “friend”). Chromium's nominal text boxes
  are not used for margin checks.
- The installed face must have drawn every word, checked with DevTools
  `CSS.getPlatformFontsForNode`. A character Olicana Rough lacks (for example
  ☃) is reported as a missing glyph with the words that contain it.

Wrapping is greedy within each input line:

- A word fits if, at its position, both its advance and its visible ink end
  inside the right margin. This must hold both as a mid-line word and as a
  line-final word, because the two forms can differ in width.
- If it does not fit, the line ends and the word is retried at the start of
  the next line.
- The first word on a line is moved right by its left overhang, so its ink
  starts at the margin instead of crossing it.
- A word that does not fit even on an empty line raises an error that names
  the word, its line, the width it needs and the content width. Words are
  never split.
- Neighbouring words whose ink boxes overlap are listed in `layout.crowding`
  and counted by the command. They are not moved, because script flourishes
  often reach under the next word without touching it.

Vertically, the first baseline sits one font size below the top margin, or
lower if a tall letter on the first line would cross it. Each further line
adds the line height, and each blank line adds the paragraph spacing. The SVG
height ends below the last line's descenders plus the bottom margin.

Identical input and settings always produce the identical SVG.

## Tests

```sh
npm test          # everything (the Olicana Rough suites need the installed font)
npm run test:unit # pure layout, text and SVG tests with a deterministic fake measurer
npm run typecheck
```

- `tests/unit/letter-text.test.ts`: newlines (CRLF, CR, Unicode), empty
  input, blank lines, whitespace rules, literal punctuation, control
  characters and invalid UTF-8.
- `tests/unit/letter-layout.test.ts`: wrapping just inside and outside the
  width, left and right overhangs, the context and gap rules, blank lines and
  paragraph spacing, explicit breaks surviving wraps, the overlong-word error
  and determinism.
- `tests/unit/letter-svg.test.ts`: one element per word, punctuation kept
  attached, XML escaping, full source text in order, and the shared
  stylesheet.
- `tests/browser/letter-chromium.test.ts` (no font needed): the SVG parses in
  Chromium with literal text, and a missing face fails with no file written.
- `tests/browser/letter-olicana.test.ts` (needs Olicana Rough):
  - Chromium drew every fixture word with Olicana Rough and the ink stays
    inside the margins.
  - The “coffee” ligature and the “Merry” contextual alternate survive the
    real path, compared pixel-for-pixel with running text.
  - The regression check fails when the context is dropped.
  - A real left overhang (“joy”) and right overhang (“friend”) are measured
    and handled.
  - The missing-glyph and overlong-word errors fire.
  - Output is deterministic.

The fixture is `tests/fixtures/letter-sample.txt`; `specimen.txt` is the
full-length manual check.
