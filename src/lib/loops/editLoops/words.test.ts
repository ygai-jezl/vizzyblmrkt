import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { LookRead } from "@/lib/types/loopDay";
import { introCheckLine, introGoBackDetail } from "../introWords";
import { INTRO_FACTS, type ChoiceWords } from "./facts";
import { backToLine, pendingLine, seenLine, triedLine, versionLine } from "./words";

/** The words every edit loop's card shows, for a loop that reads choices beside one that reads edits (Work task 54). A made up loop: which seed packet a garden shop picks. */

const FLOOR = { pairs: 2, days: 2 };
const AT = "2027-01-12T09:00:00.000Z";
const choice: ChoiceWords = { which: "you swapped", again: "your team swaps another packet", making: "offering packets", of: "packets", did: "swapped", does: "swaps" };
const packets = { drafts: "packets", draft: "packet", choice };
const side = (before: [number, number], after: [number, number]) => ({ before: { hits: before[0], n: before[1] }, after: { hits: after[0], n: after[1] } });
const read = (over: Partial<LookRead>): LookRead => ({ call: "worse", look: 20, decidedBy: "check", check: side([3, 20], [16, 20]), guard: side([1, 20], [9, 20]), at: AT, ...over }) as LookRead;

describe("what a choice loop's card says", () => {
  it("names the choices that teach it, never drafts you changed", () => {
    expect(pendingLine(packets, 1, FLOOR)).toBe("After 2 packets you swapped, on 2 different days, Vizzy learns from them. 1 so far.");
    expect(pendingLine(packets, 2, FLOOR, true)).toBe("On its next run, Vizzy learns from the packets you swapped.");
    expect(triedLine(packets, 3)).toBe("Vizzy read the 3 packets you swapped and learned nothing from them this time. It tries again once your team swaps another packet.");
    expect(versionLine(packets, { v: 2, at: AT, changed: 3, setBy: "learned" })).toBe("Version 2, learned 12 Jan from 3 packets you swapped");
    expect(versionLine(packets, { v: 2, at: AT, changed: 1, setBy: "learned" })).toBe("Version 2, learned 12 Jan from 1 packet you swapped");
    expect(seenLine(packets, { n: 2, of: 3 })).toBe("Seen in 2 of the 3 packets it learned from");
    expect(backToLine(packets, 0, null)).toBe("Back to offering packets without learned rules.");
  });

  it("says what the team did in the check and on a Go back card", () => {
    expect(introCheckLine(read({}), "unused", choice)).toBe("Check: swapped 16 of 20 packets with it, 3 of 20 before it. Your team swaps more packets since.");
    expect(introCheckLine(read({ call: "better" }), "unused", choice)).toBe("Check: swapped 16 of 20 packets with it, 3 of 20 before it. Your team swaps fewer packets since.");
    expect(introCheckLine(read({ decidedBy: "guard" }), "unused", choice)).toBe("Check: more packets go unused since it began.");
    expect(introGoBackDetail(read({}), 2, 1, "packets", "unused", choice)).toBe("Swapped 16 of 20 packets with version 2, against 3 of 20 before it. Go back to version 1?");
    expect(introGoBackDetail(read({ decidedBy: "guard" }), 1, 0, "packets", "unused", choice)).toBe("Left unused 9 of 20 packets with version 1, against 1 of 20 before it. Go back to offering packets without learned rules?");
  });

  it("leaves a loop that reads edits as it was", () => {
    expect(pendingLine(INTRO_FACTS, 1, FLOOR)).toBe("After 2 changed intros on 2 different days, Vizzy learns from them. 1 so far.");
    expect(pendingLine(INTRO_FACTS, 2, FLOOR, true)).toBe("Vizzy learns from the intros you changed on its next run.");
    expect(triedLine(INTRO_FACTS, 3)).toBe("Vizzy read the 3 intros you changed and learned nothing from them this time. It tries again once your team changes another intro.");
    expect(versionLine(INTRO_FACTS, { v: 2, at: AT, changed: 6, setBy: "learned" })).toBe("Version 2, learned 12 Jan from 6 intros you changed");
    expect(backToLine(INTRO_FACTS, 0, null)).toBe("Back to writing intros without learned rules.");
    expect(introCheckLine(read({}))).toBe("Check: changed 16 of 20 drafts with it, 3 of 20 before it. Your team changes more drafts since.");
    expect(introGoBackDetail(read({}), 1, 0)).toBe("Changed 16 of 20 drafts with version 1, against 3 of 20 before it. Go back to writing intros without learned rules?");
  });

  it("keeps house style", () => {
    for (const line of [pendingLine(packets, 1, FLOOR), pendingLine(packets, 2, FLOOR, true), triedLine(packets, 3), introGoBackDetail(read({}), 2, 0, "packets", "unused", choice)]) {
      expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
    }
  });
});
