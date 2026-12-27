import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { takeSiteAddress } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { brandPageAddresses } from "../tagVerify";
import { suggestSiteAddress } from "./address";
import { addressOrigin, builtPageUrl, hostedOrigins, pagesHost, previewIdOf } from "./hosts";

const HOSTING = ["SITES_HOSTING_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_MCP_ENABLED", "WORK_KEYS_ENABLED", "WORK_ENABLED"];
const brand = { allowedOrigins: ["https://fernhill.example"], siteAddress: { name: "fernhill", old: ["fern"], since: "" } };

beforeEach(() => {
  for (const s of HOSTING) vi.stubEnv(s, "true");
  vi.stubEnv("SITES_PAGES_HOST", "pages.example.test");
});
afterEach(() => vi.unstubAllEnvs());

describe("where built pages are served", () => {
  it("reads the host, and takes nothing that isn't one", () => {
    expect(pagesHost()).toBe("pages.example.test");
    for (const bad of ["", " ", "https://pages.example.test", "pages.example.test/x", "pages", "pages.example.test:443", "a..b", "*.example.test"]) {
      vi.stubEnv("SITES_PAGES_HOST", bad);
      expect(pagesHost(), bad).toBe("");
      expect(addressOrigin("fernhill")).toBeNull();
    }
    vi.stubEnv("SITES_PAGES_HOST", "pages.localhost:3012");
    expect(builtPageUrl("fernhill", "rare-plant-box")).toBe("http://fernhill.pages.localhost:3012/rare-plant-box/");
  });

  it("an idea's page ends in a slash", () => {
    expect(builtPageUrl("fernhill", "rare-plant-box")).toBe("https://fernhill.pages.example.test/rare-plant-box/");
  });

  it("the brand's pages may take sign-ups at its address, and its old ones, only while hosting is on", () => {
    expect(brandPageAddresses(brand)).toEqual(["https://fernhill.example", "https://fernhill.pages.example.test", "https://fern.pages.example.test"]);
    vi.stubEnv("SITES_HOSTING_ENABLED", "false");
    expect(brandPageAddresses(brand)).toEqual(["https://fernhill.example"]);
  });

  it("a damaged address is no address", () => {
    expect(hostedOrigins({ siteAddress: { name: "x.evil.example/", old: [], since: "" } })).toEqual([]);
    expect(hostedOrigins({})).toEqual([]);
    expect(hostedOrigins(null)).toEqual([]);
  });

  it("knows a preview's address from any other", () => {
    expect(previewIdOf("https://preview-abc234.pages.example.test")).toBe("abc234");
    for (const o of ["https://fernhill.pages.example.test", "http://preview-abc234.pages.example.test", "https://preview-abc234.evil.example", "https://x.preview-abc234.pages.example.test", "https://preview-abc234.pages.example.test.evil.example"]) expect(previewIdOf(o), o).toBeNull();
    vi.stubEnv("SITES_PAGES_HOST", "");
    expect(previewIdOf("https://preview-abc234.pages.example.test")).toBeNull();
  });
});

describe("the name offered", () => {
  const ctx = { tenantId: "ten_a" };
  const now = "2026-06-01T10:00:00.000Z";

  it("is the brand's own, with a number when another brand has it", async () => {
    const db = new FakeFirestore();
    for (const id of ["ten_a", "ten_b", "ten_c"]) db.seed("tenants", id, { tenantName: id });
    expect(await suggestSiteAddress(ctx, { tenantName: "Fernhill Plants" }, { controlDb: db })).toBe("fernhill-plants");
    await takeSiteAddress("ten_b", { name: "fernhill-plants", expect: null, now }, db);
    await takeSiteAddress("ten_c", { name: "fernhill-plants-2", expect: null, now }, db);
    expect(await suggestSiteAddress(ctx, { tenantName: "Fernhill Plants" }, { controlDb: db })).toBe("fernhill-plants-3");
  });

  it("steps past a name nobody may have, and offers none when there's nothing to go on", async () => {
    const db = new FakeFirestore();
    expect(await suggestSiteAddress(ctx, { tenantName: "Bank" }, { controlDb: db })).toBe("bank-2");
    expect(await suggestSiteAddress(ctx, { tenantName: "緑" }, { controlDb: db })).toBe("");
    expect(await suggestSiteAddress(ctx, null, { controlDb: db })).toBe("");
  });
});
