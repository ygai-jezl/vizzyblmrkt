import { describe, expect, it } from "vitest";
import { dayWords, fitLine, listWords, orgsCount, orgsWords, percentWords, refsWords, regionWords } from "./words";

/** The weekly retro's word pieces (learning loops step 6): the floor of 10, lists, days and the line cap. */

describe("the retro's word pieces", () => {
  it("floors every count of organisations across brands under 10", () => {
    expect([orgsWords(0), orgsWords(1), orgsWords(9), orgsWords(10), orgsWords(14)]).toEqual([
      "fewer than 10 organisations",
      "fewer than 10 organisations",
      "fewer than 10 organisations",
      "10 organisations",
      "14 organisations",
    ]);
    expect([orgsCount(9), orgsCount(10)]).toEqual(["fewer than 10", "10"]);
  });

  it("lists, refs, days, regions and shares as people read them", () => {
    expect([listWords([]), listWords(["a"]), listWords(["a", "b"]), listWords(["a", "b", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]);
    expect(refsWords([512, 517, 520])).toBe("#512, #517 and #520");
    expect([dayWords("2027-05-06"), dayWords("2027-05-06T23:00:00.000Z"), dayWords("not a day")]).toEqual(["6 May", "6 May", ""]);
    expect(regionWords("eu")).toBe("Europe");
    expect([percentWords(0.949), percentWords(0.97), percentWords(1)]).toEqual(["94%", "97%", "100%"]);
  });

  it("keeps a line to one line within its cap, never splitting a character", () => {
    expect(fitLine("two\nlines")).toBe("two lines");
    const long = `${"word ".repeat(80)}end`;
    const fit = fitLine(long);
    expect(fit.length).toBeLessThanOrEqual(280);
    expect(fit.endsWith("…")).toBe(true);
    const emoji = fitLine("😀".repeat(200), 11);
    expect(emoji).toBe(`${"😀".repeat(5)}…`);
  });
});
