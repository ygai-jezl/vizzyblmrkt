import { afterEach, describe, expect, it, vi } from "vitest";
import { getTenantById } from "@/lib/tenant";
import { setTenantLinkTags } from "@/lib/tenant/control";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { isLinkTagsEnabled, linkTagsOn } from "./flags";

afterEach(() => vi.unstubAllEnvs());

function brand(over: Record<string, unknown> = {}): FakeFirestore {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_A", {
    tenantName: "Harbour Kiln",
    rootDomain: "harbourkiln.example",
    status: "active",
    region: "us",
    allowedOrigins: ["https://harbourkiln.example"],
    billingTier: "mvp_free",
    ownerId: "usr_owner",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    ...over,
  });
  return db;
}

describe("linkTagsOn", () => {
  it("needs the switch and the brand's own tick", () => {
    const ticked = { linkTags: { on: true } };
    expect(linkTagsOn(ticked)).toBe(false);
    vi.stubEnv("LINK_TAGS_ENABLED", "1");
    expect(isLinkTagsEnabled()).toBe(false);
    vi.stubEnv("LINK_TAGS_ENABLED", "true");
    expect(linkTagsOn(ticked)).toBe(true);
    expect(linkTagsOn({ linkTags: { on: false } })).toBe(false);
    expect(linkTagsOn({})).toBe(false);
    expect(linkTagsOn(null)).toBe(false);
    expect(linkTagsOn(undefined)).toBe(false);
  });

  it("reads a damaged tick as off", async () => {
    vi.stubEnv("LINK_TAGS_ENABLED", "true");
    for (const linkTags of ["yes", true, { on: "true" }, { by: "usr_1" }, null]) {
      expect(linkTagsOn(await getTenantById("ten_A", brand({ linkTags })))).toBe(false);
    }
  });
});

describe("setTenantLinkTags", () => {
  const NOW = new Date("2026-12-28T10:00:00.000Z");

  it("keeps who and when, and leaves the rest of the brand alone", async () => {
    const db = brand({ timeZone: "Europe/London" });
    expect(await setTenantLinkTags("ten_A", { on: true, by: "usr_1" }, db, NOW)).toBe(true);
    expect(db.raw("tenants", "ten_A")).toMatchObject({ timeZone: "Europe/London", linkTags: { on: true, by: "usr_1", at: NOW.toISOString() }, updatedAt: NOW.toISOString() });
    expect(await setTenantLinkTags("ten_A", { on: false }, db, NOW)).toBe(true);
    expect(db.raw("tenants", "ten_A")!.linkTags).toEqual({ on: false, at: NOW.toISOString() });
  });

  it("is false for a brand that is gone, and makes nothing", async () => {
    const db = brand();
    expect(await setTenantLinkTags("ten_gone", { on: true }, db, NOW)).toBe(false);
    expect(db.raw("tenants", "ten_gone")).toBeUndefined();
  });
});
