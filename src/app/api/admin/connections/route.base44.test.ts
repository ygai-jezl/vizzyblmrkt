import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetConnectionCaches } from "@/lib/connect/connectionAuth";

// Connect a product with Built with Base44 (Work task 34, BASE44_CONNECT_ENABLED): the route keeps
// its gates (lifecycle switch, then a cross-site check, then sign-in, then admin to create), and
// passes the choice through to createProductConnection, which decides it.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));

const { GET, POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const otherBrand = { ...admin, tenantId: "ten_B", userId: "usr_other" };

const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/connections", {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
type Listed = { connections: Array<{ name: string; builtWith?: { platform: string; by: string } | null }> };

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  vi.clearAllMocks();
  __resetConnectionCaches();
  store.db = new FakeFirestore();
  for (const k of ["LIFECYCLE_ENABLED", "API_V2_ENABLED", "BASE44_CONNECT_ENABLED"]) vi.stubEnv(k, "true");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/connections with Built with Base44", () => {
  it("503s with Products off, before the session is read", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "false");
    expect((await POST(req("POST", { name: "Fernhill", kind: "custom", builtWith: "base44" }))).status).toBe(503);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuses a cross-site request, a signed out one and a member", async () => {
    const body = { name: "Fernhill", kind: "custom", builtWith: "base44" };
    expect((await POST(req("POST", body, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await POST(req("POST", body))).status).toBe(401);
    session.getAdminContext.mockResolvedValueOnce(member);
    expect((await POST(req("POST", body))).status).toBe(403);
  });

  it("400s for a builder it doesn't know", async () => {
    const res = await POST(req("POST", { name: "Fernhill", kind: "custom", builtWith: "lovable" }));
    expect(res.status).toBe(400);
  });

  it("keeps the choice, lists it, and shows it to no other brand", async () => {
    const res = await POST(req("POST", { name: "Fernhill", kind: "custom", builtWith: "base44" }));
    expect(res.status).toBe(201);
    const made = (await res.json()) as { connection: { builtWith: unknown }; secret: string };
    expect(made.connection.builtWith).toMatchObject({ platform: "base44", appId: null, by: "chosen" });
    expect(made.connection).not.toHaveProperty("secretEnc");

    const listed = (await (await GET(req("GET"))).json()) as Listed;
    expect(listed.connections.map((c) => [c.name, c.builtWith?.platform])).toEqual([["Fernhill", "base44"]]);
    session.getAdminContext.mockResolvedValueOnce(otherBrand);
    expect(((await (await GET(req("GET"))).json()) as Listed).connections).toEqual([]);
  });

  it("ignores the choice with the switch off", async () => {
    vi.stubEnv("BASE44_CONNECT_ENABLED", "false");
    const res = await POST(req("POST", { name: "Fernhill", kind: "custom", builtWith: "base44" }));
    expect(res.status).toBe(201);
    expect(((await res.json()) as { connection: object }).connection).not.toHaveProperty("builtWith");
  });
});
