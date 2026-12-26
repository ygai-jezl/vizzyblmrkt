import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { LookRead } from "@/lib/types/loopDay";
import { introCheckLine, introGoBackTitle } from "../introWords";
import { ANGLE_CARD_WORDS, ANGLE_VIZZY_NOTE } from "./angleWords";
import { ANGLE_FACTS } from "./facts";
import { pendingLine, triedLine, versionLine } from "./words";

/** The angle card's words (Work task 54): house style, what it says of angles, and the anchor its Go back cards link to. */
describe("the angle card's words", () => {
  const read = (over: Partial<LookRead> = {}): LookRead =>
    ({ call: "worse", look: 20, decidedBy: "check", check: { before: { hits: 3, n: 20 }, after: { hits: 16, n: 20 } }, guard: { before: { hits: 1, n: 20 }, after: { hits: 9, n: 20 } }, at: "2027-01-12T09:00:00.000Z", ...over }) as LookRead;

  it("keep to house style", () => {
    const words = [...Object.values(ANGLE_CARD_WORDS).filter((w): w is string => typeof w === "string"), ANGLE_CARD_WORDS.forgetAsk("content_angle"), ANGLE_VIZZY_NOTE];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
  });

  it("count workflows for what teaches it, and angles in the check", () => {
    expect(pendingLine(ANGLE_FACTS, 1, { pairs: 2, days: 2 })).toBe("After 2 workflows whose angle you turned down or changed, on 2 different days, Vizzy learns from them. 1 so far.");
    expect(pendingLine(ANGLE_FACTS, 2, { pairs: 2, days: 2 }, true)).toBe("On its next run, Vizzy learns from the workflows whose angle you turned down or changed.");
    expect(triedLine(ANGLE_FACTS, 2)).toBe("Vizzy read the 2 workflows whose angle you turned down or changed and learned nothing from them this time. It tries again once your team turns down or changes another angle.");
    expect(versionLine(ANGLE_FACTS, { v: 1, at: "2027-01-12T09:00:00.000Z", changed: 2, setBy: "learned" })).toBe("Version 1, learned 12 Jan from 2 workflows whose angle you turned down or changed");
    expect(introCheckLine(read(), ANGLE_FACTS.unused, ANGLE_FACTS.choice)).toBe("Check: turned down or changed 16 of 20 angles with it, 3 of 20 before it. Your team turns down or changes more angles since.");
    expect(introGoBackTitle("content_angle", 2, read({ decidedBy: "guard" }))).toBe("Angles: more angles go unused since version 2");
  });

  it("send Go back cards to the card on Brand voice", () => {
    expect(ANGLE_FACTS.href).toBe("/admin/brand-kit/voice#learned-angles");
  });
});
