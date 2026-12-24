import { describe, expect, it } from "vitest";
import { barDepth } from "./barView";

describe("barDepth", () => {
  it("says how deep their articles go, as a range or one count", () => {
    expect(barDepth({ sections: { min: 5, max: 7 }, words: { min: 1100, max: 1600 } })).toBe("5 to 7 sections, 1,100 to 1,600 words");
    expect(barDepth({ sections: { min: 6, max: 6 }, words: { min: 1400, max: 1400 } })).toBe("6 sections, 1,400 words");
    expect(barDepth({ sections: { min: 1, max: 1 }, words: null })).toBe("1 section");
    expect(barDepth({ sections: null, words: { min: 900, max: 2200 } })).toBe("900 to 2,200 words");
  });

  it("is nothing when neither is known", () => {
    expect(barDepth({ sections: null, words: null })).toBe("");
    expect(barDepth(null)).toBe("");
    expect(barDepth(undefined)).toBe("");
  });
});
