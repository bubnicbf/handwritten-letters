# handwritten-letters
code for creating handwritten looking letter

## Letter pages (plain text → print-sized SVG)

Lays out a UTF-8 text file in the installed Olicana Rough face and writes
US Letter pages (612pt × 792pt SVG). Line and page breaks come from the glyphs
Chromium actually draws:

```sh
npm install
# once
npm run setup:chromium
# -> output/letters/specimen.svg, or specimen-p01.svg, -p02.svg, …
npm run letter -- specimen.txt
# show the 0.85in margins
npm run letter -- specimen.txt --guides
# Natural handwriting variation, another seed
npm run letter -- specimen.txt --seed 7
# zero variation (seed ignored)
npm run letter -- specimen.txt --preset zero
```

Defaults: US Letter portrait, 0.85in margins, 17pt type on 25pt baselines, and
12.5pt added per blank line. Newlines are hard breaks. Pages keep at least two
lines of a paragraph on each side of a break where possible, and keep a
sign-off with its signature. Long URLs wrap without inserting anything.
Characters the face lacks are reported with their line and column. The
Natural preset (default, seed 1) adds small seeded variation: line starts,
baseline drift, word size, spacing, line spacing and word angle. The same
text, settings and seed reproduce the same pages, and the command prints the
seed to reuse. `--preset zero` turns every randomized layer off. A final ink
check confirms that no word crosses a margin or collides with its neighbours
or the line above. See
[docs/letter-layout.md](docs/letter-layout.md) for the rules, options and
diagnostics.

## Print-ready PDF

Add `--pdf` to write one PDF with every page next to the SVG pages:

```sh
# a short note -> output/letters/note.svg and output/letters/note.pdf
npm run letter -- note.txt --pdf
# a multi-page letter with a chosen Natural seed, PDF to a path of your choice
npm run letter -- specimen.txt --seed 7 --pdf-out output/letters/specimen-seed7.pdf
```

Each PDF page is a static, lossless 300 dpi image of the matching SVG page at
its full physical size (2550 × 3300 px on a 612 × 792pt US Letter page). The
PDF embeds no font and has no text layer, so its text cannot be selected or
edited. To revise a letter, edit the text file and export again with the same
options and seed. Print at Actual Size (100%) with no scaling. See
[docs/letter-layout.md](docs/letter-layout.md#print-ready-pdf).

## Olicana Rough OpenType specimen

A one-page US Letter specimen comparing Olicana Rough's OpenType features
(browser defaults, a controlled baseline, `liga`, `calt`, `liga`+`calt`, and a
swash pair). It renders the **installed** font in local Chromium via CSS
`local()`, and exports static artwork, so the font is never copied into the
repo or embedded in the PDF.

```sh
npm install
# once
npm run setup:chromium
# -> output/specimen/olicana-opentype-specimen.pdf
npm run specimen
npm test
```

Print the PDF on US Letter at **Actual Size** (100%, no “fit to page”).
If Chromium cannot render the installed face, `npm run specimen` stops with an
error instead of producing a fallback specimen.

Feature settings, sample text and what each feature changed are recorded in
[docs/olicana-opentype-specimen.md](docs/olicana-opentype-specimen.md).
