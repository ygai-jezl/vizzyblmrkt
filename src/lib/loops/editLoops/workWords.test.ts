import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { LookRead } from "@/lib/types/loopDay";
import { introCheckLine, introGoBackTitle } from "../introWords";
import { WORK_FACTS } from "./facts";
import { unreadLine } from "./words";
import { WORK_CARD_WORDS, WORK_VIZZY_NOTE, workForgetAsk } from "./workWords";

/** The Work card's words (Work task 55): house style, each kind named, and where its Go back cards link to. */
describe("the Work card's words", () => {
  it("keep to house style", () => {
    const words = [...Object.values(WORK_CARD_WORDS).filter((w): w is string => typeof w === "string"), workForgetAsk("work_task"), workForgetAsk("work_log"), WORK_VIZZY_NOTE];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });

  it("name what Forget forgets, and call a draft nobody answered unanswered", () => {
    expect(workForgetAsk("work_task")).toMatch(/^Forget what Vizzy learned for task suggestions\?/);
    expect(workForgetAsk("work_log")).toMatch(/^Forget what Vizzy learned for Log notes\?/);
    const guard = { call: "worse", decidedBy: "guard", check: { before: { hits: 1, n: 10 }, after: { hits: 1, n: 10 } } } as unknown as LookRead;
    expect(introGoBackTitle("work_task", 2, guard)).toBe("Task suggestions: more drafts go unanswered since version 2");
    expect(introCheckLine(guard, WORK_FACTS.unused)).toBe("Check: more drafts go unanswered since it began.");
  });

  it("say when the drafts couldn't be read, where the card would count them", () => {
    expect(unreadLine(WORK_FACTS)).toBe("The Work suggestions and notes you changed couldn't be read just now. Reload the page to try again.");
  });

  it("send Go back cards to the card on Work's Tasks page", () => {
    expect(WORK_FACTS.href).toBe("/admin/work#learned-work");
  });
});
