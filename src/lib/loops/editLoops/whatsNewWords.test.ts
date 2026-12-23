import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { LookRead } from "@/lib/types/loopDay";
import { introCheckLine, introGoBackTitle } from "../introWords";
import { WHATS_NEW_FACTS } from "./facts";
import { WHATS_NEW_CARD_WORDS, WHATS_NEW_VIZZY_NOTE } from "./whatsNewWords";

/** The What's new card's words (Work task 55): house style, and where its Go back cards link to. */
describe("the What's new card's words", () => {
  it("keep to house style", () => {
    const words = [...Object.values(WHATS_NEW_CARD_WORDS).filter((w): w is string => typeof w === "string"), WHATS_NEW_CARD_WORDS.forgetAsk("whats_new.line"), WHATS_NEW_VIZZY_NOTE];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });

  it("call a draft nobody approved unapproved", () => {
    const guard = { call: "worse", decidedBy: "guard", check: { before: { hits: 1, n: 10 }, after: { hits: 1, n: 10 } } } as unknown as LookRead;
    expect(introGoBackTitle("whats_new.line", 2, guard)).toBe("What's new lines: more drafts go unapproved since version 2");
    expect(introCheckLine(guard, WHATS_NEW_FACTS.unused)).toBe("Check: more drafts go unapproved since it began.");
  });

  it("send Go back cards to the products, as a brand may have several", () => {
    expect(WHATS_NEW_FACTS.href).toBe("/admin/products");
  });
});
