import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { COMPANY_DETAIL_WORDS, detailOutcome } from "./CompanyDetail";

// A company opened from a link (?company=, PERSON_FIRM_PANEL_ENABLED) that is gone, or another brand's.
describe("detailOutcome", () => {
  it("reads a company only from a good answer", () => {
    const body = { company: { id: "co_1", domain: "meadowseed.test" }, contacts: [] };
    expect(detailOutcome(200, body)).toEqual({ kind: "ok", data: body });
  });

  it("calls a 404 gone, never data, and anything else an error", () => {
    expect(detailOutcome(404, { error: "not_found" })).toEqual({ kind: "gone" });
    expect(detailOutcome(500, { error: "x" })).toEqual({ kind: "error" });
    expect(detailOutcome(401, { error: "unauthorized" })).toEqual({ kind: "error" });
    // A 200 without a company isn't one either.
    expect(detailOutcome(200, { error: "odd" })).toEqual({ kind: "error" });
  });

  it("says so in house style", () => {
    for (const s of Object.values(COMPANY_DETAIL_WORDS)) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
  });
});
