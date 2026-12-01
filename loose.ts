import { renderLetterFile } from "./src/letter/render-letter.js";

await renderLetterFile("specimen.txt", "output/review/specimen-loose.svg", {
  variation: {
    preset: "natural",
    seed: "1239",
    wordSpacing: 0.25,
    sizeVariation: 0.15,
    sizeCorrelation: 0.4,
    baselineDrift: 6,
    lineStartOffset: 5,
    lineSpacing: 2.5,
    tilt: 2.5,
    tiltJitter: 0.9,
  },
});