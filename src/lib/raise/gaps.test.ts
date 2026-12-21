import { describe, expect, it } from "vitest";
import { gapsIn, withoutGaps } from "./gaps";
import { madeUpFigures } from "./said/intro";

/** A gap Vizzy left for the founder ("[Add: ...]"): found in any bracket and spelling, and never read as a claim. */
describe("gaps a draft leaves", () => {
  it("are found in any bracket, spacing, case or full width form", () => {
    for (const t of ["[Add: pilot status]", "[Add pilot status]", "[Add - pilot status]", "(Add: pilot status)", "［Add: pilot status］", "[Add：pilot status]", "[ add : pilots ]", "(add: x)"]) {
      expect(gapsIn(`We sell in the UK. ${t}`), t).toBe(1);
    }
    expect(gapsIn("[Add: one] and [Add: two]")).toBe(2);
  });

  it("aren't other brackets or words that only start with add", () => {
    expect(gapsIn("Not yet [we sell in the UK today].")).toBe(0);
    expect(gapsIn("(Additional pilots start in spring.)")).toBe(0);
    expect(gapsIn("We add clinics every week.")).toBe(0);
  });

  it("come out whole before a check reads the claims", () => {
    expect(withoutGaps("Revenue is [Add: ARR for 2025]. We sell to clinics.")).toBe("Revenue is . We sell to clinics.");
    expect(withoutGaps("(Add: how many of your 40 clinics pay) today")).toBe(" today");
    expect(withoutGaps("［Add：40 clinics］")).toBe("");
  });

  it("takes out a gap never closed to the end of the text, as the made up figure check has always read it", () => {
    const answer = "Happy to share more [Add context on pilots\nWe have 40 clinics live today.";
    expect(withoutGaps(answer)).toBe("Happy to share more ");
    expect(madeUpFigures(withoutGaps(answer), [])).toEqual([]);
  });
});
