# Plain-text letter layout and pagination

Lays out a UTF-8 plain-text letter in the installed **Olicana Rough** face and
writes print-sized SVG pages, one `<text>` element per word. Measurement and
rendering both happen in local Chromium with the same stylesheet, so line and
page breaks are decided by the glyphs that are actually drawn.

Words can vary slightly in position, size, spacing and angle with the seeded
**Natural** preset (see [Handwriting variation](#handwriting-variation-natural-preset)).
Out of scope here: editing UI and PDF export.

## Command

```sh
npm run letter -- specimen.txt                  # -> output/letters/specimen-p01.svg, -p02.svg, …
npm run letter -- specimen.txt --guides         # draw the content area as a dashed box
npm run letter -- specimen.txt --margin 1in --out output/letters/wide-margins.svg
npm run letter -- specimen.txt --seed 7          # Natural variation, another seed
npm run letter -- specimen.txt --preset none     # unvaried: the exact pre-variation layout
npm run letter -- --help
```

**Output names.** A one-page letter is written to `<out>.svg` (default
`output/letters/<input name>.svg`, as before). A longer letter is written to
`<out>-p01.svg`, `<out>-p02.svg`, … in page order, with two digits, or more past
99 pages. Numbered pages left over from an earlier, longer run with the same
name are deleted, and the command lists them.

Open a page in Chrome or another Chromium browser on the Mac where Olicana
Rough is installed, for example `open -a "Google Chrome" output/letters/specimen-p01.svg`.
Each page is 612pt × 792pt (8.5in × 11in) with `viewBox="0 0 612 792"`.
To print, use the browser's print dialog on US Letter with Margins: None and
Scale 100%. The page then fills the sheet exactly.

The SVGs refer to the installed font by name through CSS `local()`. They contain
no font data, so they only look right where the font is installed.

After writing, the command reopens every page in Chromium and checks:

- the page renders at 816×1056 CSS px (8.5in × 11in),
- every word was drawn with Olicana Rough,
- all ink stays inside the content area.

Skip this with `--no-verify`. The command exits with code 2 and writes
nothing in these cases:

- the face is missing,
- a character would fall back to another font,
- a single grapheme is wider than the line,
- a line is taller than the page's content area,
- the input is not valid text.

### Defaults and overrides

All layout values are in **points**. Options accept `pt` (the default for a
bare number), `in`, `px` (96 per inch), `mm` and `cm`.

| Setting | Default | Option |
| --- | --- | --- |
| Page | US Letter portrait, 612 × 792pt | `--page-width`, `--page-height` |
| Margins | 0.85in = 61.2pt each | `--margin` (all), `--margin-left`, `--margin-right`, `--margin-top`, `--margin-bottom` |
| Content area | 489.6 × 669.6pt | `--width` sets the content width and keeps the left margin; the right margin becomes the rest |
| Font size | 17pt | `--font-size` |
| Baseline spacing within a paragraph | 25pt | `--line-height` |
| Paragraph spacing (added per blank line) | 12.5pt | `--paragraph-spacing` |
| Tab size for leading tabs | 4 spaces | `--tab-size` |
| OpenType features | `"kern" 1, "liga" 1, "calt" 1`, everything else off | (code: `LetterSettings.features`) |

**Units in the SVG.** Each page's root is `width="612pt" height="792pt"
viewBox="0 0 612 792"`, so one user unit is one point. Inside SVG, CSS px are
user units, so the stylesheet's `font-size: 17px` is 17 user units, which is
17pt on paper.

The measuring sheet uses the same mapping, a point-based viewBox. A Chromium
test checks four things:

- a text element's screen scale is 96/72,
- its computed font size is 17 user units,
- each word's advance on a real page matches the measured advance within
  0.05pt (Chromium positions text in 1/64 CSS px steps),
- each page prints to exactly one 612 × 792pt sheet.

## Input rules

- Input is read as strict UTF-8; invalid bytes are an error. A leading
  byte-order mark is dropped. Text, capitalisation, accents and punctuation
  are kept exactly as supplied.
- CRLF, CR, NEL, U+2028 and U+2029 become LF. **Every newline is a hard line
  break.** A final newline ends the last line; it does not add a blank line.
- A line that is empty or holds only spaces/tabs is a **blank line**. Blank
  lines separate paragraphs; each one adds the paragraph spacing.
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
- **Columns** in messages are 1-based and counted in Unicode code points; a
  tab counts as one.

## SVG structure

```xml
<svg … width="612pt" height="792pt" viewBox="0 0 612 792" data-page="1" data-pages="2">
  <g class="line" data-paragraph="3" data-source-line="7" data-continuation="true">
    <text class="word" x="61.2" y="301.2" data-column="1">Merry <tspan class="ctx" aria-hidden="true">C</tspan></text>
```

- Each word, with its punctuation, is one `<text class="word">` element.
- Text is escaped (`& < > " '`), so the input is never read as markup.
- Each line records its paragraph and source line, and whether it continues a
  wrapped line.
- Each run records its source column.
- Fragments of a split token carry `data-fragment="2/3"`. They join without a
  space when the text is rebuilt.

### Why words carry a hidden context

Some of Olicana Rough's contextual alternates depend on what follows a letter;
the y of “Merry” changes when a space and another letter follow it. A word
drawn alone would lose that form. A preceding space had no effect.

So each word is shaped with a context: the following space and the next
word's first character, inside the same `<text>` element. The space stays in
the word's own text, which draws nothing, and only the next character sits in
a transparent `tspan`. The boundary has to come after the space. In a
point-scaled SVG, Chromium breaks shaping at a `tspan` boundary placed just
before the space. That changed the y of “Merry” and shifted the next word by
about 2pt. With the boundary after the space, words match running text
exactly. The same run is used for measurement and drawing:

- the word's **advance** ends where the context space starts,
- the **gap** is the advance of that context space,
- the next word is placed at `x + advance + gap`, so the gap is counted once.

The last word on a line has no context, as at the end of running text.
Measured in Chromium on a 612pt page at 34pt, laying out “Merry Christmas,
William!”, “Your friend, Santa Claus” and two other lines word by word drew 0
pixels differently from the same lines set as single text elements. With the
`tspan` boundary before the space, up to 2,793 pixels differed.

## Measurement and wrapping

Every run that might be drawn is measured once in Chromium with the letter
stylesheet: each word followed by the next word, and each word as the last on
a line.

- **Advance and gap** come from the SVG text layout (`getStartPositionOfChar`).
- **Ink** is measured from pixels at about 0.4pt resolution. That includes
  flourishes reaching past the advance or left of the origin, such as the j
  of “joy” or the d of “friend”. Chromium's nominal text boxes are not used.
- **Ink safety:** an allowance of 0.5pt (`inkSafety`) is added around measured
  ink for every margin check, because antialiasing shifts slightly with
  position. Rendered ink therefore stays inside the margins.

Wrapping is greedy within each input line:

- A word fits if both its advance and its ink end inside the right margin.
  This must hold both mid-line and as the last word on a line, because the two
  forms can differ in width.
- If it does not fit, the line ends and the word is retried on the next line.
- The first word on a line is moved right by its left overhang, so its ink
  starts at the margin.
- Neighbouring words whose ink boxes overlap are listed in `crowding` and
  counted by the command, not moved. Script flourishes often reach under the
  next word without touching it.

### Long tokens (URLs and other unbroken text)

A token that does not fit even on an empty line is split into fragments, each
on its own line:

1. **Break opportunities first.** A fragment may end just after one of
   `/ - ‐ ‑ – — ? & = _ . , ; : # ~ + | \ @`. It never ends between two of
   these characters, so `https://` stays whole. The longest fitting fragment is
   used.
2. **Otherwise at grapheme boundaries** (Unicode extended grapheme clusters,
   via `Intl.Segmenter`). The longest fitting run of whole graphemes is used,
   so combining marks and emoji sequences stay intact.

No hyphen or other character is inserted, and nothing is dropped or reordered.
Each fragment is measured exactly as drawn: fragments that end a line are
shaped with no context, and the last fragment is shaped like an ordinary word.
A single grapheme that cannot fit on an empty line raises
`GraphemeTooWideError`. The error names the grapheme, its code points, source
line and column, its width and the content width.

## Pagination

A paragraph is a run of non-blank input lines; lines inside it are hard breaks.

- **Spacing.**
  - Lines of a paragraph are 25pt apart.
  - Between paragraphs the gap is 25pt plus the paragraph spacing for each
    blank line.
  - A page break replaces that gap: blank-line spacing before the first line
    of a page is dropped, as is spacing after its last line.
  - Blank lines at the very start of the letter are kept as space at the top
    of page 1, unless they would push the first line off the page.
  - Trailing blank lines add nothing, so a page break never creates a blank
    page or an extra gap.
- **First baseline.** The first line of every page sits at the top margin plus
  the larger of a typical ascent (the ink of “Hlbdk”) and that line's own ink.
  Its ink therefore clears the top margin.
- **Bottom.** A line is placed only if its ink bottom (plus the ink safety)
  stays above the bottom margin.
- **Orphans.** A paragraph never leaves only its first line at the bottom of a
  page that already holds other text; the paragraph moves on.
- **Widows.** If only a paragraph's last line would spill over, one more line
  moves with it, as long as at least two stay behind. For a three-line
  paragraph starting on a page with other text, that is impossible, so the
  whole paragraph moves.
- **When the rules yield.** The lines are split where they fit, and the
  command reports `yielded …` rules, in these cases:
  - a paragraph begins at the top of a page and cannot avoid the split,
  - the page holds fewer than four lines.

  Every page receives at least one line, so pagination always advances. A line
  taller than the whole content area raises `PageTooShortError`.
- **Closings** are kept together when they fit on a fresh page: a sign-off with
  its signature, across blank lines (specimen.txt's “Your friend,” then a blank
  line, then “Santa Claus”), or a one-paragraph closing. If the whole closing
  does not fit even on an empty page, it flows normally.
- **Postscripts** (`P.S.`, `PS:`, `P.P.S.`) are separate blocks and never part
  of the closing.

The command prints each rule it applied, such as
`page 1: widow rule applied to paragraph 9`.

### How closings are recognised (conservative)

- **Sign-off:** a paragraph of exactly one line that is a common complimentary
  close ending in a comma. For example: “Your friend,”, “Yours truly,”,
  “Sincerely,”, “Love,”, “With love,”, “Best wishes,”, “Kind regards,”,
  “Thank you,”, “Cheers,”, “Warmly,”.
- **Signature:** the paragraph right after a sign-off, if it has 1–3 lines of
  at most 6 words each, none ending in `. ? ! :` and not a postscript.
- **One-paragraph closing:** a sign-off line followed, in the same paragraph,
  by 1–3 such signature lines (“Love,” then “Grandma Zoë”).
- Anything else is an ordinary paragraph. For example, “Your friend, as
  always, is here.” is a body paragraph.

## Handwriting variation (Natural preset)

The command uses the **Natural** preset with seed `1` unless told otherwise.
`--preset none` gives the unvaried layout: the same positions, sizes and breaks
as before variation existed (the SVG root only gains `data-variation="none"`). In code, `LetterSettingsInput.variation` takes
`{ preset: "natural" | "none", seed, …overrides }`. The library default is
`none`.

| Layer | Natural limit | How it is applied |
| --- | --- | --- |
| Line start | 0–3pt to the right | Per line. Reduced when the first word's ink would cross the left margin. |
| Baseline drift | up to ±2pt | A smooth curve along each line, the sum of two sines. Words sit on the curve at their own x. |
| Word size | ±4% of the font size | Whole words. Each word's size follows the previous one (correlation 0.6), so neighbours are similar. Words are measured at the size they are drawn. |
| Word spacing | ±12% of the measured space | Per gap. Explicit space characters and the hidden shaping context are unchanged; only the x offset varies. |
| Minimum ink gap | 1.5pt | Space is added when variation would bring two words' visible ink, flourishes included, closer than 1.5pt or than the font's own gap, whichever is smaller. |
| Line spacing | ±1.5pt on the 25pt interval | Per line. The interval then grows until the ink of adjacent lines is at least 1pt apart, column by column. Pagination counts the grown interval. |
| Word angle | up to 0.75° | The local slope of the drift curve plus up to ±0.25° of jitter, capped at 0.75°. Each word rotates about its own baseline origin. |

**Determinism.** Every random value is a hash of the seed and a stable key:
the word's source line and column, or the line's source line and wrap index.
The same input, settings, preset and seed give identical pages. A word moved
to another line or page by wrapping or pagination keeps its size, spacing
factor and jitter. A line moved to another page keeps its start offset,
interval change and drift.

**Order of operations.**

1. Choose each word's size and spacing factor, then measure it at that size.
2. Wrap. Each candidate word is placed with its drift, angle and spacing, and
   its rotated ink silhouette is checked against the right margin.
3. If the transformed word does not fit, it is retried with the variation
   reduced (no tilt, no extra spacing). If it still does not fit, it wraps.
   Long tokens are split as before, and fallback-glyph and too-wide errors
   are unchanged.
4. Paginate with the final geometry: each line's interval includes its
   variation and any clearance it needed. Orphan, widow and keep-closing rules
   are unchanged.

The ink silhouette is the measured glyph pixels' extreme per 1pt row and
column, rotated with the word. After writing, the usual Chromium check
measures the rendered, transformed pages against all four margins.

In the SVG, a varied word has `y` = baseline + drift, a `font-size` style
when its size differs from 17pt, and `transform="rotate(a x y)"` about its
own origin. The root records `data-variation` and `data-seed`.

### Tuning notes

These were reviewed at 100% in Chromium with the real font, unvaried and with
seeds 1, 2, 3 (`specimen.txt`, 2 pages) and seeds 1 and 7
(`tests/fixtures/letter-long.txt`, 4 pages):

- **Minimum ink gap.** The first version required a flat 1.5pt between every
  pair of words. Olicana Rough often sets flourishes closer than that at its
  own spacing, for example "Thank you", "properly" and "Théo,". The flat rule
  widened those pairs by 3–5pt and the gaps looked uneven. Now the required
  gap is 1.5pt or the pair's gap at the font's own spacing (with the same
  drift and angle), whichever is smaller. Variation therefore never makes a
  pair tighter than the font does, and no pair is pushed apart beyond it.
  After the change, the added space across all reviewed pages was 0.02–0.6pt
  per pair.
- Line intervals in the reviewed pages range about 23.6–38.8pt. The large
  ones are lines whose descenders meet tall ascenders below.
- Page counts matched the unvaried layout for both texts. Every page's ink
  stayed inside the 0.85in margins. Keep-closing still applied on the long
  letter.
- The other starting values were kept.

**Paper check: pending.** Pages have not yet been printed and compared on
paper at 100% scale.

## Font fallback diagnostics

The installed face must draw every character; Chromium is never allowed to
substitute another font silently.

1. Each measured run is checked with DevTools `CSS.getPlatformFontsForNode`.
2. For a run where another font appears, each grapheme cluster is checked on
   its own but in context. The rest of the word sits around it in hidden
   `tspan`s, and only the grapheme's own `tspan` is queried. So a combining
   sequence that the face composes, such as `e` + U+0301 for é, is not
   flagged.
3. Every flagged grapheme is reported at each place it occurs, and nothing is
   written:

```
ERROR: Olicana Rough has no glyph for 2 characters in the letter; Chromium would draw them with another font. No SVG was written.
  line 3, column 13: “☃” U+2603 → drawn with Apple Symbols
  line 3, column 24: “☃” U+2603 → drawn with Apple Symbols
Replace or remove these characters, or use a face that has them.
```

Each diagnostic line gives the source line and the column (code points,
1-based), the grapheme, its code points, and the font(s) Chromium would have
used. A missing Olicana Rough installation is reported separately, before
any measuring, by `FontUnavailableError`.

## Tests

```sh
npm test          # everything (the Olicana Rough suites need the installed font)
npm run test:unit # pure layout, pagination, text and SVG tests with a deterministic fake measurer
npm run typecheck
```

**Unit tests**

- `tests/unit/letter-text.test.ts`:
  - newline normalisation and empty input,
  - blank lines and the whitespace rules,
  - literal punctuation and accents,
  - control characters and invalid UTF-8.
- `tests/unit/letter-layout.test.ts`:
  - wrapping just inside and outside the width,
  - left and right overhangs and the ink safety allowance,
  - the shaping-context and gap rules,
  - source lines, columns and paragraphs, and the full text in order.
- `tests/unit/letter-split.test.ts`:
  - URL breaks at opportunities,
  - grapheme fallback for combining marks and emoji,
  - fragment shaping and columns,
  - the grapheme-too-wide error.
- `tests/unit/letter-paginate.test.ts`:
  - first-baseline and bottom-ink checks, and an exact fit,
  - a line that fits only on the next page, and several pages,
  - blank lines at page breaks and at the start and end,
  - orphan and widow moves, and unavoidable splits on tight pages,
  - closings and postscripts.
- `tests/unit/letter-variation.test.ts`:
  - presets, seed reproduction, different seeds, and the unvaried mode matching
    the original layout,
  - each layer's limits over many seeds, size smoothness and drift smoothness,
  - left-margin clamping, the right margin under tilt, the minimum ink gap and
    line clearance, each tested separately,
  - a word and a line keeping their variation when moved,
  - a wrap changed by variation, text order, the bottom margin and closings
    kept together.
- `tests/unit/letter-structure.test.ts`: closing and postscript recognition.
- `tests/unit/letter-svg.test.ts`:
  - print defaults and page naming,
  - page size and viewBox,
  - one element per word, escaping and data attributes.

**Chromium tests**

- `tests/browser/letter-chromium.test.ts` (no Olicana Rough needed):
  - pages parse with literal text,
  - each page renders at 8.5 × 11in and prints to one Letter page,
  - measured and rendered advances agree,
  - a fallback glyph is flagged at its source location (using an installed
    stand-in face),
  - the missing-font error writes no file.
- `tests/browser/letter-olicana.test.ts` (needs Olicana Rough):
  - the long fixture spans several pages with all ink inside the margins and
    no text lost,
  - 17pt measurement and rendering agree,
  - the ligature and contextual-alternate checks pass,
  - real overhangs are measured and handled,
  - URL and combining-sequence wrapping works, and the grapheme-width error
    fires,
  - accented names pass, and ☃ is flagged at line 3, columns 13 and 24,
  - output is deterministic.
- `tests/browser/letter-variation-olicana.test.ts` (needs Olicana Rough), the
  Natural preset measured from rendered pixels:
  - the note and the multi-page letter with seeds 1–3, with all transformed
    ink inside the margins, every word in Olicana Rough, and the full text in
    order,
  - a seed reproduces exactly and seeds differ; the unvaried mode adds no
    transforms,
  - a right flourish near the margin stays inside it,
  - a tight pair ("Thank you") is never closer than the minimum or the font's
    own gap,
  - tall ascenders below deep descenders on adjacent lines stay apart,
  - ligatures and contextual forms survive in rotated, resized runs.

Fixtures: `tests/fixtures/letter-sample.txt` (short) and
`tests/fixtures/letter-long.txt` (several pages, with an address block, a long
URL, four consecutive blank lines, a sign-off with signature, and a P.S.).
`specimen.txt` is the full-length manual check.
