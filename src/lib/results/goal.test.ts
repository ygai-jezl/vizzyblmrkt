import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResultPick } from "@/lib/types/brandResult";
import { goalBy, goalNumber } from "./goal";
import { BOOKINGS } from "./testing/kiln";
import { oneNumberOn } from "./testing/on";

const at = "2026-10-05T09:00:00.000Z";
const BOOKED: ResultPick = { ...BOOKINGS, at };
const SIGNUPS: ResultPick = { number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow", at };
const GOAL = { text: "Fill the February classes", measure: "enquiries", measureKey: "waitlistSignups", setAt: at };

beforeEach(oneNumberOn);
afterEach(() => vi.unstubAllEnvs());

describe("how they'll know, on the quarter's goal", () => {
  it("is the brand's one number once it has picked one, and the goal's own words stay", () => {
    // What was typed named a meaning of its own: it goes with the words it came from.
    expect(goalBy(GOAL, { resultPick: BOOKED })).toEqual({ ...GOAL, measure: "Workshop bookings", measureKey: null });
    expect(GOAL.measure).toBe("enquiries");
  });

  it("is what somebody typed while nothing is picked, the record can't be read, or the switch is off", () => {
    expect([goalBy(GOAL, {}), goalBy(GOAL, null), goalBy(GOAL, undefined)]).toEqual([GOAL, GOAL, GOAL]);
    vi.stubEnv("BRAND_RESULT_ENABLED", "false");
    expect(goalBy(GOAL, { resultPick: BOOKED })).toBe(GOAL);
  });

  it("makes no goal of a number alone", () => {
    expect(goalBy(null, { resultPick: BOOKED })).toBeNull();
  });
});

describe("the number the Strategy tab shows", () => {
  it("is its name and where it comes from, none with nothing picked, and not there with the switch off", () => {
    expect([goalNumber({ resultPick: BOOKED }), goalNumber({ resultPick: SIGNUPS })]).toEqual([
      { picked: { name: "Workshop bookings", source: "From Kiln Club" } },
      { picked: { name: "Waitlist sign-ups", source: "Counted by YouGrow" } },
    ]);
    // A record that couldn't be read is never "none picked".
    expect([goalNumber({}), goalNumber(null)]).toEqual([{ picked: null }, { unread: true }]);
    vi.stubEnv("BRAND_RESULT_ENABLED", "false");
    expect([goalNumber({ resultPick: BOOKED }), goalNumber({})]).toEqual([undefined, undefined]);
  });
});
