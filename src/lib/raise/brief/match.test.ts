import { describe, expect, it } from "vitest";
import { sortFirms, type Checks, type FilterKey, type Judged } from "./match";
import type { Verdict } from "./phrases";

/** A firm by its answers, one letter each for round, sector, country, cheque and idea: f fits, o is ruled out, "-" isn't known. */
function firm(name: string, answers: string, over: Partial<Judged> = {}): Judged {
  const VERDICT: Record<string, Verdict> = { f: "fits", o: "out", "-": "unknown" };
  const checks = Object.fromEntries((["round", "sector", "country", "cheque", "idea"] as const).map((k, i) => [k, { verdict: VERDICT[answers[i] ?? "-"]!, says: null }])) as Checks;
  return { name, checks, written: false, addedAt: "2027-01-04T09:00:00.000Z", ...over };
}
const names = (firms: readonly Judged[]) => firms.map((f) => f.name);
const without = (...keys: FilterKey[]) => new Set<FilterKey>(keys);

describe("which firms fit", () => {
  it("takes a firm whose round or sector fits, unless anything rules it out", () => {
    const r = sortFirms([firm("Both", "ff"), firm("Round", "f-"), firm("Sector", "-f"), firm("Round but not sector", "fo"), firm("Dear", "ff-o"), firm("Only the country", "--f"), firm("Silent", "---")]);
    expect(names(r.matches)).toEqual(["Both", "Round", "Sector"]);
    expect(names(r.out)).toEqual(["Dear", "Round but not sector"]);
    expect(names(r.unsaid)).toEqual(["Only the country", "Silent"]);
    expect(r).toMatchObject({ silent: false, written: [], without: null });
  });

  it("puts firms whose list answers more first, then the newest, then by name", () => {
    const r = sortFirms([firm("Older", "ff", { addedAt: "2026-12-01T00:00:00.000Z" }), firm("Undated", "ff", { addedAt: null }), firm("B newest", "ff"), firm("A newest", "ff"), firm("Says most", "fff", { addedAt: "2026-01-01T00:00:00.000Z" }), firm("Says least", "f")]);
    expect(names(r.matches)).toEqual(["Says most", "A newest", "B newest", "Older", "Undated", "Says least"]);
  });

  it("keeps those already written to off the matches", () => {
    const r = sortFirms([firm("New", "ff"), firm("Met", "ff", { written: true }), firm("Passed, and wrong", "fo", { written: true })]);
    expect([names(r.matches), names(r.written), names(r.out)]).toEqual([["New"], ["Met"], ["Passed, and wrong"]]);
  });

  it("holds every firm once, so the counts add up", () => {
    const firms = ["ff", "f-", "-f", "oo", "of", "---", "--f", "f--o", "-f-ff"].flatMap((a, i) => [firm(`${i}a`, a), firm(`${i}b`, a, { written: true })]);
    for (const left of [without(), without("round"), without("round", "sector"), without("round", "sector", "country", "cheque", "idea")]) {
      const r = sortFirms(firms, left);
      expect(names([...r.matches, ...r.written, ...r.unsaid, ...r.out]).sort()).toEqual(names(firms).sort());
    }
  });
});

describe("leaving a filter out", () => {
  const firms = [firm("A", "fof"), firm("B", "ffo"), firm("C", "--f"), firm("D", "f")];

  it("counts it neither way", () => {
    expect(names(sortFirms(firms).matches)).toEqual(["D"]);
    expect(names(sortFirms(firms, without("sector")).matches)).toEqual(["A", "D"]);
    expect(names(sortFirms(firms, without("country")).matches)).toEqual(["B", "D"]);
  });

  it("takes any of the others with round and sector both left out, and every firm with nothing left in", () => {
    const r = sortFirms(firms, without("round", "sector"));
    expect([names(r.matches), names(r.unsaid), names(r.out)]).toEqual([["A", "C"], ["D"], ["B"]]);
    expect(names(sortFirms(firms, without("round", "sector", "country")).matches)).toEqual(["A", "B", "C", "D"]);
  });

  it("still shows it, so it can be put back", () => {
    expect(sortFirms(firms, without("sector")).shown).toEqual(["round", "sector", "country"]);
  });
});

describe("a filter no list can answer", () => {
  it("isn't shown", () => {
    expect(sortFirms([firm("A", "f"), firm("B", "-o")]).shown).toEqual(["round", "sector"]);
    expect(sortFirms([]).shown).toEqual([]);
  });

  it("when that is both the round and the sector, nothing matches and it says so", () => {
    const r = sortFirms([firm("A", "--ff"), firm("B", "--of")]);
    expect(r).toMatchObject({ silent: true, matches: [], written: [], out: [], without: null, shown: ["country", "cheque"] });
    expect(names(r.unsaid)).toEqual(["A", "B"]);
    expect(sortFirms([]).silent).toBe(false);
  });
});

describe("when nothing fits", () => {
  it("names the filter to leave out that lets the most fit, and how many", () => {
    const r = sortFirms([firm("A", "fo"), firm("B", "fo"), firm("C", "f-o"), firm("D", "oo")]);
    expect(r.matches).toEqual([]);
    expect(r.without).toEqual({ filter: "sector", fit: 2 });
  });

  it("counts only firms nobody has written to", () => {
    expect(sortFirms([firm("A", "fo", { written: true }), firm("B", "f-o")]).without).toEqual({ filter: "country", fit: 1 });
  });

  it("names the least telling of two that let as many fit", () => {
    expect(sortFirms([firm("A", "fo"), firm("B", "f--o")]).without).toEqual({ filter: "cheque", fit: 1 });
  });

  it("names none when none helps by itself, when only one is in use, or when every firm that fits was written to", () => {
    expect(sortFirms([firm("A", "oo")]).without).toBeNull();
    expect(sortFirms([firm("A", "o")]).without).toBeNull();
    expect(sortFirms([firm("A", "ff", { written: true }), firm("B", "fo")]).without).toBeNull();
  });
});
