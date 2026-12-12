import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { __resetPageOriginCache, checkPageRequest, pageKeyFromUrl, pageOrigin, pagePreflight, pageRefusal, withPageCors } from "./cors";
import { __resetPageKeyCaches, invalidatePageKeyCaches, makePageKey, replacePageKey } from "./pageKeys";
import { PAGE_REFUSALS } from "./words";

const ctxA: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const NOW = Date.parse("2026-12-12T10:00:00Z");

function tenant(status = "active") {
  return {
    tenantName: "Fernhill Plants",
    rootDomain: "fernhill.test",
    status,
    region: "us",
    allowedOrigins: ["https://shop.fernhill.test", "https://fernhill.test"],
    billingTier: "free",
    ownerId: "usr_1",
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
  };
}

async function world(status = "active") {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_A", tenant(status));
  db.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring list" });
  const made = await makePageKey(ctxA, "spring", { db, nowMs: NOW });
  if ("error" in made) throw new Error("expected a key");
  return { db, keyId: made.key.keyId };
}

const pageReq = (keyId: string | null, origin: string | null, method = "POST") =>
  new Request(`https://yougrow.test/api/waitlist/spring/signup${keyId ? `?key=${keyId}` : ""}`, {
    method,
    headers: origin === null ? {} : { origin },
  });

beforeEach(() => {
  __resetPageKeyCaches();
  __resetPageOriginCache();
  vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("pageKeyFromUrl", () => {
  it("reads the key from the address, and nothing too long", () => {
    expect(pageKeyFromUrl("https://yougrow.test/x?key=ygp_abc")).toBe("ygp_abc");
    expect(pageKeyFromUrl("https://yougrow.test/x")).toBeNull();
    expect(pageKeyFromUrl(`https://yougrow.test/x?key=${"a".repeat(65)}`)).toBeNull();
  });
});

describe("pageOrigin", () => {
  const at = (headers: Record<string, string>) => new Request("https://yougrow.test/api/sites/form?key=ygp_x", { headers });

  it("is the Origin a browser sent", () => {
    expect(pageOrigin(at({ origin: "https://shop.fernhill.test" }))).toBe("https://shop.fernhill.test");
  });

  it("is the address asked of, for a same-site call that sends no Origin (a GET from YouGrow's own pages)", () => {
    expect(pageOrigin(at({ "sec-fetch-site": "same-origin", "x-forwarded-host": "fernhill.test", "x-forwarded-proto": "https" }))).toBe("https://fernhill.test");
  });

  it("is null with no Origin and no same-site marker, or a cross-site one", () => {
    expect(pageOrigin(at({ "x-forwarded-host": "fernhill.test", "x-forwarded-proto": "https" }))).toBeNull();
    expect(pageOrigin(at({ "sec-fetch-site": "cross-site", "x-forwarded-host": "fernhill.test", "x-forwarded-proto": "https" }))).toBeNull();
  });
});

describe("checkPageRequest", () => {
  it("answers a page on one of the brand's verified domains, as a real sign-up", async () => {
    const w = await world();
    const r = await checkPageRequest(pageReq(w.keyId, "https://shop.fernhill.test"), { campaignId: "spring", db: w.db, nowMs: NOW });
    expect(r).toMatchObject({ ok: true, origin: "https://shop.fernhill.test", test: false, ctx: { tenantId: "ten_A", region: "us" } });
  });

  it("refuses an unverified site, a lookalike, a wildcard, null and a missing origin", async () => {
    const w = await world();
    const cases: Array<[string | null, string]> = [
      ["https://evil.test", "origin_not_verified"],
      ["https://shop.fernhill.test.evil.test", "origin_not_verified"],
      ["http://shop.fernhill.test", "origin_not_verified"],
      ["https://www.fernhill.test", "origin_not_verified"],
      ["*", "origin_missing"],
      ["null", "origin_missing"],
      [null, "origin_missing"],
    ];
    for (const [origin, error] of cases) {
      expect(await checkPageRequest(pageReq(w.keyId, origin), { campaignId: "spring", db: w.db, nowMs: NOW }), String(origin)).toEqual({ ok: false, error });
    }
  });

  it("takes localhost only as a test, and only with test sign-ups on", async () => {
    const w = await world();
    const local = pageReq(w.keyId, "http://localhost:5500");
    expect(await checkPageRequest(local, { campaignId: "spring", db: w.db, nowMs: NOW })).toEqual({ ok: false, error: "tests_off" });
    vi.stubEnv("SITES_TEST_SIGNUPS_ENABLED", "true");
    expect(await checkPageRequest(local, { campaignId: "spring", db: w.db, nowMs: NOW })).toMatchObject({ ok: true, test: true, origin: "http://localhost:5500" });
    expect(await checkPageRequest(pageReq(w.keyId, "http://127.0.0.1:8080"), { campaignId: "spring", db: w.db, nowMs: NOW })).toMatchObject({ ok: true, test: true });
  });

  it("makes a verified page's request a test when the part asks, only with test sign-ups on", async () => {
    const w = await world();
    const req = pageReq(w.keyId, "https://fernhill.test");
    expect(await checkPageRequest(req, { campaignId: "spring", wantsTest: true, db: w.db, nowMs: NOW })).toEqual({ ok: false, error: "tests_off" });
    vi.stubEnv("SITES_TEST_SIGNUPS_ENABLED", "true");
    expect(await checkPageRequest(req, { campaignId: "spring", wantsTest: true, db: w.db, nowMs: NOW })).toMatchObject({ ok: true, test: true });
  });

  it("refuses a key for another launch, an unknown key and a key of the wrong shape", async () => {
    const w = await world();
    const origin = "https://fernhill.test";
    expect(await checkPageRequest(pageReq(w.keyId, origin), { campaignId: "autumn", db: w.db, nowMs: NOW })).toEqual({ ok: false, error: "page_key_other_launch" });
    expect(await checkPageRequest(pageReq("ygp_AAAAAAAAAAAAAAAAAAAAAAAA", origin), { campaignId: "spring", db: w.db, nowMs: NOW })).toEqual({ ok: false, error: "page_key_unknown" });
    expect(await checkPageRequest(pageReq("ygl_notapagekey", origin), { campaignId: "spring", db: w.db, nowMs: NOW })).toEqual({ ok: false, error: "page_key_unknown" });
    expect(await checkPageRequest(pageReq(null, origin), { campaignId: "spring", db: w.db, nowMs: NOW })).toEqual({ ok: false, error: "page_key_unknown" });
  });

  it("refuses a replaced key", async () => {
    const w = await world();
    await replacePageKey(ctxA, "spring", { db: w.db, nowMs: NOW });
    invalidatePageKeyCaches(w.keyId, "ten_A", "spring");
    expect(await checkPageRequest(pageReq(w.keyId, "https://fernhill.test"), { campaignId: "spring", db: w.db, nowMs: NOW })).toEqual({ ok: false, error: "page_key_unknown" });
  });

  it("answers a same-site page on a verified domain that sent no Origin, and refuses one on an unverified one", async () => {
    const w = await world();
    const sameSite = (host: string) =>
      new Request(`https://${host}/api/sites/form?key=${w.keyId}`, { headers: { "sec-fetch-site": "same-origin", "x-forwarded-host": host, "x-forwarded-proto": "https" } });
    expect(await checkPageRequest(sameSite("fernhill.test"), { db: w.db, nowMs: NOW })).toMatchObject({ ok: true, origin: "https://fernhill.test", test: false });
    expect(await checkPageRequest(sameSite("yougrow.test"), { db: w.db, nowMs: NOW })).toEqual({ ok: false, error: "origin_not_verified" });
  });

  it("refuses a suspended brand", async () => {
    const w = await world("suspended");
    expect(await checkPageRequest(pageReq(w.keyId, "https://fernhill.test"), { campaignId: "spring", db: w.db, nowMs: NOW })).toEqual({ ok: false, error: "unknown_tenant" });
  });
});

describe("the answers", () => {
  it("answers a preflight with the origin echoed, no credentials and a short max age, reading nothing", () => {
    const res = pagePreflight(pageReq("ygp_x", "https://fernhill.test", "OPTIONS"), "POST, OPTIONS");
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://fernhill.test");
    expect(res.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(res.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(res.headers.get("access-control-max-age")).toBe("600");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    expect(res.headers.get("vary")).toBe("Origin");
  });

  it("never echoes an origin that isn't one", () => {
    for (const origin of ["null", "*", "https://fernhill.test/page"]) {
      expect(pagePreflight(pageReq("ygp_x", origin, "OPTIONS"), "POST").headers.get("access-control-allow-origin"), origin).toBeNull();
    }
  });

  it("refuses with a reason and message the page can read", async () => {
    const res = pageRefusal(pageReq("ygp_x", "https://evil.test"), "origin_not_verified");
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://evil.test");
    expect(await res.json()).toEqual({ error: "origin_not_verified", message: PAGE_REFUSALS.origin_not_verified });
    expect(pageRefusal(pageReq("ygp_x", null), "unavailable").status).toBe(503);
    expect(pageRefusal(pageReq("ygp_x", null), "too_many").status).toBe(429);
  });

  it("adds the CORS headers to an answer", () => {
    const res = withPageCors(new Response("{}"), "https://fernhill.test");
    expect(res.headers.get("access-control-allow-origin")).toBe("https://fernhill.test");
    expect(res.headers.get("vary")).toBe("Origin");
  });
});
