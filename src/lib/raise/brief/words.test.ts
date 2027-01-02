import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { PASTE_LIMITS } from "@/lib/crm/paste/parse";
import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import type { FirmLine } from "./read";
import type { Checks, FilterKey } from "./match";
import { ALL_BRIEF_STRINGS, allWritten, BRIEF_WORDS, chipWords, filterLabel, firmLine, inOtherWords, inPeople, listLines, matchLine, noneFit, restLine, savedLine, silentLine, startedFrom } from "./words";

/** The words Find investors shows, each as the plan's own page has it. Every name is made up. */

const REFILLS: RaiseBriefAnswers = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "idea" };
const UK = "United Kingdom";
const NOON = (day: string) => `${day}T12:00:00.000Z`;
const NOW = new Date(NOON("2027-02-01"));
const line = (over: Partial<Pick<FirmLine, "kind" | "where" | "from" | "addedAt">>) => firmLine({ kind: null, where: null, from: null, addedAt: null, ...over }, NOW);

describe("what the brand is raising", () => {
  it("is one line, with an ordinary business's words too", () => {
    expect(savedLine(REFILLS, UK)).toBe("Pre-seed, £250,000 · Home · United Kingdom · still an idea");
    expect(savedLine({ round: "seed", amount: 2_500_000, currency: "INR", sectors: ["health", "food_drink"], country: "IN", stage: "running" }, "India")).toBe("Seed, ₹25,00,000 · Health, Food and drink · India · up and running");
  });

  it("names each filter by its own answer", () => {
    const label = (key: Parameters<typeof filterLabel>[0]) => filterLabel(key, { ...REFILLS, sectors: ["home", "clothes", "pets"] }, UK);
    expect([label("round"), label("sector"), label("country"), label("cheque"), label("idea")]).toEqual(["Pre-seed", "Home, Clothes or Pets", UK, "Cheques that suit £250,000", "Backs ideas"]);
  });
});

it("says how many rows a paste takes, as the paste itself does", () => expect(BRIEF_WORDS.pasteWay).toContain(`${PASTE_LIMITS.rows} rows`));

describe("how many fit", () => {
  it("counts one as one", () => {
    expect([matchLine(2), matchLine(1), matchLine(1_204)]).toEqual(["2 match", "1 matches", "1,204 match"]);
    expect(allWritten(4)).toBe("You've written to all 4 that fit.");
    expect(allWritten(1)).toBe("You've written to the only one that fits.");
  });

  it("names the one filter to leave out, or says what else to do", () => {
    expect(noneFit(24, { filter: "sector", fit: 6 }, REFILLS, UK)).toBe("None of your 24 firms fit all of this. Without Home, 6 do.");
    expect(noneFit(24, { filter: "country", fit: 1 }, REFILLS, UK)).toBe("None of your 24 firms fit all of this. Without the United Kingdom, 1 does.");
    expect(noneFit(1, { filter: "cheque", fit: 1 }, REFILLS, UK)).toBe("Your one firm doesn't fit all of this. Without the cheque size, it does.");
    expect(noneFit(24, null, REFILLS, UK)).toBe("None of your 24 firms fit all of this. Leave a filter out, or add more investors.");
  });

  it("says what a list leaves out, and what to do when it has words that don't tell", () => {
    expect(silentLine(24, false)).toBe("These 24 firms don't say which rounds or sectors they back. Paste them with their web addresses and Stage, Sector and Country columns. Nothing already there changes.");
    expect(silentLine(1, false)).toBe("This firm doesn't say which rounds or sectors it backs. Paste it with its web address and Stage, Sector and Country columns. Nothing already there changes.");
    // Pasting again never changes a value, so that wouldn't help here.
    expect(silentLine(24, true)).toBe("YouGrow can't tell which rounds or sectors these 24 firms back. On each firm's page in Companies, use words such as Pre-seed, Health or Home.");
    expect(silentLine(1, true)).toBe("YouGrow can't tell which rounds or sectors this firm backs. On its page in Companies, use words such as Pre-seed, Health or Home.");
  });

  it("counts the rest by the filters in use, and leaves out what is none", () => {
    expect(restLine({ out: 15, unsaid: 7, unread: 0 }, ["round", "sector", "country"])).toBe("15 don't fit. 7 don't say which rounds or sectors they back.");
    expect(restLine({ out: 1, unsaid: 2, unread: 1 }, ["round"])).toBe("1 doesn't fit. 1 doesn't say which rounds it backs. From the words on your lists, YouGrow can't tell if 1 other fits.");
    expect(restLine({ out: 0, unsaid: 5, unread: 3 }, ["sector", "cheque"])).toBe("2 don't say which sectors they back. From the words on your lists, YouGrow can't tell if 3 others fit.");
    expect(restLine({ out: 0, unsaid: 3, unread: 0 }, ["country"])).toBe("3 don't say enough to tell.");
    expect(restLine({ out: 0, unsaid: 0, unread: 0 }, ["round"])).toBe("");
  });

  it("goes by the filters that decide: the round and the sector, or the others with both left out", () => {
    const [nothing, unread, fits] = [{ verdict: "unknown", says: null }, { verdict: "unknown", says: "Says Femcare" }, { verdict: "fits", says: "Pre-seed" }] as const;
    expect(inOtherWords({ checks: { round: nothing, sector: unread } }, ["round", "sector"])).toBe(true);
    expect(inOtherWords({ checks: { round: nothing, sector: unread } }, ["round"])).toBe(false);
    expect(inOtherWords({ checks: {} }, ["round", "sector"])).toBe(false);
    const f = (checks: Checks) => ({ checks });
    const lines = (over: Partial<Parameters<typeof listLines>[0]>, on: FilterKey[]) => listLines({ shown: on, silent: false, matches: [], written: [], unsaid: [], out: [], without: null, ...over }, REFILLS, UK, on);
    const unsaid = [f({ round: nothing, sector: unread, country: nothing }), f({ round: nothing, sector: nothing, country: { verdict: "unknown", says: "Based in Kenya" } })];
    expect(lines({ matches: [f({ round: fits })], unsaid }, ["round", "sector", "country"])).toEqual({ said: "1 matches", rest: "1 doesn't say which rounds or sectors it backs. From the words on your lists, YouGrow can't tell if 1 other fits." });
    // Its sector says nothing about a page with only the country in use.
    expect(lines({ matches: [f({ country: fits })], unsaid }, ["country"]).rest).toBe("1 doesn't say enough to tell. From the words on your lists, YouGrow can't tell if 1 other fits.");
    expect(lines({ silent: true, unsaid }, []).said).toBe(silentLine(2, true));
    expect(lines({ silent: true, unsaid: unsaid.slice(1) }, []).said).toBe(silentLine(1, false));
    expect(lines({ silent: true, unsaid: [...unsaid, ...unsaid.slice(1), ...unsaid.slice(1)] }, []).said).toBe(silentLine(4, false));
  });
});

describe("a firm's line", () => {
  it("says what it is, where, and where it came from", () => {
    const pasted = { from: { via: "paste", source: "An event list" }, addedAt: NOON("2027-01-04") } as const;
    expect(line({ kind: "VC", where: "Leeds", ...pasted })).toBe("a fund in Leeds · from an event list, 4 Jan");
    expect(line({ kind: "Angel network", where: "UK", ...pasted, addedAt: NOON("2026-11-20") })).toBe("an angel group in the UK · from an event list, 20 Nov 2026");
    expect(line({ kind: "Corporate VC", where: "Austin, TX" })).toBe("Corporate VC in Austin, TX");
    expect(line({ where: "Netherlands", addedAt: NOON("2027-01-04") })).toBe("in the Netherlands · added 4 Jan");
    expect(line({ kind: "Accelerator", where: "Global" })).toBe("an accelerator");
    expect([line({ kind: "Angel", where: "-" }), line({ kind: "Angel", where: "東京" })]).toEqual(["an angel", "an angel in 東京"]);
    expect(line({})).toBe("");
  });

  it("reads the kinds lists use, and leaves any other as the list has it", () => {
    const kinds = { "Venture Capital": "a fund", "Micro-VC": "a fund", "Venture fund": "a fund", "Angel syndicate": "an angel group", "Business Angels": "an angel", "Family Office": "a family office", Incubator: "an incubator", PE: "a private equity firm", "Private Equity Fund": "a private equity firm" };
    for (const [kind, words] of Object.entries(kinds)) expect([kind, line({ kind })]).toEqual([kind, words]);
    for (const kind of ["VC, Angel", "Growth equity", "Angel-led fund of funds", "Fonds d'investissement"]) expect(line({ kind })).toBe(kind);
  });

  it("keeps a name's own capital, and a tool's day as the tool gave it", () => {
    const from = (via: NonNullable<FirmLine["from"]>["via"], source: string | null) => line({ from: { via, source }, addedAt: NOON("2027-01-04") });
    expect(from("paste", "The London Angels page")).toBe("from the London Angels page, 4 Jan");
    expect(from("paste", "Anna's sheet")).toBe("from Anna's sheet, 4 Jan");
    expect(from("paste", null)).toBe("from a pasted list, 4 Jan");
    expect(from("tool", "Fund Finder on 24 Dec 2026")).toBe("from Fund Finder on 24 Dec 2026");
    expect([from("form", null), from("palette", null), from("vizzy", null)]).toEqual(Array(3).fill("added by hand, 4 Jan"));
  });

  it("says what isn't known beside a filter in use, and never that a firm might not back ideas", () => {
    expect(chipWords("cheque", { verdict: "unknown", says: null }, true)).toBe("Cheque not known");
    expect(chipWords("cheque", { verdict: "unknown", says: null }, false)).toBeNull();
    expect(chipWords("cheque", { verdict: "unknown", says: "$250,000" }, false)).toBe("$250,000");
    expect(chipWords("sector", { verdict: "unknown", says: "Says Femcare" }, true)).toBe("Says Femcare");
    expect(chipWords("idea", { verdict: "unknown", says: null }, true)).toBeNull();
    expect(chipWords("idea", { verdict: "out", says: "Wants sales first" }, true)).toBe("Wants sales first");
  });

  it("names who is there and not on the board", () => {
    expect(inPeople(["Jo Example"], 0)).toBe("Jo Example is in People, but not on the board.");
    expect(inPeople(["Jo Example", "Sam Sample", "Ana Example"], 1)).toBe("Jo Example, Sam Sample, Ana Example and 1 more are in People, but not on the board.");
  });
});

describe("a connected tool's search", () => {
  it("says which filters the answers filled in, and which sector the tool has no word for", () => {
    expect(startedFrom(["Seed", "Health", UK], null)).toBe("Seed, Health and United Kingdom come from What you're raising.");
    expect(startedFrom(["Seed"], { tool: "Fund Finder", sectors: ["Home"] })).toBe("Seed comes from What you're raising. Fund Finder has no sector called Home, so pick the nearest or leave it at any.");
    expect(startedFrom([], null)).toBe("");
  });
});

it("keeps to the house style", () => {
  for (const s of ALL_BRIEF_STRINGS) expect({ s, dashes: dashesIn(s), tells: aiTellsIn(s) }).toEqual({ s, dashes: [], tells: [] });
});
