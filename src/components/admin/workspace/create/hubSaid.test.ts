import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { hubSaid } from "./hubSaid";

describe("what the canvas says after Generate hub", () => {
  it("says drafted only when something was written, and speaks of spokes only when there are any", () => {
    expect(hubSaid({ body: "# Hi", status: "generated", warnings: [] }, true)).toContain("approve it to build the spokes");
    expect(hubSaid({ body: "# Hi", status: "generated", warnings: [] }, false)).toBe("Drafted. Click it to read it.");
    expect(hubSaid({ body: "", status: "empty", warnings: ["opening_no_clippings"] }, false)).toContain("nothing to put in it yet");
    for (const status of ["empty", "error"] as const) expect(hubSaid({ body: "", status, warnings: [] }, true)).toContain("wasn't written");
    expect(hubSaid(undefined, true)).toContain("wasn't written");
  });

  it("in house style", () => {
    for (const body of ["", "x"]) for (const status of ["empty", "error"] as const) for (const rest of [true, false]) {
      const said = hubSaid({ body, status, warnings: ["opening_no_clippings"] }, rest);
      expect([...dashesIn(said), ...aiTellsIn(said)], said).toEqual([]);
    }
  });
});
