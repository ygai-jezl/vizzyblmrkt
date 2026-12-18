import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { RELEASE_SWITCH_SOFT_LIMIT, SWITCH_LIST, type ListedSwitch } from "@/lib/switches/names";
import { switchesWeek } from "./switches";
import { RETRO_LIMITS } from "./types";

/** The weekly retro's reading of the switch list (ADR-0048). */

const house = (w: string) => [...dashesIn(w), ...aiTellsIn(w)];
const sw = (name: string, kind: ListedSwitch["kind"], review?: string): ListedSwitch => ({
  name,
  group: "Test",
  added: "2026-10-01",
  kind,
  ...(review ? { review } : {}),
  what: "A switch for the test.",
});

describe("the switch list's week", () => {
  it("says nothing while no release switch is past its review date and the list is under the soft limit", () => {
    const list = [sw("A_ENABLED", "release", "2027-01-15"), sw("B_ENABLED", "capability"), sw("C_ENABLED", "ops")];
    expect(switchesWeek("2027-01-15", list)).toEqual([]);
  });

  it("lists release switches past their review date for whoever maintains the code, oldest first, by day", () => {
    const list = [
      sw("B_ENABLED", "release", "2027-01-16"),
      sw("A_ENABLED", "release", "2027-01-15"),
      sw("C_ENABLED", "release", "2027-01-15"),
      sw("D_ENABLED", "release", "2027-03-01"),
      sw("E_ENABLED", "capability"),
    ];
    const [line, ...rest] = switchesWeek("2027-02-01", list);
    expect(rest).toEqual([]);
    expect(line).toMatchObject({ signal: "switches_due", family: "registry", key: "switches_due", fires: false, value: 3, refs: [], who: [], cells: [] });
    expect(line!.words).toBe(
      "3 release switches in the code this copy runs are past their review date, for whoever maintains that code: A_ENABLED and C_ENABLED (15 Jan) and B_ENABLED (16 Jan).",
    );
    expect(house(line!.words)).toEqual([]);
  });

  it("names the 5 oldest and counts the rest", () => {
    const list = Array.from({ length: 8 }, (_, i) => sw(`S${i}_ENABLED`, "release", `2027-01-${String(10 + i).padStart(2, "0")}`));
    const [line] = switchesWeek("2027-02-01", list);
    expect(line!.value).toBe(8);
    expect(line!.words).toMatch(/S0_ENABLED \(10 Jan\), S1_ENABLED \(11 Jan\), S2_ENABLED \(12 Jan\), S3_ENABLED \(13 Jan\), S4_ENABLED \(14 Jan\), and 3 more\.$/);
  });

  it("says when the list holds more release switches than the soft limit, due or not", () => {
    const list = Array.from({ length: RELEASE_SWITCH_SOFT_LIMIT + 1 }, (_, i) => sw(`R${i}_ENABLED`, "release", "2027-03-01"));
    const [line] = switchesWeek("2027-01-15", list);
    expect(line!.value).toBe(0);
    expect(line!.words).toBe(`The code has ${RELEASE_SWITCH_SOFT_LIMIT + 1} release switches, over the soft limit of ${RELEASE_SWITCH_SOFT_LIMIT}: retire the ones that are on wherever they should be.`);
    expect(house(line!.words)).toEqual([]);
  });

  it("reads the real switch list within the line's length, whatever the day", () => {
    for (const day of ["2026-12-16", "2027-02-01", "2099-01-01"]) {
      for (const s of switchesWeek(day)) {
        expect(s.words.length).toBeLessThanOrEqual(RETRO_LIMITS.words);
        expect(house(s.words)).toEqual([]);
      }
    }
    const release = SWITCH_LIST.filter((s) => s.kind === "release").length;
    const [far] = switchesWeek("2099-01-01");
    expect(far!.value).toBe(release);
  });
});
