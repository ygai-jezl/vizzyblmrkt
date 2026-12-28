import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { LookRead } from "@/lib/types/loopDay";
import { introCheckLine, introGoBackDetail, introGoBackTitle } from "../introWords";
import { WORK_DECISION_FACTS } from "./facts";
import { pendingLine, triedLine, unreadLine, versionLine } from "./words";
import { WORK_DECISION_CARD_WORDS, WORK_DECISION_VIZZY_NOTE } from "./workDecisionWords";
import { WORK_CARD_WORDS } from "./workWords";

/** The words of the card about decisions (Work task 54): house style, its own beside the Work edits card's, and what it says of a pick a team overruled. */
describe("the decisions card's words", () => {
  const side = (before: [number, number], after: [number, number]) => ({ before: { hits: before[0], n: before[1] }, after: { hits: after[0], n: after[1] } });
  const read = (over: Partial<LookRead> = {}): LookRead => ({ call: "worse", look: 20, decidedBy: "check", check: side([3, 20], [16, 20]), guard: side([1, 20], [9, 20]), at: "2027-01-12T09:00:00.000Z", ...over }) as LookRead;

  it("keep to house style", () => {
    const words = [...Object.values(WORK_DECISION_CARD_WORDS).filter((w): w is string => typeof w === "string"), WORK_DECISION_CARD_WORDS.forgetAsk("work_decision"), WORK_DECISION_VIZZY_NOTE];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });

  it("are these, so a change to one is a choice", () => {
    expect(WORK_DECISION_CARD_WORDS).toMatchObject({
      title: "What Vizzy learned from your decisions",
      lead: "From the decisions Vizzy drafted in this brand's chats where your team chose another option than its pick, and why, when someone gave a reason.",
      foot: "On about 1 day in 20 for each person, Vizzy picks without what it learned, so YouGrow can check it helps. People's names, your team's too, and links, contact details and figures are taken out before anything is learned. Your brand's own names stay.",
      memberLine: "Your decisions teach it. Only admins can undo, edit or forget what it learned.",
      saved: "Saved. Vizzy follows these rules from its next read of Work, and learns nothing new from decisions while they are set by your team.",
      keep: "Keep these rules",
      pause: "Pause learning from decisions",
      resume: "Resume learning from decisions",
    });
    expect(WORK_CARD_WORDS).toMatchObject({
      paused: "Learning from Work edits is paused: the rules in use stay in use, and nothing new is learned from edits until you resume.",
      pause: "Pause learning from edits",
      resume: "Resume learning from edits",
    });
  });

  it("never read like the Work edits card above it, so nobody forgets or pauses the wrong one", () => {
    for (const key of ["title", "lead", "paused", "forgotten", "saved", "menu", "pause", "resume"] as const) expect(WORK_DECISION_CARD_WORDS[key], key).not.toBe(WORK_CARD_WORDS[key]);
    for (const key of ["title", "paused", "forgotten", "saved", "menu", "pause", "resume"] as const) {
      expect(WORK_DECISION_CARD_WORDS[key], key).toContain("decisions");
      expect(WORK_CARD_WORDS[key], key).not.toContain("decision");
    }
    // Neither speaks for all of Work: pausing one leaves the other learning.
    for (const key of ["paused", "pause", "resume"] as const) expect(WORK_CARD_WORDS[key], key).toContain("edits");
    for (const scope of ["work_task", "work_log"]) expect(WORK_DECISION_CARD_WORDS.forgetAsk("work_decision")).not.toBe(WORK_CARD_WORDS.forgetAsk(scope));
  });

  it("say overruled everywhere the card counts them", () => {
    expect(pendingLine(WORK_DECISION_FACTS, 1, { pairs: 2, days: 2 })).toBe("After 2 decisions where you overruled Vizzy, on 2 different days, Vizzy learns from them. 1 so far.");
    expect(versionLine(WORK_DECISION_FACTS, { v: 1, at: "2027-01-12T09:00:00.000Z", changed: 2, setBy: "learned" })).toBe("Version 1, learned 12 Jan from 2 decisions where you overruled Vizzy");
    expect(triedLine(WORK_DECISION_FACTS, 3)).toBe("Vizzy read the 3 decisions where you overruled Vizzy and learned nothing from them this time. It tries again once your team overrules Vizzy on another decision.");
    expect(unreadLine(WORK_DECISION_FACTS)).toBe("The decisions where you overruled Vizzy couldn't be read just now. Reload the page to try again.");
    // The check beside it is on decisions nobody answered.
    const guard = read({ decidedBy: "guard" });
    expect(introCheckLine(guard, WORK_DECISION_FACTS.unused, WORK_DECISION_FACTS.choice)).toBe("Check: more decisions go unanswered since it began.");
    expect(introGoBackTitle("work_decision", 2, guard)).toBe("Decisions: more decisions go unanswered since version 2");
    expect(introGoBackDetail(guard, 2, 1, WORK_DECISION_FACTS.drafts, WORK_DECISION_FACTS.unused, WORK_DECISION_FACTS.choice)).toBe("Left unanswered 9 of 20 decisions with version 2, against 1 of 20 before it. Go back to version 1?");
    expect(introCheckLine(read(), WORK_DECISION_FACTS.unused, WORK_DECISION_FACTS.choice)).toBe("Check: overruled Vizzy on 16 of 20 decisions with it, 3 of 20 before it. Your team overrules Vizzy on more decisions since.");
    expect(introGoBackTitle("work_decision", 2, read())).toBe("Decisions: your team overrules Vizzy on more decisions since version 2");
    expect(introGoBackDetail(read(), 1, 0, WORK_DECISION_FACTS.drafts, WORK_DECISION_FACTS.unused, WORK_DECISION_FACTS.choice)).toBe(
      "Overruled Vizzy on 16 of 20 decisions with version 1, against 3 of 20 before it. Go back to drafting decisions without learned rules?",
    );
  });

  it("send Go back cards to the card on Work's Tasks page", () => {
    expect(WORK_DECISION_FACTS.href).toBe("/admin/work#learned-decisions");
  });
});
