import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { MAX_CANDIDATES } from "./candidates";
import { whatsNewError, WHATS_NEW_WORDS } from "./words";

/** Every string in the words, with the functions called on sample numbers and names. */
function allWords(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") return [1, 2].flatMap((n) => allWords((value as (a: unknown, b: unknown) => unknown)(n, n)));
  if (value && typeof value === "object") return Object.values(value).flatMap(allWords);
  return [];
}

describe("WHATS_NEW_WORDS", () => {
  it("keeps the house style: no dashes as punctuation, no AI phrases", () => {
    const words = allWords(WHATS_NEW_WORDS);
    expect(words.length).toBeGreaterThan(50);
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });

  it("names the number the sorter takes in one draft", () => {
    expect(WHATS_NEW_WORDS.reasons.not_analysed).toContain(String(MAX_CANDIDATES));
  });

  it("says each error in plain words, and something plain for an unknown code", () => {
    expect(whatsNewError({ error: "too_many_today" })).toBe(WHATS_NEW_WORDS.errors.too_many_today);
    expect(whatsNewError({ error: "who_knows" })).toBe("Something went wrong. Try again.");
    expect(whatsNewError(null)).toBe("Something went wrong. Try again.");
  });
});
