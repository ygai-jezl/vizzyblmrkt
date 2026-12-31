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

  it("speaks of the issue on an issue, never of a hub or spokes", () => {
    const said = [
      hubSaid(undefined, false, "issue"),
      hubSaid({ body: "", status: "empty", warnings: ["opening_no_clippings"] }, false, "issue"),
      hubSaid({ body: "# Hi", status: "generated", warnings: [] }, true, "issue"),
    ];
    expect(said[0]).toContain("The issue wasn't written");
    expect(said[1]).toContain("Click the issue to see why");
    for (const s of said) expect(s).not.toMatch(/hub|spoke/i);
  });

  it("speaks of the post on a LinkedIn post that stands on its own", () => {
    expect(hubSaid(undefined, false, "post")).toBe("The post wasn't written. Generate it again to try once more.");
    expect(hubSaid({ body: "Hi", status: "generated", warnings: [] }, false, "post")).toBe("Drafted. Click it to read it.");
    expect(hubSaid({ body: "Hi", status: "generated", warnings: [] }, true, "post")).toBe("Post drafted. Review it, then approve it to build the spokes.");
  });

  it("in house style", () => {
    for (const body of ["", "x"]) for (const status of ["empty", "error"] as const) for (const rest of [true, false]) for (const piece of ["hub", "issue", "post"] as const) {
      const said = hubSaid({ body, status, warnings: ["opening_no_clippings"] }, rest, piece);
      expect([...dashesIn(said), ...aiTellsIn(said)], said).toEqual([]);
    }
  });
});
