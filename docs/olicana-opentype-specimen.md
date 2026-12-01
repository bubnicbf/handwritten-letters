# Olicana Rough OpenType comparison specimen

A one-page, print-ready US Letter specimen that shows how the installed
**Olicana Rough** face (full name `Olicana Rough`, PostScript `Olicana-Rough`)
responds to its OpenType features in Chromium. It is separate from the Santa
letter (`specimen.txt`) and its PDF, which are left untouched.

## Commands

```sh
npm install                 # once
npm run setup:chromium      # once: downloads Playwright's local Chromium
npm run specimen            # writes output/specimen/olicana-opentype-specimen.pdf
npm test                    # unit + Chromium tests (needs Olicana Rough installed)
npm run test:unit           # tests that need neither Chromium nor the font
npm run typecheck
```

`CHROMIUM_PATH=/path/to/chrome npm run specimen` uses another local Chromium or
Chrome build instead of Playwright's.

Output goes to `output/specimen/` (ignored by Git):

| File | What it is |
| --- | --- |
| `olicana-opentype-specimen.pdf` | The specimen: one US Letter page, a single 300 dpi image, no fonts. |
| `olicana-opentype-specimen.html` | The page that was rasterised (needs the installed font to view). |
| `specimen-report.json` | Fonts Chromium actually used per line, feature settings, layout boxes and the PDF check. |

### Printing

Open the PDF and print on US Letter with **Actual Size** (Acrobat/Preview:
“Actual Size” or Scale 100%; turn off “Fit to page” / “Shrink oversized pages”).
The artwork keeps at least 0.3 in from every paper edge, so it prints without
clipping on ordinary printers.

## How it works

1. `src/specimen/html.ts` builds a static page. The specimen family is
   declared as `@font-face { src: local("Olicana Rough"), local("Olicana-Rough") }`,
   so Chromium uses the installed copy. No font file is read, copied or bundled.
2. `src/render/font-check.ts` asks Chromium which platform fonts drew every
   specimen line (`CSS.getPlatformFontsForNode` over the DevTools protocol).
   On macOS Chromium reports family `Olicana` with PostScript name
   `Olicana-Rough`; the check accepts the full name or the PostScript name.
   If the `local()` lookup failed, or any glyph came from another font, the
   generator stops with `FontUnavailableError` (exit code 2) instead of
   producing a specimen in a fallback font.
3. The page is checked for clipping, overflow, colliding ink and blocks that
   run into each other, then rasterised at 300 dpi and wrapped in a one-page
   PDF with `pdf-lib`. Because the PDF is static artwork, Olicana Rough is not
   embedded; the generator re-reads the PDF and fails if it finds any font
   object.

Handwriting variation is pinned to zero for this specimen
(`SPECIMEN_VARIATION`: baseline drift 0 pt, rotation 0°, size jitter 0 %), and
every row uses the same size (18 pt), line height (1.2), ink (`#1d2b4f`),
spacing and left alignment. Only `font-feature-settings` changes between rows.

## Feature matrix

Controlled cases write every tag explicitly. Kerning stays on; required
shaping (`ccmp`, `locl`, `mark`, `mkmk`, `rlig`) is not touched; discretionary
and historical ligatures, contextual swashes and stylistic alternates stay off.

| # | Case | `font-feature-settings` |
| --- | --- | --- |
| 1 | Browser defaults | `normal` (no overrides) |
| 2 | Controlled baseline | `"kern" 1, "liga" 0, "clig" 0, "calt" 0, "dlig" 0, "hlig" 0, "swsh" 0, "cswh" 0, "salt" 0` |
| 3 | Common ligatures only | `"kern" 1, "liga" 1, "clig" 0, "calt" 0, "dlig" 0, "hlig" 0, "swsh" 0, "cswh" 0, "salt" 0` |
| 4 | Contextual alternates only | `"kern" 1, "liga" 0, "clig" 0, "calt" 1, "dlig" 0, "hlig" 0, "swsh" 0, "cswh" 0, "salt" 0` |
| 5 | Ligatures + alternates | `"kern" 1, "liga" 1, "clig" 0, "calt" 1, "dlig" 0, "hlig" 0, "swsh" 0, "cswh" 0, "salt" 0` |
| S1 | Swashes off | `"kern" 1, "liga" 1, "clig" 0, "calt" 1, "dlig" 0, "hlig" 0, "swsh" 0, "cswh" 0, "salt" 0` |
| S2 | Swashes on | `"kern" 1, "liga" 1, "clig" 0, "calt" 1, "dlig" 0, "hlig" 0, "swsh" 1, "cswh" 0, "salt" 0` |

## Sample text

| Line | Source | Text |
| --- | --- | --- |
| L1 | Diagnostic | `Dear Zoë, Renée & William,` — greeting with accented names; the letter opens “Dear William,” and has no accented letters. |
| L2 | Letter | `Poop stickers are a little bit rude…` — tt, ck, word-final s, the letter’s ellipsis. |
| L3 | Diagnostic | `“Coffee?” Chloé’s elves giggled.` — curly double quotes and apostrophe, ff/ee/gg; the letter has no curly double quotes or ff. |
| L4 | Letter | `Your friend, Santa Claus` — the letter’s two closing lines set on one line. |
| Swash | Letter | `Merry Christmas, William!` |

## What each feature visibly changed

Checked on the installed face in Chromium 131 (macOS) by rendering the same
text in identical boxes with one feature toggled from the controlled baseline
and comparing pixels, then by eye at 48–64 px.

| Feature | Text that shows it | Visible change |
| --- | --- | --- |
| `liga` | `coffee little stickers` | **ff** and **tt** become joined ligatures; the looped **k** in “stickers” is replaced by a plainer **ck** ligature. |
| `calt` | `stickers.`, `Merry Christmas` | Word-final letters followed by a space or punctuation take end-of-word forms: the final **s** of “stickers.” / “William,” and the **y** descender of “Merry ” change. A word at the very end of the text (“Claus”) does not change. |
| `swsh` (liga+calt on) | `Merry Christmas, William!` | Swash capitals on **M**, **C** and **W** and a longer, looping **y** descender. |
| defaults | full passage | Chromium’s defaults rendered pixel-identical to row 5 (liga + calt) and differed from the controlled baseline. |

Pixels that differed between rows of the full passage (Chromium 131, 1× scale):
default vs baseline 5,580; liga vs baseline 6,106; calt vs baseline 3,748;
liga+calt vs baseline 5,580; default vs liga+calt 0; baseline vs itself 0.

The foundry page lists only ligatures for Olicana Rough (contextual alternates
and swashes are unticked there), but the installed face does respond to
`calt` and `swsh`, so those tags were verified directly before labelling the
rows. `salt` also changes some letters (for example in “stickers” and
“Dear William,”); it is held off everywhere.

References: [G-Type Olicana](https://g-type.com/fonts/olicana-font) and its
[specimen PDF](https://gtype-foundry.files.svdcdn.com/production/specimens/Olicana-specimen.pdf?dm=1687958275).

## Tests

- `tests/unit/features.test.ts` — the five cases, that defaults use no override
  while the baseline sets liga/calt/swsh off, that each controlled case changes
  only its own tags, and that the swash pair changes only `swsh`.
- `tests/unit/html.test.ts` — `local()`-only font resolution, no font files or
  remote resources, identical text and no per-row styling, zero handwriting
  variation, and that letter excerpts are verbatim from `specimen.txt`.
- `tests/browser/missing-font.test.ts` — a missing face fails with
  `FontUnavailableError` and writes no PDF; a different installed face standing
  in for Olicana Rough is caught by the DevTools rendered-font check.
- `tests/browser/olicana-rough.test.ts` (needs the installed face) — Chromium
  drew every line with Olicana Rough; comparison rows share text, size,
  spacing, colour, alignment and box; liga, calt and swsh each change rendered
  pixels on their probe text while identical settings render identically;
  defaults differ from the baseline; and the exported PDF is one US Letter
  page with every case and no embedded font.
