# handwritten-letters
code for creating handwritten looking letter

## Letter layout (plain text → SVG)

Lays out a UTF-8 text file in the installed Olicana Rough face and writes an
SVG with one `<text>` element per word, wrapped using the glyphs Chromium
actually draws:

```sh
npm install
npm run setup:chromium        # once
npm run letter -- specimen.txt                 # -> output/letters/specimen.svg
npm run letter -- specimen.txt --width 4in --margin 0.75in --guides
```

Defaults: 6.5in content width, 1in margins, 18pt type, 36px line height.
Newlines are hard breaks, and blank lines add paragraph spacing. See
[docs/letter-layout.md](docs/letter-layout.md) for the full rules and options.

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
