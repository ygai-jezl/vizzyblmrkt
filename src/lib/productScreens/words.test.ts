import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as words from "./words";

/** Every word in the file, however deep it sits. One made from a number or a name is said with one of each. */
function* said(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (typeof value === "function") for (const given of [[0, 1], [1, 0], [2, 3]]) yield (value as (...given: unknown[]) => string)(...given);
  else if (value && typeof value === "object") for (const v of Object.values(value)) yield* said(v);
}

describe("the words people read where they show Vizzy their product", () => {
  it("keep the house style", () => {
    const all = [...said(words)];
    expect(all.length).toBeGreaterThan(5);
    for (const w of all) expect([...dashesIn(w), ...aiTellsIn(w)], w).toEqual([]);
  });

  it("say on the button what it will do with every picture", () => {
    const { keep } = words.KEEP_WORDS;
    expect([keep(1, 0), keep(4, 0), keep(4, 2), keep(0, 1), keep(0, 3)]).toEqual(["Keep it", "Keep all 4", "Keep 4 and bin 2", "Bin it", "Bin all 3"]);
  });
});
