import { describe, expect, it } from "vitest";
import { SCRIPT_BANDS, scriptChecks, scriptText, scriptView } from "./scriptView";
import { NOW, block, slide } from "./testing/fixtures";
import type { DeckAudience, PitchScript, Slide } from "./types";
import { SCRIPT_WORDS } from "./words";

/** Pitch scripts (RAISE_SCRIPTS_ENABLED): a script as its page shows it, its checks and its plain text. */

const signups = block({ id: "mb_signups1", meaning: "waitlistPeople", display: "1,240", value: 1240, noun: "people", name: "People on your launches", periodWords: "10 weeks to 26 Nov" });

const slides: Slide[] = [
  slide({ id: "sl_problem1", section: "problem", headline: "Stock day takes a whole Sunday" }),
  slide({ id: "sl_traction", section: "traction", layout: "big_number", headline: "{{mb_signups1}} people joined", blocks: [signups] }),
  slide({ id: "sl_ask00001", section: "ask", headline: "We are raising $500,000" }),
];

const deck = (over: Partial<{ version: number; audience: DeckAudience; language: string; slides: Slide[] }> = {}) => ({ version: 4, audience: "investor" as const, slides, ...over });

/** Sentences of about ten words, so a script's length is easy to set. */
const filler = (n: number) => Array.from({ length: n }, () => "Owners count stock by hand every week and lose a day.").join(" ");

const script = (over: Partial<PitchScript> = {}): PitchScript => ({
  minutes: 1,
  fromVersion: 4,
  parts: [
    { key: "hook", text: "Small shops lose a whole Sunday to counting stock.", slideIds: ["sl_problem1"] },
    { key: "proof", text: "{{mb_signups1}} people joined in 10 weeks, without a paid ad.", slideIds: ["sl_traction", "sl_problem1"] },
    { key: "ask", text: "We are raising $500,000 to reach 1,000 shops.", slideIds: ["sl_ask00001", "sl_gone0001"] },
  ],
  blocks: [signups],
  words: 140,
  at: NOW.toISOString(),
  by: "vizzy",
  ...over,
});

describe("a script as its page shows it", () => {
  it("labels each part and names the slides it came from as they stand now", () => {
    const v = scriptView(script(), deck(), "Vizzy");
    expect(v.parts.map((p) => p.label)).toEqual(["Hook", "Proof", "The ask"]);
    expect(v.parts[0]!.from).toBe("From slide 1 · Problem");
    expect(v.parts[1]!.from).toBe("From slides 2 · Traction and 1 · Problem");
    // A slide taken out of the deck since is left out of the line.
    expect(v.parts[2]!.from).toBe("From slide 3 · The ask");
    expect(v.parts[1]!.text).toContain("{{mb_signups1}}");
    expect(v.blocks).toEqual([signups]);
    expect(v.by).toBe("Vizzy");
  });

  it("says one person when its number is 1, on the page and in the copied text", () => {
    const one = { ...signups, display: "1", value: 1 };
    const v = scriptView(script({ blocks: [one] }), deck(), "Vizzy");
    expect(v.parts[1]!.text).toBe("{{mb_signups1}} person joined in 10 weeks, without a paid ad.");
    expect(scriptText(v)).toContain("1 person joined in 10 weeks");
  });

  it("says nothing about slides when none of them are left", () => {
    const v = scriptView(script({ parts: [{ key: "hook", text: "A hook.", slideIds: ["sl_gone0001"] }] }), deck(), "You");
    expect(v.parts[0]!.from).toBe("");
  });

  it("times each part and the whole from its words", () => {
    const v = scriptView(script({ words: 150 }), deck(), "Vizzy");
    expect(v.seconds).toBe(60);
    expect(v.parts.every((p) => p.seconds > 0)).toBe(true);
  });

  it("is stale once the deck has a newer version, and only then", () => {
    expect(scriptView(script(), deck(), "Vizzy").stale).toBe(false);
    const v = scriptView(script(), deck({ version: 6 }), "Vizzy");
    expect(v.stale).toBe(true);
    expect(SCRIPT_WORDS.stale(v.fromVersion, 6)).toBe("Written from version 4. The deck is now at version 6.");
  });

  it("carries how many sentences code took out, none when it took none", () => {
    expect(scriptView(script({ leftOut: 2 }), deck(), "Vizzy").leftOut).toBe(2);
    expect(scriptView(script(), deck(), "Vizzy").leftOut).toBe(0);
  });
});

describe("a script's checks", () => {
  it("passes a script in its band with nothing to say", () => {
    expect(scriptChecks(script(), deck(), 140)).toEqual([]);
  });

  it("says when a script is short or long for its length", () => {
    expect(scriptChecks(script(), deck(), 90)).toEqual([SCRIPT_WORDS.checks.short(90, SCRIPT_BANDS[1].min, 1)]);
    expect(scriptChecks(script({ minutes: 3 }), deck(), 520)).toEqual([SCRIPT_WORDS.checks.long(520, SCRIPT_BANDS[3].max, 3)]);
    expect(scriptChecks(script({ minutes: 3 }), deck(), 430)).toEqual([]);
  });

  it("says when words claim more than the number, as a script", () => {
    const s = script({ parts: [{ key: "proof", text: "{{mb_signups1}} customers love it and growth is exploding.", slideIds: ["sl_traction"] }] });
    const checks = scriptChecks(s, deck(), 140);
    expect(checks.length).toBeGreaterThan(0);
    expect(checks.every((c) => !c.includes("This slide"))).toBe(true);
    expect(checks[0]).toMatch(/^This script says/);
  });

  it("checks each part against the numbers it names, as a deck checks each slide", () => {
    const s = script({
      parts: [
        { key: "hook", text: "Small teams lose a day a week to busywork.", slideIds: [] },
        { key: "proof", text: "{{mb_signups1}} people joined in 10 weeks.", slideIds: [] },
      ],
    });
    expect(scriptChecks(s, deck(), 140)).toEqual([]);
  });

  it("names terms only in an investor deck", () => {
    const s = script({ parts: [{ key: "ask", text: "We are raising at a $5,000,000 valuation.", slideIds: [] }], blocks: [] });
    expect(scriptChecks(s, deck(), 140)).toContain(SCRIPT_WORDS.checks.terms);
    expect(scriptChecks(s, deck({ audience: "lender" }), 140)).not.toContain(SCRIPT_WORDS.checks.terms);
  });

  it("keeps house style: dashes and stock phrases", () => {
    const dash = script({ parts: [{ key: "hook", text: "Shops lose a day \u2014 every week.", slideIds: [] }], blocks: [] });
    const said = scriptChecks(dash, deck(), 140);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^Dashes or stock phrases: ".*\u2014.*"/);
    const tell = script({ parts: [{ key: "hook", text: "In today's world shops lose a day.", slideIds: [] }], blocks: [] });
    expect(scriptChecks(tell, deck(), 140)[0]).toMatch(/^Dashes or stock phrases/);
  });

  it("leaves a spaced dash alone where it is grammar", () => {
    const s = script({ parts: [{ key: "hook", text: "Магазин - это склад.", slideIds: [] }], blocks: [] });
    expect(scriptChecks(s, deck({ language: "ru" }), 140)).toEqual([]);
  });

  it("checks claims and terms in English only, and says when figures can't be read", () => {
    const s = script({ parts: [{ key: "ask", text: "Nous levons des fonds, valuation comprise.", slideIds: [] }], blocks: [] });
    expect(scriptChecks(s, deck({ language: "fr" }), 140)).toEqual([]);
    const th = scriptChecks(script({ blocks: [], parts: [{ key: "hook", text: "ร้านค้าเสียเวลาหนึ่งวัน", slideIds: [] }] }), deck({ language: "th" }), 140);
    expect(th).toEqual([SCRIPT_WORDS.checks.figuresUnread("Thai")]);
  });

  it("measures a long script by the words it was given", () => {
    const s = script({ parts: [{ key: "hook", text: filler(20), slideIds: [] }], blocks: [] });
    expect(scriptChecks(s, deck(), 200)).toEqual([SCRIPT_WORDS.checks.long(200, 160, 1)]);
  });
});

describe("the script as plain words", () => {
  it("fills in the numbers and puts a blank line between parts", () => {
    const text = scriptText(scriptView(script(), deck(), "Vizzy"));
    expect(text).toBe(
      ["Small shops lose a whole Sunday to counting stock.", "1,240 people joined in 10 weeks, without a paid ad.", "We are raising $500,000 to reach 1,000 shops."].join("\n\n"),
    );
    expect(text).not.toContain("{{");
  });
});
