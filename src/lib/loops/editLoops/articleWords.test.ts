import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { ARTICLE_FACTS } from "./facts";
import { ARTICLE_CARD_WORDS, ARTICLE_VIZZY_NOTE } from "./articleWords";
import { introCheckLine, introGoBackTitle } from "../introWords";
import type { LookRead } from "@/lib/types/loopDay";

/** The article card's words (Work task 55): house style, and the anchor its Go back cards link to. */
describe("the article card's words", () => {
  it("keep to house style", () => {
    const words = [...Object.values(ARTICLE_CARD_WORDS).filter((w): w is string => typeof w === "string"), ARTICLE_CARD_WORDS.forgetAsk("article"), ARTICLE_VIZZY_NOTE];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });

  it("call an article nobody approved unapproved, never unsent", () => {
    const guard = { call: "worse", decidedBy: "guard", check: { before: { hits: 1, n: 10 }, after: { hits: 1, n: 10 } } } as unknown as LookRead;
    expect(introGoBackTitle("article", 2, guard)).toBe("Articles: more drafts go unapproved since version 2");
    expect(introCheckLine(guard, ARTICLE_FACTS.unused)).toBe("Check: more drafts go unapproved since it began.");
    expect(introGoBackTitle("intro.email", 2, guard)).toBe("Email intros: more drafts go unsent since version 2");
  });

  it("send Go back cards to the card on Brand voice", () => {
    expect(ARTICLE_FACTS.href).toBe("/admin/brand-kit/voice#learned-articles");
  });
});
