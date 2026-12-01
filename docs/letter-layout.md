# Plain-text letter layout and pagination

Lays out a UTF-8 plain-text letter in the installed **Olicana Rough** face and
writes print-sized SVG pages, one `<text>` element per word. Measurement and
rendering both happen in local Chromium with the same stylesheet, so line and
page breaks are decided by the glyphs that are actually drawn.

Words can vary slightly in position, size, spacing and angle with the seeded
**Natural** preset, or laid out with zero variation (see [Handwriting variation](#handwriting-variation)).
The same pages can be exported as one print-ready PDF of 300 dpi page images
(see [Print-ready PDF](#print-ready-pdf)). Out of scope here: an editing UI.

## Command

```sh
# -> output/letters/specimen-p01.svg, -p02.svg, …
npm run letter -- specimen.txt
# draw the content area as a dashed box
npm run letter -- specimen.txt --guides
npm run letter -- specimen.txt --margin 1in --out output/letters/wide-margins.svg
# Natural variation, another seed
npm run letter -- specimen.txt --seed 7
# zero variation (also --zero-variation)
npm run letter -- specimen.txt --preset zero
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
- the final ink check finds ink crossing a margin or colliding (a layout bug),
- the preset or seed is invalid,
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

## Handwriting variation

There are two modes, chosen with the same command:

| Mode | Option | What it does |
| --- | --- | --- |
| **Natural** (command default) | `--preset natural` | Seeded variation of line starts, baselines, word sizes, spacing, line spacing and word angles. |
| **Zero variation** | `--preset zero` or `--zero-variation` (`--preset none` also works) | Every randomized layer is off. Shaping, wrapping, pagination and the ink checks are unchanged. The seed is ignored. |

In code, `LetterSettingsInput.variation` takes
`{ preset: "natural" | "zero", seed, …overrides }`. The library default is
zero variation.

### Seeds

- **Format.** Any text or number, 1–64 characters after trimming surrounding
  spaces, with no control characters. Seeds are compared as text, so `7` and
  `07` are different seeds. A number passed in code is used as its decimal
  string, so `7` and `"7"` are the same seed.
- **Omitted.** Natural uses seed `1`. The command says so ("seed "1"
  (default)").
- **Capturing and reusing a seed.** The command prints the effective seed and
  the options that reproduce it, for example
  `Reproduce with: --preset natural --seed 7`. Each page's SVG root also
  records it: `data-variation="natural" data-seed="7"`. Zero-variation pages
  record `data-variation="zero"` and no seed.
- **Guarantee.** The same text, settings, preset and seed give the same word
  positions, sizes, transforms, line breaks and page breaks, so byte-identical
  SVGs. This holds with the same installed Olicana Rough, the same Chromium
  (Playwright) build and the same package versions. A different font build or
  browser can measure glyphs differently and move breaks.

Every random value is a hash of the seed, the layer and a stable key, never a
running random stream, so no value depends on the order layout asks for it.
Each word is keyed by its source line and column. Each line is keyed by its
source line and wrap index.
- A word gets its size, its spacing factor for the following gap and its tilt
  jitter before wrapping starts. It keeps them when it is retried on a new
  line, when its line reflows, or when it moves to another page.
- A line keeps its start offset, interval change and baseline curve when it
  moves to another page.

### Natural layers

| Layer | Natural limit | How it is applied |
| --- | --- | --- |
| Line start | up to ±3pt | Per line. An offset that would push the first word's ink across the left margin is reduced. |
| Baseline drift | up to ±2pt | A smooth curve along each line, the sum of two sines. Words sit on the curve at their own x. |
| Word size | ±4% of the font size | Whole words. Each word's size follows the previous one (correlation 0.6), so neighbours are similar. Words are measured and shaped at the size they are drawn. |
| Word spacing | ±12% of the measured space | Per gap. Explicit space characters and the hidden shaping context are unchanged; only the x offset varies. |
| Minimum ink gap | 1.5pt | See [Ink checks](#ink-checks-and-corrections). |
| Line spacing | ±1.5pt on the 25pt interval | Per line. |
| Line clearance | 1pt | See [Ink checks](#ink-checks-and-corrections). |
| Word angle | up to 0.75° | The local slope of the drift curve plus up to ±0.25° of jitter, capped at 0.75°. Each word rotates about its own baseline origin. |

### Zero variation

Zero variation sets start offset, drift, size, spacing, line-spacing and
tilt changes to 0, whatever overrides are passed. The seed is cleared, so no
seed can change the result. The ink checks stay on:

- **Minimum ink gap.** Still 1.5pt, but capped at each pair's own gap as the
  font sets it. With no variation every pair already sits at that gap, so no
  word moves.
- **Line clearance.** 0pt: adjacent lines get extra space only where their
  ink would actually overlap.

With these settings, zero variation reproduces the established unvaried
layout exactly. This was checked with the real font on `specimen.txt` and both
fixtures: identical geometry with the checks on and off. In those texts the
closest lines come about 0.4pt apart but never overlap. A 1pt clearance like
Natural's would have opened three intervals by 0.4–0.6pt, which is why zero
uses 0pt.

To compare the two modes on the same letter:

```sh
npm run letter -- specimen.txt --preset zero --out output/review/specimen-zero.svg
npm run letter -- specimen.txt --seed 1 --out output/review/specimen-s1.svg
npm run letter -- specimen.txt --seed 2 --out output/review/specimen-s2.svg
open -a "Google Chrome" output/review/specimen-zero-p01.svg output/review/specimen-s1-p01.svg output/review/specimen-s2-p01.svg
```

### Ink checks and corrections

Each word is shaped once as a single SVG run: the word, its attached
punctuation and its hidden context, at its chosen size. That one run is
measured, so joins, ligatures and contextual forms are measured as drawn.
Placement uses the measured advance. Clearance uses the visible ink: the
glyph pixels' extremes per 1pt row and column, flourishes, ascenders and
descenders included. That silhouette is placed exactly as the SVG draws the
word: origin at (x, baseline + drift), rotated by `rotate(angle x y)` about
that origin.

| Risk | Correction, in order | Rechecked |
| --- | --- | --- |
| Left margin | Reduce the line's start offset until the transformed ink is inside. | Ink against the left margin, after each step. |
| Right margin (advance or transformed ink) | Drop the word's tilt and any widened spacing. If it still does not fit, move the word to the next line. If it does not fit on an empty line, split the long token as before. | The reduced placement, against the margin, before it is accepted. |
| Neighbouring words | Add space so the transformed ink is at least 1.5pt from the previous word, or the pair's own gap as the font sets it (upright, flat baseline, measured spacing), whichever is smaller. | The gap after each push. If the push makes the word cross the right margin, the margin corrections above follow. |
| Adjacent lines | Open the baseline interval until the lines' ink is the line clearance apart, column by column. | The page fit with the opened interval: a line that no longer fits moves to the next page under the usual orphan, widow and keep-closing rules. |
| Top and bottom margins | The first baseline on a page clears the line's own ink. A line whose ink would cross the bottom margin moves to the next page. | Pagination. |

Every correction is deterministic. Each one only moves ink away from what it
collided with, without changing the text or how a word is shaped.

**Final ink check.** After pagination, `auditInk` places every run's
silhouette in page coordinates with the same origin, offset and rotation as
the SVG. It then checks every run against all four margins, every
neighbouring pair on a line and every pair of adjacent lines on a page. Any
violation stops the command with `InkCollisionError` (exit code 2) and
nothing is written. Such a violation would be a layout bug, since the
corrections above already prevent it. The command prints a summary such as
`Final ink check: 381 runs, 330 neighbouring pairs, 52 adjacent line pairs
and all four margins clear`. The Chromium check that follows then measures
the rendered pages' pixels against the margins.

The silhouette is sampled in 1pt rows and columns. On a tilted edge the true
gap can therefore be up to about tan(angle) × 1pt smaller than computed
(0.013pt at 0.75°). A Chromium test confirms that each word's computed ink
bounds match its rendered pixels within 1.25pt.

In the SVG, a varied word has `y` = baseline + drift, a `font-size` style
when its size differs from 17pt, and `transform="rotate(a x y)"` about its
own origin.

### Tuning notes

These were reviewed at 100% in Chromium with the real font, in zero
variation and with seeds 1, 2, 3 (`specimen.txt`, 2 pages) and seeds 1 and 7
(`tests/fixtures/letter-long.txt`, 4 pages):

- **Minimum ink gap.** The first version required a flat 1.5pt between every
  pair of words. Olicana Rough often sets flourishes closer than that at its
  own spacing, for example "Thank you", "properly" and "Théo,". The flat rule
  widened those pairs by 3–5pt and the gaps looked uneven. Now the required
  gap is 1.5pt or the pair's own gap, whichever is smaller, so no pair is
  pushed apart beyond how the font sets it.
- **Own gap measured upright (reproducibility milestone).** The pair's own
  gap used to be measured with the second word already drifted and tilted.
  A tilt that swung a descender into the previous word therefore lowered the
  required gap by the same amount, and the collision was allowed. It is now
  measured upright on a flat baseline, so rotation can no longer make a pair
  tighter than the font does. A unit test covers this. Across the reviewed
  pages the added space is 0.003–1.0pt per pair, on a few pairs per page.
- Line intervals in the reviewed Natural pages range about 23.6–38.5pt within
  paragraphs. The large ones are lines whose descenders meet tall ascenders
  below.
- Page counts matched zero variation for every text and seed. Keep-closing
  still applied on the long letter, and the final ink check found no
  problems.
- The Natural starting values are unchanged.

**Paper check: pending.** Pages have not yet been printed and compared on
paper at 100% scale.

## Print-ready PDF

`--pdf` writes one PDF with every page, next to the SVG pages: `<out>.pdf`,
so `output/letters/<name>.pdf` by default. `--pdf-out <file.pdf>` writes it
somewhere else and implies `--pdf`. The SVG pages are still written as
before, and the PDF holds exactly those pages.

### Exporting

```sh
# A short note: output/letters/note.svg and output/letters/note.pdf
npm run letter -- note.txt --pdf

# A multi-page letter: specimen-p01.svg, -p02.svg, … and specimen.pdf
npm run letter -- specimen.txt --pdf

# Reuse a Natural seed: the PDF has the same line and page breaks as the SVGs from that seed
npm run letter -- specimen.txt --seed 7 --pdf-out output/letters/specimen-seed7.pdf

# Zero variation
npm run letter -- specimen.txt --preset zero --pdf
```

To reproduce an earlier PDF, use the same text file, options and seed. The
command prints the seed and a "Reproduce with:" line. The PDF also records
them in its keywords: `variation=natural`, `seed=7`, the SHA-256 of the
source text and of the resolved settings, the page count and `dpi=300`. The
PDF's title and subject name the source file.

On success the command prints the PDF path and what it holds, for example:

```
Wrote PDF: output/letters/specimen.pdf
  3 pages, each 612×792pt with one 2550×3300 px image (300 dpi, lossless) at full page size; no fonts embedded, no text layer. Print at Actual Size (100%).
```

### What is in the PDF

- **One image per page, in page order.** Each page box is the letter's page
  size in points (612 × 792pt for US Letter, or the configured
  `--page-width`/`--page-height`). The page's only content is one image,
  drawn once at the origin at the full page size (`612 0 0 792 0 0 cm /Im Do`).
  There are no extra margins, no print scaling and no aspect-ratio change.
- **300 dpi from the page's real size.** The raster is round(points × 300 / 72)
  in each direction: 2550 × 3300 px for US Letter. Chromium renders the
  SVG at 3.125 device pixels per CSS pixel, and the capture is the whole page,
  margins included. The pixels go into the PDF unchanged (Flate, 8-bit RGB),
  with no JPEG step and no second resampling.
- **No font and no text.** The PDF has no font objects, no font programs and
  no text operators, so there is no hidden or invisible text layer. The
  exported handwriting is a picture of the letter. **The text file is the
  draft: revise it there and export again.**
- **Guides.** With `--guides`, the dashed content box is drawn in the SVG, so
  it is in the PDF too. Leave `--guides` off for a PDF to print.

### Licence: why the PDF is image-only

G-Type's desktop licence (https://g-type.com/licensing/eula) treats these
uses differently:
- **Section 4.3** allows converting the fonts into bitmaps or graphic files
  (PNG, for example) and using them in PDFs and other documents for Personal or
  Business Use. That is what this export produces.
- **Section 4.1** has separate conditions for embedding the font software in a
  PDF: subsetting, documents locked against editing, and limits on sharing and
  commercial products.
- **Section 5.3** forbids distributing documents with embedded fonts in a form
  that lets recipients edit them or extract the font.

The project therefore keeps Olicana Rough local, out of the repository and out
of every output. Vector PDFs or PDFs with selectable text would embed the font
(or a subset of it) and need their own review against Section 4.1. They are
left for a future change.

### Checks and failure handling

The PDF is written only after every page has rendered and passed, and after
the assembled PDF has passed its own inspection:

1. **One snapshot per export.** The command reads the text file once. The PDF
   is then made from a frozen snapshot of that text's hash, the resolved
   settings (seed included) and the SVG page documents just written. It never
   reads the text file, settings or SVG files again. Editing the text file
   during an export therefore cannot produce a PDF that mixes drafts or
   settings.
2. **SVG check.** Unless `--no-verify` is given, the written SVG pages are
   checked in Chromium as before. If that finds a problem, no PDF is written.
3. **Per-page render check.** Each page is opened in Chromium from the
   snapshot. After the installed face has loaded, DevTools must confirm that
   every word was drawn with Olicana Rough. The page must render at its exact
   size and hold the layout's number of text runs. The 300 dpi capture must
   have the expected pixel size, and its ink must stay inside the margins.
   These checks run even with `--no-verify`.
4. **PDF check.** The assembled bytes are inspected:
   - the page count,
   - each page box,
   - exactly one lossless image of the expected size per page, drawn at the
     origin at full size,
   - no fonts, no text operators and no other page resources.
5. **Safe write.** The PDF is written to a temporary file in the destination
   folder and then renamed over the destination. If anything fails (a missing
   or substituted font, a page check, the PDF check, or the write itself), the
   command reports the cause and exits with code 2. Nothing partial is left
   behind, and an existing PDF at the destination is left unchanged.

### Printing

Open the PDF and print at **Actual Size** / **100%** with scaling off:
- in Preview, Scale 100%;
- in Acrobat, choose "Actual size";
- elsewhere, choose Actual Size or 100% and turn off any fit-to-page or
  shrink option.

The page size is US Letter, or the size you set. Printers that cannot print
to the edge clip a little of the paper border. The 0.85in margins keep all
handwriting well inside it.

### Checking a PDF by hand

`pdfinfo`, `pdfimages -list` and `pdffonts` (poppler) show the page size,
the single 300 ppi image per page and that no fonts are embedded. `pdftotext`
returns no text. `pdftocairo -r 300 -png letter.pdf page` renders each page
back to 2550 × 3300 px, identical to the SVG preview at 300 dpi.
`pdftoppm` smooths images while rendering, so its output differs slightly at
glyph edges even though the stored pixels are the same.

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
# pure layout, pagination, text and SVG tests with a deterministic fake measurer
npm run test:unit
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
  - presets, seed reproduction, different seeds, and zero variation matching
    the original layout,
  - each layer's limits over many seeds, size smoothness and drift smoothness,
  - left-margin clamping, the right margin under tilt, the minimum ink gap and
    line clearance, each tested separately,
  - a word and a line keeping their variation when moved,
  - a wrap changed by variation, text order, the bottom margin and closings
    kept together.
- `tests/unit/letter-pdf.test.ts`:
  - the 300 dpi raster size from the page size (US Letter, Legal, A4),
  - one 2550 × 3300 image per 612 × 792pt page, at the origin at full size,
    stored losslessly,
  - page order with a distinct image per page,
  - detection of fonts, a hidden text layer, extra images and a scaled image,
  - the frozen export snapshot and the seed and source recorded in the PDF,
  - atomic writing: a failed write or rename leaves an existing PDF and no
    temporary file.
- `tests/browser/letter-pdf.test.ts` (a stand-in face, no Olicana needed):
  - a one-page note and multi-page letters (Natural seed 5 and zero
    variation), each PDF page equal pixel for pixel to its SVG preview page
    rendered at 300 dpi and different from every other page,
  - a reproducible seed,
  - a custom page size,
  - a missing face and a fallback glyph refused with an existing PDF left
    unchanged,
  - an unwritable destination.
- `tests/browser/letter-pdf-olicana.test.ts` (needs Olicana Rough): a short
  note and a multi-page letter, with every word drawn in Olicana Rough and
  each page matching its preview.
- `tests/unit/letter-reproducibility.test.ts`:
  - word geometry, line breaks and page breaks reproduced across separate runs;
    different seeds change them; the seed format and the default seed,
  - a word forced onto the next line and a line moved to the next page keep
    their size, spacing and geometry,
  - page-coordinate ink matching the SVG `rotate(a x y)` transform,
  - a word that fits upright but crosses the margin once rotated (the tilt is
    reduced, or the word wraps),
  - two neighbours whose rotated ink would collide (space is added and the
    tilt kept),
  - adjacent lines needing extra clearance in both modes, and the page fit,
  - the final ink check reporting each kind of problem, and passing on the
    long fixture for many seeds,
  - zero variation: every random layer off, independent of the seed,
    identical to the layout without ink checks, and the full text in order in
    both modes.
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
  - the note and the multi-page letter in zero variation and with seeds 1–3,
    with all transformed ink inside the margins, a clean final ink check,
    every word in Olicana Rough, and the full text in order,
  - a seed reproduces exactly and seeds differ; zero variation adds no
    transforms, ignores the seed and matches the layout without ink checks,
  - each sampled word's computed page-coordinate ink bounds match its rendered
    pixels (with offset, size and rotation) within 1.25pt,
  - a right flourish near the margin stays inside it,
  - a tight pair ("Thank you") is never closer than the minimum or the font's
    own gap,
  - tall ascenders below deep descenders on adjacent lines stay apart,
  - ligatures and contextual forms survive in rotated, resized runs.

Fixtures: `tests/fixtures/letter-sample.txt` (short) and
`tests/fixtures/letter-long.txt` (several pages, with an address block, a long
URL, four consecutive blank lines, a sign-off with signature, and a P.S.).
`specimen.txt` is the full-length manual check.
