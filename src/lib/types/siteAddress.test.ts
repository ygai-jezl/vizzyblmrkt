import { describe, expect, it } from "vitest";
import { SITE_ADDRESS_MAX, SiteAddressSchema, cleanSiteAddress, siteAddressFrom, siteAddressProblem } from "./siteAddress";

describe("a brand's address name", () => {
  it("is letters, digits and single hyphens, between 3 and 40", () => {
    for (const ok of ["fernhill", "fernhill-plants", "3-oaks", "abc", "a".repeat(SITE_ADDRESS_MAX)]) expect(siteAddressProblem(ok), ok).toBeNull();
    for (const bad of ["fern_hill", "fern.hill", "-fern", "fern-", "fern--hill", "Fern", "fern hill", "fèrn", "fern/hill", "ферн"]) expect(siteAddressProblem(bad), bad).toBe("letters");
    expect(siteAddressProblem("")).toBe("empty");
    expect(siteAddressProblem("ab")).toBe("too_short");
    expect(siteAddressProblem("a".repeat(SITE_ADDRESS_MAX + 1))).toBe("too_long");
  });

  it("is never one this copy uses, one that passes for a sign in, a preview's, or this product's", () => {
    for (const name of ["own", "www", "admin", "login", "sign-in", "mail", "bank", "preview", "preview-abc", "xn-fern", "yougrow", "my-yougrow-login"]) expect(siteAddressProblem(name), name).toBe("reserved");
    // A longer name that only holds one of those words is fine.
    for (const name of ["bankside-plants", "mailbox-garden", "own-it"]) expect(siteAddressProblem(name), name).toBeNull();
  });

  it("is kept as typed, without spaces around it or capitals", () => {
    expect(cleanSiteAddress("  FernHill ")).toBe("fernhill");
  });

  it("starts from the brand's own name", () => {
    expect(siteAddressFrom("Fernhill Plants")).toBe("fernhill-plants");
    expect(siteAddressFrom("Joe's Café & Söhne, Ltd.")).toBe("joes-cafe-sohne-ltd");
    expect(siteAddressFrom("  -- 3 Oaks! ")).toBe("3-oaks");
    expect(siteAddressFrom("緑の家")).toBe("");
    expect(siteAddressFrom("Al")).toBe("");
    const long = siteAddressFrom(`${"Very ".repeat(20)}long name`);
    expect(long.length).toBeLessThanOrEqual(SITE_ADDRESS_MAX - 3);
    expect(siteAddressProblem(long)).toBeNull();
  });

  it("is read back only when every name in it is one", () => {
    expect(SiteAddressSchema.safeParse({ name: "fernhill", old: ["fern"], since: "2026-06-01" }).success).toBe(true);
    expect(SiteAddressSchema.safeParse({ name: "fernhill.evil.example/", old: [], since: "" }).success).toBe(false);
    expect(SiteAddressSchema.safeParse({ name: "fernhill", old: ["../x"], since: "" }).success).toBe(false);
  });
});
