import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { CAP_TABLE_COPY } from "@/lib/raise/capTable/words";

// The cap table's lines under the data room's items (RAISE_CAP_TABLE_ENABLED): the switches, then
// sign in. Any member reads; nothing is kept. Made-up brands only, and no connection, so no tool is
// ever called.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));

const route = await import("./route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" };
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.test" };
const req = () => new Request("http://localhost/api/admin/raise/room/cap-table", { method: "GET" });

beforeEach(() => {
  vi.clearAllMocks();
  store.db = new FakeFirestore();
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_CAP_TABLE_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/raise/room/cap-table", () => {
  it("404s with any switch it needs off, before sign in", async () => {
    for (const k of ["RAISE_CAP_TABLE_ENABLED", "RAISE_ROOM_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_KIT_ENABLED"]) {
      for (const on of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_CAP_TABLE_ENABLED"]) vi.stubEnv(on, "true");
      vi.stubEnv(k, "false");
      session.getAdminContext.mockResolvedValue(null);
      const res = await route.GET(req());
      expect(res.status, k).toBe(404);
    }
  });

  it("404s with the cap table off for a signed in admin", async () => {
    vi.stubEnv("RAISE_CAP_TABLE_ENABLED", "false");
    expect((await route.GET(req())).status).toBe(404);
  });

  it("401s signed out", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await route.GET(req())).status).toBe(401);
  });

  it("lets a member read it, and says what to do with no cap table connected", async () => {
    session.getAdminContext.mockResolvedValue(member);
    const res = await route.GET(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ state: "none", lines: { cap_table: CAP_TABLE_COPY.none } });
  });

  it("never counts a brand with no cap table connected against our own limit", async () => {
    limits.isRateLimited.mockResolvedValue(true);
    expect(await (await route.GET(req())).json()).toEqual({ state: "none", lines: { cap_table: CAP_TABLE_COPY.none } });
    const calls = limits.isRateLimited.mock.calls as unknown as Array<[string, { prefix?: string }]>;
    expect(calls.filter((c) => c[1]?.prefix === "raise_cap_table")).toEqual([]);
  });
});
