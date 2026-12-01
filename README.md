# handwritten-letters
code for creating handwritten looking letter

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
