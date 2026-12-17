import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { applicationCreate } from "@/lib/raise/applications/api";

// The cap table's figures for one application's money questions (RAISE_CAP_TABLE_ENABLED): the
// switches, then sign in. Any member reads; nothing is kept. Made-up brands only, and no
// connection, so no tool is ever called.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const route = await import("./route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" } as const;
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.test" } as const;
const SWITCHES = ["RAISE_KIT_ENABLED", "RAISE_APPLICATIONS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_CAP_TABLE_ENABLED"];
const req = (id: string) => new Request(`http://localhost/api/admin/raise/applications/${id}/cap-table`, { method: "GET" });
const call = (id: string) => route.GET(req(id), { params: Promise.resolve({ applicationId: id }) });
let id: string;

beforeEach(async () => {
  vi.clearAllMocks();
  store.db = new FakeFirestore();
  for (const k of SWITCHES) vi.stubEnv(k, "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  session.getAdminContext.mockResolvedValue(admin);
  const made = await applicationCreate(admin, { name: "Spring accelerator", paste: "1. How much have you raised to date?" }, { db: store.db as FakeFirestore, granted: async () => true, limited: async () => false });
  id = (made.body as { id: string }).id;
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/raise/applications/[applicationId]/cap-table", () => {
  it("404s with any switch it needs off, before sign in", async () => {
    for (const k of ["RAISE_CAP_TABLE_ENABLED", "RAISE_APPLICATIONS_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_KIT_ENABLED"]) {
      for (const on of SWITCHES) vi.stubEnv(on, "true");
      vi.stubEnv(k, "false");
      session.getAdminContext.mockResolvedValue(null);
      expect((await call(id)).status, k).toBe(404);
    }
  });

  it("401s signed out", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await call(id)).status).toBe(401);
  });

  it("lets a member read it, with nothing to offer when no cap table is connected", async () => {
    session.getAdminContext.mockResolvedValue(member);
    const res = await call(id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { version: number; capTable: string; questions: Array<{ capTable?: string[] }> };
    expect(body).toMatchObject({ version: 1, capTable: { state: "none" } });
    expect(body.questions.some((q) => q.capTable)).toBe(false);
  });

  it("404s for an application that isn't the brand's: one made under another brand, asked for as this one", async () => {
    const other = { ...admin, tenantId: "ten_other", userId: "usr_other" } as const;
    const made = await applicationCreate(other, { name: "Autumn grant", paste: "1. What do you do?" }, { db: store.db as FakeFirestore, granted: async () => true, limited: async () => false });
    const theirs = (made.body as { id: string }).id;
    expect(made.status).toBe(201);
    expect((await call(theirs)).status).toBe(404);
    // The same id is found by its own brand.
    session.getAdminContext.mockResolvedValue(other);
    expect((await call(theirs)).status).toBe(200);
  });
});
