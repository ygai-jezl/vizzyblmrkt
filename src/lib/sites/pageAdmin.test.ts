import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";
import { CHECKS_PER_MINUTE, handleCheckPage, handleConnectPage, handleListPages, handleRemovePage } from "./pageAdmin";
import { __resetSeenPages, launchPageId, recordSeen } from "./launchPages";

// Your pages' admin APIs: origin, switch, sign-in, admin for changes, and only this brand's launch.

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const other = { ...admin, tenantId: "ten_B" };
let nowMs = Date.parse("2026-12-12T10:00:00Z");
const KEY = "ygp_abcdefghijklmnopqrstuvwx";

const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("https://yougrow.test/api/admin/campaigns/spring/pages", {
    method,
    headers: { host: "yougrow.test", "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

function world(html: string | null = `<yg-waitlist key="${KEY}"></yg-waitlist>`) {
  const db = new FakeFirestore();
  const brand = { status: "active", region: "us", billingTier: "free", ownerId: "usr_1", createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" };
  db.seed("tenants", "ten_A", { ...brand, tenantName: "Fernhill Plants", rootDomain: "fernhill.test", allowedOrigins: ["https://shop.fernhill.test"] });
  db.seed("tenants", "ten_B", { ...brand, tenantName: "Other", rootDomain: "other.test", allowedOrigins: [] });
  db.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring list" });
  db.seed("campaigns", "updates", { tenantId: "ten_A", waitlistName: "Investor updates", linkOnly: true });
  db.seed("launch_page_keys", "spring", { tenantId: "ten_A", campaignId: "spring", keyId: KEY, createdAt: "x", updatedAt: "x" });
  const read = vi.fn(async () => html);
  return { db: db as unknown as FirestoreLike, read, deps: { db: db as unknown as FirestoreLike, nowMs, read } };
}

type PageBody = { url: string; found: string; connected: boolean; status: string; lastCheck: { result: string } | null };
type Body = { page?: PageBody; pages?: PageBody[]; error?: string };
const json = async (res: Response) => (await res.json()) as Body;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SITES_PAGES_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  __resetSeenPages();
  nowMs += 120_000; // a fresh minute for the check limit
});
afterEach(() => vi.unstubAllEnvs());

describe("the gate", () => {
  it("is 503 with the switch off, 401 signed out, and refuses a cross-site request", async () => {
    const { deps } = world();
    vi.stubEnv("SITES_PAGES_ENABLED", "");
    expect((await handleListPages(req("GET"), "spring", deps)).status).toBe(503);
    vi.stubEnv("SITES_PAGES_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(null);
    expect((await handleListPages(req("GET"), "spring", deps)).status).toBe(401);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleConnectPage(req("POST", { url: "https://shop.fernhill.test/" }, { origin: "https://evil.test" }), "spring", deps)).status).toBe(403);
  });

  it("lets a member look but not change anything", async () => {
    const { deps } = world();
    session.getAdminContext.mockResolvedValue(member);
    expect((await handleListPages(req("GET"), "spring", deps)).status).toBe(200);
    expect((await handleConnectPage(req("POST", { url: "https://shop.fernhill.test/" }), "spring", deps)).status).toBe(403);
  });

  it("finds only this brand's launch, and never a link only list", async () => {
    const { deps } = world();
    session.getAdminContext.mockResolvedValue(other);
    expect((await handleListPages(req("GET"), "spring", deps)).status).toBe(404);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleListPages(req("GET"), "updates", deps)).status).toBe(409);
  });
});

describe("Connect a page", () => {
  it("checks the page now and lists it with what it shows", async () => {
    const { deps, read } = world();
    const res = await handleConnectPage(req("POST", { url: "shop.fernhill.test/plants?x=1" }), "spring", deps);
    expect(res.status).toBe(201);
    expect((await json(res)).page).toMatchObject({ url: "https://shop.fernhill.test/plants", found: "connected", connected: true, status: "live" });
    expect(read).toHaveBeenCalledWith("https://shop.fernhill.test/plants", ["https://shop.fernhill.test"]);
    const list = await json(await handleListPages(req("GET"), "spring", deps));
    expect(list.pages).toHaveLength(1);
  });

  it("says not verified for another site's page, without reading it", async () => {
    const { deps, read } = world();
    const res = await handleConnectPage(req("POST", { url: "https://elsewhere.test/" }), "spring", deps);
    expect((await json(res)).page?.status).toBe("not_verified");
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses a bad address, plain http, and too many checks in a minute", async () => {
    const { deps } = world();
    expect((await handleConnectPage(req("POST", { nope: 1 }), "spring", deps)).status).toBe(400);
    expect(await json(await handleConnectPage(req("POST", { url: "javascript:alert(1)" }), "spring", deps))).toEqual({ error: "invalid_address" });
    expect(await json(await handleConnectPage(req("POST", { url: "http://shop.fernhill.test/" }), "spring", deps))).toEqual({ error: "https_only" });
    let last = 0;
    for (let i = 0; i <= CHECKS_PER_MINUTE; i += 1) last = (await handleConnectPage(req("POST", { url: `https://shop.fernhill.test/p${i}` }), "spring", deps)).status;
    expect(last).toBe(429);
  });
});

describe("Check again and Remove", () => {
  it("checks a page of this launch again, and takes it off the list", async () => {
    const { db, deps } = world(null);
    await recordSeen({ tenantId: "ten_A", region: "us" }, "spring", "https://shop.fernhill.test/old", { db, nowMs: nowMs - 60 * 24 * 60 * 60_000 });
    const id = launchPageId("spring", "https://shop.fernhill.test/old");
    const checked = await handleCheckPage(req("POST"), "spring", id, deps);
    expect((await json(checked)).page).toMatchObject({ status: "unreachable", lastCheck: { result: "unreachable" } });
    expect((await handleCheckPage(req("POST"), "updates", id, deps)).status).toBe(409);
    expect((await handleRemovePage(req("DELETE"), "spring", "lp:spring:nope", deps)).status).toBe(404);
    expect((await handleRemovePage(req("DELETE"), "spring", id, deps)).status).toBe(200);
    expect((await json(await handleListPages(req("GET"), "spring", deps))).pages).toEqual([]);
  });
});
