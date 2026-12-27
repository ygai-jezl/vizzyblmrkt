import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { LookRead } from "@/lib/types/loopDay";
import { introCheckLine, introGoBackDetail, introGoBackTitle } from "../introWords";
import { WHATS_NEW_PICKS_FACTS } from "./facts";
import { WHATS_NEW_PICKS_CARD_WORDS, WHATS_NEW_PICKS_VIZZY_NOTE } from "./whatsNewPicksWords";
import { WHATS_NEW_CARD_WORDS } from "./whatsNewWords";
import { pendingLine, versionLine } from "./words";

/** The words of the card about What's new ticks (Work task 54): house style, its own beside the lines card's, and what it says of ticks. */
describe("the What's new ticks card's words", () => {
  const side = (before: [number, number], after: [number, number]) => ({ before: { hits: before[0], n: before[1] }, after: { hits: after[0], n: after[1] } });
  const read = (over: Partial<LookRead> = {}): LookRead => ({ call: "worse", look: 20, decidedBy: "check", check: side([3, 20], [16, 20]), guard: side([1, 20], [9, 20]), at: "2027-01-12T09:00:00.000Z", ...over }) as LookRead;

  it("keep to house style", () => {
    const words = [...Object.values(WHATS_NEW_PICKS_CARD_WORDS).filter((w): w is string => typeof w === "string"), WHATS_NEW_PICKS_CARD_WORDS.forgetAsk("whats_new.pulls"), WHATS_NEW_PICKS_VIZZY_NOTE];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });

  it("never read like the lines card beside it, so nobody forgets the wrong one", () => {
    for (const key of ["title", "lead", "paused", "forgotten", "saved", "menu", "pause", "resume"] as const) expect(WHATS_NEW_PICKS_CARD_WORDS[key], key).not.toBe(WHATS_NEW_CARD_WORDS[key]);
    expect(WHATS_NEW_PICKS_CARD_WORDS.forgetAsk("")).not.toBe(WHATS_NEW_CARD_WORDS.forgetAsk(""));
  });

  it("say which of the two cards a control or a notice is about: ticks on this one, edits on the one above it", () => {
    for (const [words, says] of [
      [WHATS_NEW_PICKS_CARD_WORDS, "ticks"],
      [WHATS_NEW_CARD_WORDS, "edits"],
    ] as const) {
      const controls = { ...Object.fromEntries((["title", "paused", "forgotten", "saved", "menu", "pause", "resume"] as const).map((key) => [key, words[key]])), forgetAsk: words.forgetAsk("") };
      for (const [key, text] of Object.entries(controls)) {
        expect(text, key).toContain(says);
        expect(text, key).not.toContain(says === "ticks" ? "edits" : "ticks");
      }
      // Neither speaks for all of What's new: pausing one leaves the other learning.
      expect(words.paused).toContain(`nothing new is learned from ${says} until you resume`);
      expect(words.saved).toContain(`learns nothing new from ${says}`);
    }
  });

  it("say ticks everywhere the card counts them", () => {
    expect(pendingLine(WHATS_NEW_PICKS_FACTS, 1, { pairs: 2, days: 2 })).toBe("After 2 What's new drafts whose ticks you changed, on 2 different days, Vizzy learns from them. 1 so far.");
    expect(versionLine(WHATS_NEW_PICKS_FACTS, { v: 1, at: "2027-01-12T09:00:00.000Z", changed: 2, setBy: "learned" })).toBe("Version 1, learned 12 Jan from 2 What's new drafts whose ticks you changed");
    expect(introCheckLine(read(), WHATS_NEW_PICKS_FACTS.unused, WHATS_NEW_PICKS_FACTS.choice)).toBe(
      "Check: changed the ticks on 16 of 20 drafts with it, 3 of 20 before it. Your team changes the ticks on more drafts since.",
    );
    expect(introGoBackTitle("whats_new.pulls", 2, read())).toBe("What's new ticks: your team changes the ticks on more drafts since version 2");
    expect(introGoBackDetail(read(), 1, 0, WHATS_NEW_PICKS_FACTS.drafts, WHATS_NEW_PICKS_FACTS.unused, WHATS_NEW_PICKS_FACTS.choice)).toBe(
      "Changed the ticks on 16 of 20 drafts with version 1, against 3 of 20 before it. Go back to picking pull requests without learned rules?",
    );
  });

  it("send Go back cards to the products, as a brand may have several", () => {
    expect(WHATS_NEW_PICKS_FACTS.href).toBe("/admin/products");
  });
});
