import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getPageKey } from "@/lib/tenant";
import { handleGetPageKey, handleMakePageKey, handleReplacePageKey } from "./pageKeyAdmin";
import { __resetPageKeyCaches, resolvePageKey } from "./pageKeys";

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const other = { ...admin, tenantId: "ten_B" };
const NOW = Date.parse("2026-12-12T10:00:00Z");

const req = (method: string, headers: Record<string, string> = {}) =>
  new Request("https://yougrow.test/api/admin/campaigns/spring/page-key", {
    method,
    headers: { host: "yougrow.test", ...headers },
  });

function world() {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_A", {
    tenantName: "Fernhill Plants",
    rootDomain: "fernhill.test",
    status: "active",
    region: "us",
    allowedOrigins: ["https://shop.fernhill.test", "https://yougrow.test", "https://fernhill.test"],
    billingTier: "free",
    ownerId: "usr_1",
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
  });
  db.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring list" });
  db.seed("campaigns", "updates", { tenantId: "ten_A", waitlistName: "Investor updates", linkOnly: true });
  return { db, deps: { db, nowMs: NOW } };
}

type Body = { key: { keyId: string; createdAt: string; replacedAt: string | null } | null; origins?: string[]; scriptUrl?: string; error?: string };
const json = async (res: Response) => (await res.json()) as Body;

beforeEach(() => {
  vi.clearAllMocks();
  __resetPageKeyCaches();
  vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("page key admin", () => {
  it("makes a key, shows it with the verified domains and the script, and refuses a second", async () => {
    const w = world();
    const empty = await json(await handleGetPageKey(req("GET"), "spring", w.deps));
    expect(empty.key).toBeNull();
    expect(empty.origins).toEqual(["https://fernhill.test", "https://shop.fernhill.test"]);
    expect(empty.scriptUrl).toBe("https://yougrow.test/sites.js");

    const res = await handleMakePageKey(req("POST"), "spring", w.deps);
    expect(res.status).toBe(201);
    const made = await json(res);
    expect(made.key?.keyId).toMatch(/^ygp_/);
    expect(await getPageKey(made.key!.keyId, w.db)).toMatchObject({ tenantId: "ten_A", campaignId: "spring" });
    expect((await json(await handleGetPageKey(req("GET"), "spring", w.deps))).key?.keyId).toBe(made.key!.keyId);

    const again = await handleMakePageKey(req("POST"), "spring", w.deps);
    expect(again.status).toBe(409);
    expect((await json(again)).error).toBe("key_exists");
  });

  it("replaces the key, and the old one stops", async () => {
    const w = world();
    const made = await json(await handleMakePageKey(req("POST"), "spring", w.deps));
    await resolvePageKey(made.key!.keyId, NOW, w.db);
    const res = await handleReplacePageKey(req("POST"), "spring", w.deps);
    expect(res.status).toBe(200);
    const replaced = await json(res);
    expect(replaced.key?.keyId).not.toBe(made.key!.keyId);
    expect(replaced.key?.replacedAt).toBe("2026-12-12T10:00:00.000Z");
    expect(await resolvePageKey(made.key!.keyId, NOW, w.db)).toBeNull();
    expect(await resolvePageKey(replaced.key!.keyId, NOW, w.db)).not.toBeNull();
  });

  it("has nothing to replace before a key is made", async () => {
    const w = world();
    const res = await handleReplacePageKey(req("POST"), "spring", w.deps);
    expect(res.status).toBe(404);
    expect((await json(res)).error).toBe("no_key");
  });

  it("answers 503 while the switch is off, and makes nothing", async () => {
    const w = world();
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "");
    for (const res of [
      await handleGetPageKey(req("GET"), "spring", w.deps),
      await handleMakePageKey(req("POST"), "spring", w.deps),
      await handleReplacePageKey(req("POST"), "spring", w.deps),
    ]) {
      expect(res.status).toBe(503);
      expect((await json(res)).error).toBe("sites_page_keys_disabled");
    }
    expect(w.db.raw("launch_page_keys", "spring")).toBeUndefined();
  });

  it("needs a sign-in, and an admin to make or replace", async () => {
    const w = world();
    session.getAdminContext.mockResolvedValue(null);
    expect((await handleGetPageKey(req("GET"), "spring", w.deps)).status).toBe(401);
    expect((await handleMakePageKey(req("POST"), "spring", w.deps)).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await handleGetPageKey(req("GET"), "spring", w.deps)).status).toBe(200);
    expect((await handleMakePageKey(req("POST"), "spring", w.deps)).status).toBe(403);
    expect((await handleReplacePageKey(req("POST"), "spring", w.deps)).status).toBe(403);
    expect(w.db.raw("launch_page_keys", "spring")).toBeUndefined();
  });

  it("never gives a link only list a key", async () => {
    const w = world();
    const res = await handleMakePageKey(req("POST"), "updates", w.deps);
    expect(res.status).toBe(409);
    expect((await json(res)).error).toBe("link_only_list");
    expect((await handleGetPageKey(req("GET"), "updates", w.deps)).status).toBe(409);
  });

  it("refuses another brand's launch and a request from another site", async () => {
    const w = world();
    session.getAdminContext.mockResolvedValue(other);
    expect((await handleMakePageKey(req("POST"), "spring", w.deps)).status).toBe(404);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleMakePageKey(req("POST", { origin: "https://evil.test" }), "spring", w.deps)).status).toBe(403);
    expect(w.db.raw("launch_page_keys", "spring")).toBeUndefined();
  });
});
