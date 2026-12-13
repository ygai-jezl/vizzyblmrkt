import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Brand › Look: switch, then sign-in, then admin to save; a strict body; only this brand changes.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/admin/brandLogos", () => ({ listLogos: async () => [] }));
vi.mock("@/lib/admin/brandFonts", () => ({ listBrandFonts: async () => [] }));

const { GET, PUT } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const put = (body: unknown, origin = "http://localhost") =>
  new Request("http://localhost/api/admin/brand-kit/look", {
    method: "PUT",
    headers: { "content-type": "application/json", origin, host: "localhost" },
    body: JSON.stringify(body),
  });

const get = () => new Request("http://localhost/api/admin/brand-kit/look", { headers: { host: "localhost" } });

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SITES_LOOKS_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  db = new FakeFirestore();
  for (const id of ["ten_A", "ten_B"]) {
    db.seed("tenants", id, {
      tenantName: `Example ${id}`,
      rootDomain: "example.com",
      status: "active",
      region: "us",
      allowedOrigins: ["https://example.com"],
      billingTier: "mvp_free",
      ownerId: "usr_owner",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
      brandKit: { palette: [{ hex: "#2F5D46", role: "primary", name: "Fern" }] },
    });
  }
  store.db = db;
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/brand-kit/look", () => {
  it("503s with the switch off, before anything else", async () => {
    vi.stubEnv("SITES_LOOKS_ENABLED", "");
    expect((await GET(get())).status).toBe(503);
    expect((await PUT(put({ key: "bold" }))).status).toBe(503);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401s signed out; a member can read but not save", async () => {
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await PUT(put({ key: "bold" }))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await PUT(put({ key: "bold" }))).status).toBe(403);
    const res = await GET(get());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.look).toMatchObject({ key: null, links: null, colour: { hex: "#2F5D46", name: "Fern" } });
    expect(body.look.choices).toHaveLength(6);
  });

  it("refuses another origin, an unknown key and extra fields", async () => {
    expect((await PUT(put({ key: "bold" }, "https://evil.example.com"))).status).toBe(403);
    expect((await PUT(put({ key: "neon" }))).status).toBe(400);
    expect((await PUT(put({ key: "bold", tenantId: "ten_B" }))).status).toBe(400);
    expect((await PUT(put(null))).status).toBe(400);
    expect(db.raw("tenants", "ten_A")!.look).toBeUndefined();
  });

  it("saves the look for this brand only, with who picked it, and answers with the view", async () => {
    const res = await PUT(put({ key: "bold" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.look).toMatchObject({ key: "bold", label: "Bold", decks: true });
    // Absolute, from the address the request came to, while no platform origin is set.
    expect(body.look.links).toEqual({ css: "http://localhost/looks/ten_A/look.css", tokens: "http://localhost/looks/ten_A/look.tokens.json" });
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.example.com/");
    expect((await (await GET(get())).json()).look.links.css).toBe("https://app.example.com/looks/ten_A/look.css");
    expect(db.raw("tenants", "ten_A")).toMatchObject({ look: { key: "bold", by: "usr_admin" }, raiseDeckLook: "bold" });
    expect(db.raw("tenants", "ten_B")!.look).toBeUndefined();
    expect(db.raw("tenants", "ten_B")!.raiseDeckLook).toBeUndefined();
  });
});
