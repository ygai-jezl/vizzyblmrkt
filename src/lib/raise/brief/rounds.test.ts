import { describe, expect, it } from "vitest";
import { BRIEF_ROUNDS, type BriefRound } from "@/lib/types/raiseBrief";
import { verdictOf } from "./phrases";
import { ROUND_LABEL } from "./labels";
import { readRounds } from "./rounds";

/** The rounds that fit, in order. */
const fits = (value: string) => BRIEF_ROUNDS.filter((r) => verdictOf(readRounds(value), [r]) === "fits");

describe("the rounds a firm backs, in a list's words", () => {
  it("reads each round's own word", () => {
    for (const r of BRIEF_ROUNDS) expect([r, fits(ROUND_LABEL[r])]).toEqual([r, [r]]);
  });

  it.each<[string, BriefRound[]]>([
    ["Pre-seed, Seed", ["pre_seed", "seed"]],
    ["Preseed", ["pre_seed"]],
    ["pre seed / seed", ["pre_seed", "seed"]],
    ["seed-stage companies", ["seed"]],
    ["Seed to Series B", ["seed", "series_a", "later"]],
    ["Seed - Series A", ["seed", "series_a"]],
    ["Seed+", ["seed", "series_a", "later"]],
    ["Series A+", ["series_a", "later"]],
    ["Series A onwards", ["series_a", "later"]],
    ["Up to Series A", ["pre_seed", "seed", "series_a"]],
    ["Series A-C", ["series_a", "later"]],
    ["Seed, A, B", ["seed", "series_a", "later"]],
    ["Pre-Series A", ["seed", "series_a"]],
    ["Early stage", ["pre_seed", "seed", "series_a"]],
    ["Growth", ["later"]],
    ["Angel", ["pre_seed", "seed"]],
    ["1. Idea or Patent; 2. Prototype", ["pre_seed"]],
    ["Early Revenue, Scaling", ["seed", "series_a", "later"]],
    ["Stage agnostic", [...BRIEF_ROUNDS]],
    ["Any", [...BRIEF_ROUNDS]],
    ["Inception to IPO", [...BRIEF_ROUNDS]],
    ["SeriesA", ["series_a"]],
    ["F&F, Angel", ["pre_seed", "seed"]],
    ["A-C", ["series_a", "later"]],
    ["Series A, B and C", ["series_a", "later"]],
    ["Seed (SEIS)", ["seed"]],
    ["Seed II", ["seed"]],
    ["Seed but not pre-seed", ["seed"]],
    ["Seed. Won't do pre-seed", ["seed"]],
    ["Early VC", ["pre_seed", "seed", "series_a"]],
    ["Later stage VC", ["later"]],
    ["Post-MVP", ["pre_seed", "seed"]],
    ["Pre-seed, Seed, no revenue needed", ["pre_seed", "seed"]],
    // Rounds in a bracket say what the word before them means, and so do words after a round.
    ["Early stage (Seed, Series A)", ["seed", "series_a"]],
    ["Series A (post revenue)", ["series_a"]],
  ])("reads %s", (value, rounds) => {
    expect(fits(value)).toEqual(rounds);
  });

  it("rules a round out only when every word could be read", () => {
    expect(verdictOf(readRounds("Seed, Series A"), ["pre_seed"])).toBe("out");
    expect(verdictOf(readRounds("Seed, Convertible Note"), ["pre_seed"])).toBe("unknown");
    expect(verdictOf(readRounds("Seed, no pre-seed"), ["pre_seed"])).toBe("out");
    for (const none of ["", "-", "Venture", "Convertible Note"]) expect([none, verdictOf(readRounds(none), ["seed"])]).toEqual([none, "unknown"]);
  });

  it("shows the round's own word when it is named, and the list's when it says it another way", () => {
    expect(readRounds("preseed").yes.get("pre_seed")).toBe("Pre-seed");
    expect(readRounds("Idea or Patent").yes.get("pre_seed")).toBe("Idea or Patent");
  });

  it("shows the round's own word wherever the list says it", () => {
    expect(readRounds("Idea, Pre-seed").yes.get("pre_seed")).toBe("Pre-seed");
    expect(readRounds("Pre-seed, Idea").yes.get("pre_seed")).toBe("Pre-seed");
    expect([...readRounds("Early stage, Seed").yes]).toEqual([["pre_seed", "Early stage"], ["seed", "Seed"], ["series_a", "Early stage"]]);
    // A range is shown as the list has it, and so is a later round, which has many names.
    expect(readRounds("Seed to Series B").yes.get("series_a")).toBe("Seed to Series B");
    expect(readRounds("Seed, Series B").yes.get("later")).toBe("Series B");
  });
});

describe("whether a firm backs an idea", () => {
  it.each([
    ["Idea or Patent, Prototype", "fits"],
    ["Idea, Scaling", "fits"],
    ["Pre-revenue", "fits"],
    ["Early Revenue, Scaling", "out"],
    ["Seed, Series A (no pre-revenue)", "out"],
    // A round's name says nothing about having customers.
    ["Pre-seed, Seed", "unknown"],
    ["Early Revenue, any stage", "unknown"],
    ["", "unknown"],
  ])("reads %s as %s", (value, idea) => {
    expect(readRounds(value).idea).toBe(idea);
  });
});
