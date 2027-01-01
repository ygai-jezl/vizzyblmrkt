import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as words from "./words";

/** The words made from something, each said with what it is made from. */
const MADE = new Map<unknown, readonly string[]>([
  [words.RELEASE_KIND_WORDS.hubHint, [true, false].map(words.RELEASE_KIND_WORDS.hubHint)],
  [words.RELEASE_MISSING_WORDS.agreed, [words.RELEASE_MISSING_WORDS.agreed("Ida Marsh")]],
  [words.RELEASE_MISSING_WORDS.fill, [words.RELEASE_MISSING_WORDS.fill("Add the price")]],
]);

/** Every word in the file, however deep it sits. One made from something has to be in MADE. */
function* said(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (typeof value === "function") {
    const made = MADE.get(value);
    if (!made) throw new Error("say these words in MADE, so their style is checked");
    yield* made;
  } else if (value && typeof value === "object") for (const v of Object.values(value)) yield* said(v);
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
