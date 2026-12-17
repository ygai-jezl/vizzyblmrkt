import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import { canAskVizzyForPages, sitePagesForVizzy } from "./access";

// Whether Vizzy writes pages for this brand: the switch (with the editor's), then the brand's grant.

const ADMIN: TenantContext = { tenantId: "ten_fern", region: "us", source: "idtoken", userId: "usr_ana", role: "admin" };
const MEMBER: TenantContext = { ...ADMIN, userId: "usr_mo", role: "member" };
const SWITCHES = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED", "VIZZY_SITES_ENABLED"];
const yes = { granted: async () => true };
const no = { granted: async () => false };

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sitePagesForVizzy", () => {
  it("is 1 for a granted brand, empty without the grant, and left out with the switch off", async () => {
    expect(await sitePagesForVizzy(ADMIN, yes)).toBe("1");
    expect(await sitePagesForVizzy(ADMIN, no)).toBe("");
    expect(await sitePagesForVizzy(ADMIN, { granted: async () => Promise.reject(new Error("down")) })).toBe("");
    vi.stubEnv("VIZZY_SITES_ENABLED", "false");
    expect(await sitePagesForVizzy(ADMIN, yes)).toBeUndefined();
    vi.stubEnv("VIZZY_SITES_ENABLED", "true");
    vi.stubEnv("SITES_EDITOR_ENABLED", "");
    expect(await sitePagesForVizzy(ADMIN, yes)).toBeUndefined();
  });
});

describe("canAskVizzyForPages", () => {
  it("is for admins of a granted brand with the switch on", async () => {
    expect(await canAskVizzyForPages(ADMIN, yes)).toBe(true);
    expect(await canAskVizzyForPages(MEMBER, yes)).toBe(false);
    expect(await canAskVizzyForPages(ADMIN, no)).toBe(false);
    vi.stubEnv("VIZZY_SITES_ENABLED", "");
    expect(await canAskVizzyForPages(ADMIN, yes)).toBe(false);
  });
});
