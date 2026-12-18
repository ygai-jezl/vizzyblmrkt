import { describe, expect, it } from "vitest";
import { DEFAULT_WHATS_NEW_HEADING, isBranchName, isWhatsNewOn, whatsNewHeading, whatsNewOf } from "./whatsNew";

describe("a product's What's new setting, as read", () => {
  it("reads a kept setting with its defaults", () => {
    expect(whatsNewOf({ whatsNew: { enabled: true } })).toEqual({ enabled: true, repos: [], branch: null, skipLabels: [], heading: null });
    expect(isWhatsNewOn({ whatsNew: { enabled: true } })).toBe(true);
  });

  it("counts none, or one it can't read, as off", () => {
    for (const whatsNew of [undefined, null, "yes", { enabled: "true" }, { enabled: true, repos: "acme/app" }]) {
      expect(whatsNewOf({ whatsNew }), JSON.stringify(whatsNew)).toBeNull();
      expect(isWhatsNewOn({ whatsNew })).toBe(false);
    }
    expect(isWhatsNewOn(null)).toBe(false);
  });

  it("gives the product's heading, or What's new", () => {
    expect(whatsNewHeading({ heading: "Product updates" })).toBe("Product updates");
    expect(whatsNewHeading({ heading: null })).toBe(DEFAULT_WHATS_NEW_HEADING);
    expect(whatsNewHeading(null)).toBe("What's new");
  });

  it("takes only plain branch names", () => {
    for (const b of ["main", "release/2027", "v1.2", "feat_x-y"]) expect(isBranchName(b), b).toBe(true);
    for (const b of ["", "a b", "..", "a..b", "main;rm", "x".repeat(101)]) expect(isBranchName(b), b).toBe(false);
  });
});
