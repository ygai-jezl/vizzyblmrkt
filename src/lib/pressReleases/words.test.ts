import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as words from "./words";

/** Every word in the file, however deep it sits. One made from something is said with each of `given`. */
function* said(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (value === words.RELEASE_KIND_WORDS.hubHint) for (const withPost of [true, false]) yield words.RELEASE_KIND_WORDS.hubHint(withPost);
  else if (value && typeof value === "object") for (const v of Object.values(value)) yield* said(v);
}

describe("the words people read about press releases", () => {
  it("keep the house style", () => {
    const all = [...said(words)];
    expect(all.length).toBeGreaterThan(5);
    for (const w of all) expect([...dashesIn(w), ...aiTellsIn(w)], w).toEqual([]);
  });

  it("name only what a brand can choose on its own", () => {
    expect(words.RELEASE_KIND_WORDS.hubHint(false)).toBe("The comprehensive centerpiece, or one press release on its own.");
    expect(words.RELEASE_KIND_WORDS.hubHint(true)).toBe("The comprehensive centerpiece, or one LinkedIn post or press release on its own.");
  });
});
