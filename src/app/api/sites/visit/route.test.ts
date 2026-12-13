import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A visit from the waitlist parts: counted from a verified page, never from a test page.

const m = vi.hoisted(() => ({ check: null as unknown, limited: false, ingestVisit: vi.fn(async () => ({ counted: true })) }));
vi.mock("@/lib/sites/cors", async (orig) => {
  const actual = await orig<typeof import("@/lib/sites/cors")>();
  return { ...actual, checkPageRequest: vi.fn(async () => m.check) };
});
vi.mock("@/lib/sites/limits", () => ({ isVisitLimited: vi.fn(() => m.limited) }));
vi.mock("@/lib/sites/visits", async (orig) => {
  const actual = await orig<typeof import("@/lib/sites/visits")>();
  return { ...actual, ingestVisit: (...a: unknown[]) => m.ingestVisit(...(a as [])) };
});
vi.mock("@/lib/analytics/bigquery", () => ({ analyticsBqEnabled: () => false }));

import { OPTIONS, POST } from "./route";

const ORIGIN = "https://shop.fernhill.test";
const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/131 Safari/537.36";
const req = (body: unknown, method = "POST") =>
  new Request("https://app.yougrow.test/api/sites/visit?key=ygp_x", {
    method,
    headers: { origin: ORIGIN, "content-type": "text/plain" },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
const check = (over: Record<string, unknown> = {}) => ({ ok: true, ctx: { tenantId: "ten_A", region: "us", source: "api_key" }, key: { keyId: "ygp_x", campaignId: "spring" }, origin: ORIGIN, test: false, allowedOrigins: [ORIGIN], ...over });
const visitOf = (i = 0) => (m.ingestVisit.mock.calls[i] as unknown as [unknown, string, { kind: string; input: { page: string; ref?: string } }])

beforeEach(() => {
  vi.stubEnv("SITES_VISITS_ENABLED", "true");
  vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
  m.check = check();
  m.limited = false;
  m.ingestVisit.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/sites/visit", () => {
  it("counts a visit from a verified page, for the launch its key names", async () => {
    const res = await POST(req({ page: `${ORIGIN}/plants/?email=a@example.com`, ref: "https://chatgpt.com/", ua: CHROME }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const [, campaignId, visit] = visitOf();
    expect(campaignId).toBe("spring");
    expect(visit.kind).toBe("page");
    expect(visit.input.page).toBe(`${ORIGIN}/plants/`);
    expect(visit.input.ref).toBe("https://chatgpt.com/");
  });

  it("keeps only the checked page's origin when the body names another site's page", async () => {
    await POST(req({ page: "https://elsewhere.test/fake", ua: CHROME }));
    expect(visitOf()[2].input.page).toBe(`${ORIGIN}/`);
  });

  it("answers a test page and never counts it", async () => {
    m.check = check({ origin: "http://localhost:5500", test: true });
    expect((await POST(req({ ua: CHROME }))).status).toBe(204);
    expect(m.ingestVisit).not.toHaveBeenCalled();
  });

  it("refuses a page the check refuses, and a visitor past the limit", async () => {
    m.check = { ok: false, error: "origin_not_verified" };
    expect((await POST(req({ ua: CHROME }))).status).toBe(403);
    m.check = check();
    m.limited = true;
    expect((await POST(req({ ua: CHROME }))).status).toBe(429);
    expect(m.ingestVisit).not.toHaveBeenCalled();
  });

  it("drops a body it can't read without counting it", async () => {
    expect((await POST(req("not json"))).status).toBe(204);
    expect((await POST(req({ page: `${ORIGIN}/`, evil: 1 }))).status).toBe(204);
    expect((await POST(req("x".repeat(5000)))).status).toBe(204);
    expect(m.ingestVisit).not.toHaveBeenCalled();
  });

  it("is 404 while either switch is off", async () => {
    vi.stubEnv("SITES_VISITS_ENABLED", "");
    expect((await POST(req({}))).status).toBe(404);
    expect((await OPTIONS(req({}, "OPTIONS"))).status).toBe(404);
    vi.stubEnv("SITES_VISITS_ENABLED", "true");
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "");
    expect((await POST(req({}))).status).toBe(404);
  });
});
