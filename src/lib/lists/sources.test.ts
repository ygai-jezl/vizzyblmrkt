import { describe, expect, it } from "vitest";
import { ListSourceSchema } from "./sources";

/** Add all on People reads a group by the tag People shows: every one People takes is a source. */
describe("a group as a list's source", () => {
  it("takes every group People shows, In more than one launch included", () => {
    for (const tag of ["all", "launch:any", "launch:camp1", "product:any", "product:pcn_1", "via:site", "via:form", "quiet:pcn_1", "stage:pcn_1:stuck", "launches:many", "field:fld_000000000001:opt_00000001", "group:pcn_1:grp_1"]) {
      expect(ListSourceSchema.safeParse({ kind: "group", tag }).success, tag).toBe(true);
    }
  });

  it("refuses a tag People doesn't show", () => {
    for (const tag of ["", "everyone", "launches:few", "active:pcn_1", "launch:", "x".repeat(400)]) {
      expect(ListSourceSchema.safeParse({ kind: "group", tag }).success, tag).toBe(false);
    }
  });
});
