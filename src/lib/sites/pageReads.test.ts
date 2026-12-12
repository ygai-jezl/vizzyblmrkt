import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Check my place and the leaderboard for a part on a brand's own page. The origin check is stubbed
// (src/lib/sites/cors.test.ts covers it); the data is the fake Firestore.

const m = vi.hoisted(() => ({
  db: { current: null as unknown },
  check: null as unknown,
  limited: false,
  verifyRecaptcha: vi.fn(async () => ({ ok: true, skipped: true })),
}));
vi.mock("./cors", async (orig) => {
  const actual = await orig<typeof import("./cors")>();
  return { ...actual, checkPageRequest: vi.fn(async () => m.check) };
});
vi.mock("./limits", () => ({ isPageLimited: vi.fn(async () => m.limited) }));
vi.mock("@/lib/security/recaptcha", () => ({ verifyRecaptcha: m.verifyRecaptcha }));
vi.mock("@/lib/tenant", async (orig) => {
  const actual = await orig<typeof import("@/lib/tenant")>();
  return { ...actual, forTenant: (ctx: Parameters<typeof actual.forTenant>[0]) => actual.forTenant(ctx, m.db.current as never) };
});
vi.mock("@/lib/waitlist/postSignup", () => ({ buildSharePayload: vi.fn(async (_c: unknown, _camp: unknown, s: { referralLink: string }) => ({ rank: 3, referralLink: s.referralLink })) }));
vi.mock("@/lib/waitlist/leaderboard", () => ({ getLeaderboard: vi.fn(async () => [{ name: "M***", referrals: 2 }]) }));

import { handlePageLeaderboard, handlePageStatus } from "./pageReads";
import { deterministicSignupId } from "@/lib/waitlist/identifiers";

const ORIGIN = "https://shop.fernhill.test";
const CTX = { tenantId: "ten_A", region: "us", source: "api_key" };
const check = (over: Record<string, unknown> = {}) => ({ ok: true, ctx: CTX, key: { keyId: "ygp_x", campaignId: "spring" }, origin: ORIGIN, test: false, allowedOrigins: [ORIGIN], ...over });

function world(campaign: Record<string, unknown> = {}) {
  const db = new FakeFirestore();
  db.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring list", configurationStyleJson: {}, hideCounts: false, ...campaign });
  db.seed("signups", deterministicSignupId("spring", "maya@example.com"), { tenantId: "ten_A", campaignId: "spring", email: "maya@example.com", status: "verified_active", referralToken: "REF", referralLink: `${ORIGIN}/launch?ref=REF` });
  db.seed("signups", deterministicSignupId("spring", "sam@example.com"), { tenantId: "ten_A", campaignId: "spring", email: "sam@example.com", status: "unverified", referralToken: "REF2", referralLink: "x" });
  m.db.current = db;
  return db;
}

const statusReq = (body: Record<string, unknown>, origin = ORIGIN) =>
  new Request("https://app.yougrow.test/api/waitlist/spring/status?key=ygp_x", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  m.check = check();
  m.limited = false;
});

describe("Check my place from a page", () => {
  it("finds a confirmed sign-up by address, with reCAPTCHA from the brand's own domains", async () => {
    world();
    const res = await handlePageStatus(statusReq({ email: "Maya@Example.com", recaptchaToken: "t" }), "spring");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(await res.json()).toMatchObject({ status: "verified_active", referralToken: "REF", rank: 3 });
    expect(m.verifyRecaptcha).toHaveBeenCalledWith("t", "status", { allowedHosts: ["shop.fernhill.test"] });
  });

  it("finds a sign-up by the referral token a confirm link lands with, without reCAPTCHA", async () => {
    world();
    const res = await handlePageStatus(statusReq({ referralToken: "REF" }), "spring");
    expect(await res.json()).toMatchObject({ status: "verified_active", referralLink: `${ORIGIN}/launch?ref=REF` });
    expect(m.verifyRecaptcha).not.toHaveBeenCalled();
    expect(await (await handlePageStatus(statusReq({ referralToken: "REF2" }), "spring")).json()).toMatchObject({ status: "unverified" });
    expect((await handlePageStatus(statusReq({ referralToken: "nope" }), "spring")).status).toBe(404);
  });

  it("asks for an address or a referral token, never both or neither", async () => {
    world();
    expect((await handlePageStatus(statusReq({}), "spring")).status).toBe(400);
    expect((await handlePageStatus(statusReq({ email: "maya@example.com", referralToken: "REF" }), "spring")).status).toBe(400);
    expect((await handlePageStatus(statusReq({ email: "maya@example.com", extra: 1 }), "spring")).status).toBe(400);
  });

  it("reads only tests on a test page, never a real sign-up", async () => {
    const db = world();
    m.check = check({ origin: "http://localhost:5500", test: true });
    expect((await handlePageStatus(statusReq({ email: "maya@example.com" }, "http://localhost:5500"), "spring")).status).toBe(404);
    db.seed("test_signups", deterministicSignupId("spring", "maya@example.com"), {
      tenantId: "ten_A",
      campaignId: "spring",
      email: "maya@example.com",
      status: "verified_active",
      referralToken: "TREF",
      referralLink: "http://localhost:5500/?ref=TREF",
      createdAt: new Date().toISOString(),
    });
    const res = await handlePageStatus(statusReq({ email: "maya@example.com" }, "http://localhost:5500"), "spring");
    expect(await res.json()).toMatchObject({ status: "verified_active", test: true, rank: null, referralToken: "TREF" });
    expect(m.verifyRecaptcha).not.toHaveBeenCalled();
  });

  it("answers a link only list as if it weren't there, and passes on refusals and limits", async () => {
    world({ linkOnly: true });
    expect((await handlePageStatus(statusReq({ email: "maya@example.com" }), "spring")).status).toBe(404);
    m.check = { ok: false, error: "origin_not_verified" };
    expect((await handlePageStatus(statusReq({ email: "maya@example.com" }), "spring")).status).toBe(403);
    m.check = check();
    m.limited = true;
    expect((await handlePageStatus(statusReq({ email: "maya@example.com" }), "spring")).status).toBe(429);
  });
});

describe("the leaderboard on a page", () => {
  const lbReq = () => new Request("https://app.yougrow.test/api/waitlist/spring/leaderboard?key=ygp_x", { headers: { origin: ORIGIN } });

  it("answers the masked leaderboard, cached and varying by origin", async () => {
    world();
    const res = await handlePageLeaderboard(lbReq(), "spring");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ leaderboard: [{ name: "M***", referrals: 2 }] });
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=60, stale-while-revalidate=120");
    expect(res.headers.get("vary")).toBe("Origin");
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("refuses a link only list and a refused page", async () => {
    world({ linkOnly: true });
    expect((await handlePageLeaderboard(lbReq(), "spring")).status).toBe(404);
    m.check = { ok: false, error: "page_key_unknown" };
    expect((await handlePageLeaderboard(lbReq(), "spring")).status).toBe(403);
  });
});
