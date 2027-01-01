import { describe, expect, it } from "vitest";
import { ReleaseSchema, ReleaseWordsSchema, hasWords, releaseWordsOf } from "./types";
import { newRelease, releaseBrand } from "./brand";
import { wrenfold } from "./testing/wrenfold";

describe("a press release's parts", () => {
  it("may all be empty, so nothing somebody has typed is ever refused", () => {
    expect(ReleaseWordsSchema.parse({})).toEqual({ headline: "", place: "", date: "", opening: "", blocks: [], about: "", sure: [] });
    expect(ReleaseWordsSchema.parse({ blocks: [{ kind: "quote", id: "a" }, { kind: "words", id: "b" }] }).blocks).toEqual([
      { kind: "quote", id: "a", words: "", person: "", role: "", agreed: false },
      { kind: "words", id: "b", text: "" },
    ]);
  });

  it("have a real day, and blocks that can be told apart", () => {
    for (const date of ["2027-02-30", "3 February", "2027-2-3", "2027-02-03T00:00:00Z"]) expect(ReleaseWordsSchema.safeParse({ date }).success, date).toBe(false);
    expect(ReleaseWordsSchema.safeParse({ date: "2028-02-29" }).success).toBe(true);
    expect(ReleaseWordsSchema.safeParse({ blocks: [{ kind: "words", id: "a" }, { kind: "quote", id: "a" }] }).success).toBe(false);
  });

  it("take no approval, tick, version or list of numbers from whoever sends them", () => {
    const sent = ReleaseWordsSchema.parse({ ...releaseWordsOf(wrenfold()), version: 9, approved: { by: "me", at: "now" }, language: "fr", company: "Mine" });
    expect(Object.keys(sent).sort()).toEqual(["about", "blocks", "date", "headline", "opening", "place", "sure"]);
    expect(ReleaseWordsSchema.safeParse({ blocks: [{ kind: "quote", id: "a", agreed: { by: "me", at: "now" } }] }).success).toBe(false);
  });

  it("go out and come back the same, with each tick as a yes or a no", () => {
    const words = releaseWordsOf(wrenfold());
    expect(words.blocks[0]).toMatchObject({ kind: "quote", agreed: true });
    expect(ReleaseWordsSchema.parse(words)).toEqual(words);
  });

  it("count as written once there is more than an About, which is there from the start", () => {
    const blank = newRelease({ company: "Wrenfold Cycles", language: "en" }, "Wrenfold Cycles has mended bikes since 2009.");
    expect([blank.version, hasWords(blank), hasWords({ ...blank, place: "Hexley", date: "2027-02-03" })]).toEqual([0, false, false]);
    expect([hasWords({ ...blank, headline: "A van" }), hasWords(wrenfold())]).toEqual([true, true]);
    // A blank one is never stored: its first save is version 1.
    expect(ReleaseSchema.safeParse(blank).success).toBe(false);
  });
});

describe("what a release takes from its brand", () => {
  it("is its name and its language, American where the brand is", () => {
    const brand = (over: object) => releaseBrand({ tenantName: " Wrenfold Cycles ", ...over } as never);
    expect(brand({})).toEqual({ company: "Wrenfold Cycles", language: "en" });
    expect(brand({ timeZone: "Europe/London" }).language).toBe("en");
    expect([brand({ timeZone: "America/New_York" }).language, brand({ timeZone: "Pacific/Honolulu" }).language]).toEqual(["en-US", "en-US"]);
    expect(releaseBrand(null).company).toBe("Your brand");
  });
});
