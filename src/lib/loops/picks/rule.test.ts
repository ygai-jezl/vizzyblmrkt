import { describe, expect, it } from "vitest";
import type { LinePick } from "@/lib/types/loopPicks";
import { LOOP_RULES } from "../registry";
import { habitOf, linesTurnedDown, staysAway } from "./rule";

// The counting learner (ADR-0054). Each choice is written as its option and its day in December 2026.

/** "b1 b2 a3": b on the 1st, b on the 2nd, a on the 3rd, oldest first as they are kept. */
const choices = (text: string) =>
  text
    .split(" ")
    .filter(Boolean)
    .map((c) => ({ picked: c[0]!, on: `2026-12-${c.slice(1).padStart(2, "0")}` }));

describe("what a team keeps choosing", () => {
  it("says nothing before 5 choices, for one picked on fewer than 3 days, or when fewer than 4 of them agree", () => {
    expect(habitOf([])).toBeNull();
    expect(habitOf(choices("b1 b2 b3 b4"))).toBeNull();
    expect(habitOf(choices("b1 b1 b1 b2 b2"))).toBeNull();
    expect(habitOf(choices("b1 b2 b3 a4 a5"))).toBeNull();
    expect(habitOf(choices("b1 b2 a3 a4 c5"))).toBeNull();
  });

  it("names the option 4 or 5 of the last 5 agree on, with the count", () => {
    expect(habitOf(choices("b1 b2 a3 b4 b5"))).toEqual({ picked: "b", times: 4, of: 5 });
    expect(habitOf(choices("b1 b1 b2 b2 b3"))).toEqual({ picked: "b", times: 5, of: 5 });
    // One that says nothing here is one of the last all the same, and never something they agree on.
    const some = (text: string) => choices(text).map((c) => ({ ...c, picked: c.picked === "x" ? null : c.picked }));
    expect(habitOf(some("b1 b2 x3 b4 b5"))).toEqual({ picked: "b", times: 4, of: 5 });
    expect(habitOf(some("b1 x2 x3 b4 b5"))).toBeNull();
    expect(habitOf(some("x1 x2 x3 x4 x5"))).toBeNull();
    // Older choices don't count either way.
    expect(habitOf(choices("a1 a2 a3 a4 a5 b6 b7 b8 b9 b10"))).toEqual({ picked: "b", times: 5, of: 5 });
  });

  it("changes back the same way: it stops as they stop picking it, and moves once the new one has its own 4 of 5 on 3 days", () => {
    const b = "b1 b2 b3 b4 b5";
    expect(habitOf(choices(`${b} a6`))).toEqual({ picked: "b", times: 4, of: 5 });
    expect(habitOf(choices(`${b} a6 a7`))).toBeNull();
    expect(habitOf(choices(`${b} a6 a7 a8`))).toBeNull();
    expect(habitOf(choices(`${b} a6 a7 a8 a9`))).toEqual({ picked: "a", times: 4, of: 5 });
  });

  it("lets one afternoon end a suggestion, and start one only for an option picked on earlier days too", () => {
    const b = "b1 b2 b3 b4 b5";
    expect(habitOf(choices(`${b} a9 a9`))).toBeNull();
    expect(habitOf(choices(`${b} a9 a9 a9 a9 a9 a9`))).toBeNull();
    // Two more days of the same, and it is one. So is what they went back to.
    expect(habitOf(choices(`${b} a9 a9 a9 a10 a11`))).toEqual({ picked: "a", times: 5, of: 5 });
    expect(habitOf(choices("b1 b2 a3 a4 a5 a6 a7 b10 b10 b10 b10"))).toEqual({ picked: "b", times: 4, of: 5 });
  });

  it("counts the days over every choice kept, so picking in batches teaches it and saying yes in one afternoon never ends it", () => {
    // Five in each Monday's sitting: nothing after two, a habit from the third.
    const week = (d: number) => Array.from({ length: 5 }, () => `b${d}`).join(" ");
    expect(habitOf(choices(`${week(1)} ${week(8)}`))).toBeNull();
    expect(habitOf(choices(`${week(1)} ${week(8)} b15`))).toEqual({ picked: "b", times: 5, of: 5 });
    expect(habitOf(choices(`${week(1)} ${week(8)} ${week(15)}`))).toEqual({ picked: "b", times: 5, of: 5 });
    // The suggestion taken five times in one afternoon: still what they pick.
    expect(habitOf(choices("b1 b2 b3 b4 b5 b9 b9 b9 b9 b9"))).toEqual({ picked: "b", times: 5, of: 5 });
    // The days are that option's own: others in between lend it none.
    expect(habitOf(choices("a1 a2 a3 b9 b9 b9 b9 b10"))).toBeNull();
  });
});

describe("an email whose AI lines keep being turned down", () => {
  const lines = (text: string) => [...text].map((c) => ({ picked: ({ k: "kept", e: "edited", w: "swapped", s: "skipped" } as Record<string, LinePick>)[c]! }));

  it("says so from 8 of the last 10 swapped or skipped, and not at 7 or before there are 10", () => {
    expect(linesTurnedDown(lines("kkewsswsww"))).toBeNull();
    expect(linesTurnedDown(lines("kewsswswws"))).toEqual({ down: 8, of: 10 });
    expect(linesTurnedDown(lines("ssssssssss"))).toEqual({ down: 10, of: 10 });
    expect(linesTurnedDown(lines("sssssssss"))).toBeNull();
    expect(linesTurnedDown([])).toBeNull();
  });

  it("reads the newest 10 only", () => {
    expect(linesTurnedDown(lines("ssssssssss" + "kkk"))).toBeNull();
    expect(linesTurnedDown(lines("kkk" + "ssssssssss"))).toEqual({ down: 10, of: 10 });
  });
});

describe("a suggestion a person said no to", () => {
  const on = (d: string) => new Date(`${d}T09:30:00Z`);

  it("stays away 30 days, then may come back", () => {
    expect(staysAway("2026-12-01", on("2026-12-01"))).toBe(true);
    expect(staysAway("2026-12-01", on("2026-12-30"))).toBe(true);
    expect(staysAway("2026-12-01", on("2026-12-31"))).toBe(false);
    expect(staysAway(null, on("2026-12-01"))).toBe(false);
  });

  it("holds nothing back on a day it can't read, or one still to come", () => {
    expect(staysAway("soon", on("2026-12-01"))).toBe(false);
    expect(staysAway("2026-12-02", on("2026-12-01"))).toBe(false);
  });
});

it("keeps enough choices for every count that reads them", () => {
  // As many as are read, on each of the days asked for, so a team that makes them all in one sitting still shows its days.
  expect(LOOP_RULES.picksKept).toBeGreaterThanOrEqual(LOOP_RULES.picksFloor.picks * LOOP_RULES.picksFloor.days);
  expect(LOOP_RULES.picksKept).toBeGreaterThanOrEqual(LOOP_RULES.linesTurnedDown.of);
  // More than half, so two options can never both be what a team keeps choosing.
  expect(LOOP_RULES.picksFloor.same * 2).toBeGreaterThan(LOOP_RULES.picksFloor.picks);
});
