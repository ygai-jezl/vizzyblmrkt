import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ check: null as unknown, campaign: null as Record<string, unknown> | null, limited: false }));
vi.mock("@/lib/sites/cors", async (orig) => {
  const actual = await orig<typeof import("@/lib/sites/cors")>();
  return { ...actual, checkPageRequest: vi.fn(async () => m.check) };
});
vi.mock("@/lib/sites/limits", () => ({ isPageLimited: vi.fn(async () => m.limited) }));
vi.mock("@/lib/sites/formSettings", () => ({ formSettings: vi.fn(async (_c: unknown, campaign: { id: string }, _t: unknown, o: { test: boolean; localTest: boolean }) => ({ launch: campaign.id, test: o.test, localTest: o.localTest })) }));
vi.mock("@/lib/tenant", async (orig) => {
  const actual = await orig<typeof import("@/lib/tenant")>();
  return { ...actual, forTenant: () => ({ campaigns: { getById: async () => m.campaign } }), getTenantById: vi.fn(async () => null) };
});

import { GET, OPTIONS } from "./route";

const ORIGIN = "https://shop.fernhill.test";
const req = (method = "GET", query = "") => new Request(`https://app.yougrow.test/api/sites/form?key=ygp_x${query}`, { method, headers: { origin: ORIGIN } });
const check = (over: Record<string, unknown> = {}) => ({ ok: true, ctx: { tenantId: "ten_A", region: "us", source: "api_key" }, key: { keyId: "ygp_x", campaignId: "spring" }, origin: ORIGIN, test: false, allowedOrigins: [ORIGIN], ...over });

beforeEach(() => {
  vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
  vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
  m.check = check();
  m.campaign = { id: "spring" };
  m.limited = false;
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/sites/form", () => {
  it("answers the launch named by the page key, cached a minute per origin and language", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ launch: "spring", test: false, localTest: false });
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60, s-maxage=60");
    expect(res.headers.get("vary")).toBe("Origin, Accept-Language");
  });

  it("varies by origin alone when the language is in the address, so a CDN can keep it", async () => {
    expect((await GET(req("GET", "&lang=en-GB"))).headers.get("vary")).toBe("Origin");
  });

  it("marks a test on a person's own computer", async () => {
    m.check = check({ origin: "http://localhost:5500", test: true });
    expect(await (await GET(req())).json()).toMatchObject({ test: true, localTest: true });
  });

  it("is 404 while either switch is off", async () => {
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "");
    expect((await GET(req())).status).toBe(404);
    expect((await OPTIONS(req("OPTIONS"))).status).toBe(404);
    vi.stubEnv("SITES_COMPONENTS_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "");
    expect((await GET(req())).status).toBe(404);
  });

  it("refuses a link only list, a refused page and a page past its limits", async () => {
    m.campaign = { id: "spring", linkOnly: true };
    expect((await GET(req())).status).toBe(404);
    m.campaign = { id: "spring" };
    m.check = { ok: false, error: "origin_not_verified" };
    expect((await GET(req())).status).toBe(403);
    m.check = check();
    m.limited = true;
    expect((await GET(req())).status).toBe(429);
  });

  it("answers the preflight", async () => {
    const res = await OPTIONS(req("OPTIONS"));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
  });
});
