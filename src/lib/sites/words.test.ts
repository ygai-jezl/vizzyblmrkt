import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { PAGE_REFUSALS } from "./words";

// Every word a page or the brand reads keeps to the house writing rules.

function allWords(): Array<[string, string]> {
  return Object.entries(PAGE_REFUSALS).map(([k, v]) => [`refusal ${k}`, v]);
}

describe("the waitlist on any page's words", () => {
  it("use no dashes as punctuation and none of the AI tells", () => {
    for (const [where, text] of allWords()) {
      expect(dashesIn(text), where).toEqual([]);
      expect(aiTellsIn(text), where).toEqual([]);
    }
  });

  it("say what happened and what to do, in a sentence or two", () => {
    for (const [where, text] of allWords()) {
      expect(text.length, where).toBeLessThanOrEqual(200);
      expect(text.endsWith("."), where).toBe(true);
    }
  });
});
