import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as words from "./words";

/** Every word in the file, however deep it sits. */
function* said(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (value && typeof value === "object") for (const v of Object.values(value)) yield* said(v);
}

describe("the words people read about LinkedIn posts and carousels", () => {
  it("keep the house style", () => {
    const all = [...said(words)];
    expect(all.length).toBeGreaterThan(5);
    for (const w of all) expect([...dashesIn(w), ...aiTellsIn(w)], w).toEqual([]);
  });
});
