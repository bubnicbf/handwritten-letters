# handwritten-letters
code for creating handwritten looking letter

## Letter pages (plain text → print-sized SVG)

Lays out a UTF-8 text file in the installed Olicana Rough face and writes
US Letter pages (612pt × 792pt SVG). Line and page breaks come from the glyphs
Chromium actually draws:

```sh
npm install
npm run setup:chromium        # once
npm run letter -- specimen.txt            # -> output/letters/specimen.svg, or specimen-p01.svg, -p02.svg, …
npm run letter -- specimen.txt --guides   # show the 0.85in margins
npm run letter -- specimen.txt --seed 7   # Natural handwriting variation, another seed
npm run letter -- specimen.txt --preset none   # no variation
```

Defaults: US Letter portrait, 0.85in margins, 17pt type on 25pt baselines, and
12.5pt added per blank line. Newlines are hard breaks. Pages keep at least two
lines of a paragraph on each side of a break where possible, and keep a
sign-off with its signature. Long URLs wrap without inserting anything.
Characters the face lacks are reported with their line and column. The
Natural preset (default, seed 1) adds small seeded variation: line starts,
baseline drift, word size, spacing, line spacing and word angle. See
[docs/letter-layout.md](docs/letter-layout.md) for the rules, options and
diagnostics.

## Olicana Rough OpenType specimen

A one-page US Letter specimen comparing Olicana Rough's OpenType features
(browser defaults, a controlled baseline, `liga`, `calt`, `liga`+`calt`, and a
swash pair). It renders the **installed** font in local Chromium via CSS
`local()`, and exports static artwork, so the font is never copied into the
repo or embedded in the PDF.

```sh
npm install
npm run setup:chromium   # once
npm run specimen         # -> output/specimen/olicana-opentype-specimen.pdf
npm test
```

Print the PDF on US Letter at **Actual Size** (100%, no “fit to page”).
If Chromium cannot render the installed face, `npm run specimen` stops with an
error instead of producing a fallback specimen.

Feature settings, sample text and what each feature changed are recorded in
[docs/olicana-opentype-specimen.md](docs/olicana-opentype-specimen.md).
