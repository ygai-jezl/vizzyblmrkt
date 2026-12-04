import { describe, expect, it } from "vitest";
import { buildSearchTokens, matchesSearch, searchPlan } from "./searchTokens";

/** Find boxes match the tokens People's search uses, word by word for text of several words. */
describe("searchPlan", () => {
  const founder = buildSearchTokens(["Fen Okafor", "founder-test@example.com"]);

  it("matches one word as People's search does, the whole token", () => {
    expect(searchPlan("Founder")).toEqual({ token: "founder", words: [] });
    expect(searchPlan("  ")).toBeNull();
  });

  it("matches an address fragment word by word, the last word as a start", () => {
    for (const q of ["founder-test", "founder-test@exa", "founder-test@example.com", "fen oka"]) {
      const plan = searchPlan(q)!;
      expect(founder, q).toContain(plan.token);
      expect(matchesSearch(founder, plan), q).toBe(true);
    }
    expect(matchesSearch(founder, searchPlan("founder-best")!)).toBe(false);
    expect(matchesSearch(buildSearchTokens(["founder@example.com"]), searchPlan("founder-test")!)).toBe(false);
  });

  it("queries the longest whole word typed before the last", () => {
    expect(searchPlan("jo@northfield-ven")).toEqual({ token: "northfield", words: ["jo", "northfield", "ven"] });
  });
});
