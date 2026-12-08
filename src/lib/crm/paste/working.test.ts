import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { ALL_PASTE_STRINGS, PASTE_STILL_AFTER_S, workingLines } from "./words";

/** The working panel's lines while a list is read or added, so a long list never looks stuck. */

describe("workingLines", () => {
  it("says what it reads, with the rows when the box could count them", () => {
    expect(workingLines("reading", { rows: 46 }, 3).doing).toBe("Reading 46 rows");
    expect(workingLines("reading", { rows: 1 }, 3).doing).toBe("Reading 1 row");
    expect(workingLines("reading", {}, 3).doing).toBe("Reading the list");
  });

  it("says what it adds, in the card's own words, leaving out a part that is zero", () => {
    expect(workingLines("adding", { people: 46, companies: 47 }, 0).doing).toBe("Adding 46 people and 47 firms");
    expect(workingLines("adding", { people: 1, companies: 1 }, 0).doing).toBe("Adding 1 person and 1 firm");
    expect(workingLines("adding", { people: 0, companies: 3 }, 0).doing).toBe("Adding 3 firms");
    expect(workingLines("adding", { people: 2, companies: 0 }, 0).doing).toBe("Adding 2 people");
    expect(workingLines("adding", { people: 1, companies: 2 }, 0, "company").doing).toBe("Adding 1 person and 2 companies");
    expect(workingLines("adding", { fills: 312 }, 0).doing).toBe("Filling 312 empty values");
    expect(workingLines("adding", {}, 0).doing).toBe("Adding the list");
  });

  it("counts whole seconds, and says it is still going from 20 s", () => {
    expect(workingLines("adding", { people: 1 }, 0).elapsed).toBe("0 s");
    expect(workingLines("adding", { people: 1 }, 12.7).elapsed).toBe("12 s");
    expect(workingLines("adding", { people: 1 }, -1).elapsed).toBe("0 s");
    expect(workingLines("adding", { people: 1 }, PASTE_STILL_AFTER_S - 1).still).toBeNull();
    expect(workingLines("adding", { people: 1 }, PASTE_STILL_AFTER_S).still).toBe("Still adding. Long lists can take a minute or two. Keep this open.");
    expect(workingLines("reading", {}, 45).still).toBe("Still reading. Long lists can take a minute or two. Keep this open.");
  });

  it("is in house style, and every line is in ALL_PASTE_STRINGS", () => {
    const lines = [
      ...Object.values(workingLines("reading", { rows: 46 }, 21)),
      ...Object.values(workingLines("adding", { people: 46, companies: 47 }, 25)),
      workingLines("adding", { fills: 312 }, 0).doing,
    ].filter((s): s is string => !!s);
    for (const s of lines) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
      expect(ALL_PASTE_STRINGS).toContain(s);
    }
  });
});
