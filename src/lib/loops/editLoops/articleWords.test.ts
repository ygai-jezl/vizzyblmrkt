import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { ARTICLE_FACTS } from "./facts";
import { ARTICLE_CARD_WORDS } from "./articleWords";

/** The article card's words (Work task 55): house style, and the anchor its Go back cards link to. */
describe("the article card's words", () => {
  it("keep to house style", () => {
    const words = [...Object.values(ARTICLE_CARD_WORDS).filter((w): w is string => typeof w === "string"), ARTICLE_CARD_WORDS.forgetAsk("article")];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });

  it("send Go back cards to the card on Brand voice", () => {
    expect(ARTICLE_FACTS.href).toBe("/admin/brand-kit/voice#learned-articles");
  });
});
