import { describe, expect, it } from "bun:test";
import {
  EMPTY_FILTERS,
  filtersToChips,
  looksLikeSentence,
} from "./search-query";

describe("looksLikeSentence", () => {
  it("skips plain filenames and single words", () => {
    expect(looksLikeSentence("")).toBe(false);
    expect(looksLikeSentence("sunset")).toBe(false);
    expect(looksLikeSentence("coast-cliffs.jpg")).toBe(false);
    expect(looksLikeSentence("photos/IMG_8021.HEIC")).toBe(false);
  });

  it("detects natural-language multi-word queries", () => {
    expect(looksLikeSentence("photos of the coast")).toBe(true);
    expect(looksLikeSentence("unused wide hero images of the coast")).toBe(true);
  });
});

describe("filtersToChips", () => {
  it("produces clean removable chip labels", () => {
    const chips = filtersToChips({
      ...EMPTY_FILTERS,
      used: false,
      orientation: "landscape",
      folder: "hero",
      mediaType: "images",
    });
    expect(chips.map((c) => c.label)).toEqual([
      "Unused",
      "Wide",
      "In hero",
      "Images",
    ]);
  });
});
