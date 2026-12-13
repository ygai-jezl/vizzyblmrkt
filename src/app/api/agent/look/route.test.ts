import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTenantLook } from "@/lib/tenant/control";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Vizzy's read of the brand's look: switch, then the signed token, then the token's brand only.
const auth = vi.hoisted(() => ({ isCanvasAuthConfigured: vi.fn(() => true), verifyCanvasContext: vi.fn(), tenantContextFromCanvasToken: vi.fn() }));
vi.mock("@/lib/canvas/auth", () => auth);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/admin/brandLogos", () => ({ listLogos: async () => [] }));
vi.mock("@/lib/admin/brandFonts", () => ({ listBrandFonts: async () => [] }));

const { GET } = await import("./route");
const ctx = { tenantId: "ten_A", region: "us", source: "agent", userId: "usr_m", role: "member" };
const get = () => new Request("http://localhost/api/agent/look?tenantId=ten_B", { headers: { "x-canvas-context": "tok", host: "localhost" } });

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SITES_LOOKS_ENABLED", "true");
  auth.verifyCanvasContext.mockReturnValue({ ok: true, claims: {} });
  auth.tenantContextFromCanvasToken.mockReturnValue(ctx);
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
      ...(id === "ten_B" ? { look: { key: "dark", at: "2026-12-13T00:00:00.000Z" } } : {}),
    });
  }
  store.db = db;
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/agent/look", () => {
  it("is unavailable with its switch off and 401s a bad token, before reading anything", async () => {
    vi.stubEnv("SITES_LOOKS_ENABLED", "");
    expect((await GET(get())).status).toBe(503);
    vi.stubEnv("SITES_LOOKS_ENABLED", "true");
    auth.isCanvasAuthConfigured.mockReturnValueOnce(false);
    expect(await (await GET(get())).json()).toEqual({ error: "canvas_auth_unconfigured" });
    auth.verifyCanvasContext.mockReturnValueOnce({ ok: false, error: "expired" });
    expect((await GET(get())).status).toBe(401);
    expect(auth.tenantContextFromCanvasToken).not.toHaveBeenCalled();
  });

  it("says no look is picked yet, with the six looks and no links, for the token's brand only", async () => {
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.look).toBeNull();
    expect(body.noLook).toBe("No look yet. Pick one on Brand › Look.");
    expect(body.links).toBeNull();
    expect(body.looks.map((l: { key: string }) => l.key)).toEqual(["clean", "bold", "dark", "paper", "showcase", "friendly"]);
    expect(body.looks.filter((l: { decks: boolean }) => !l.decks).map((l: { key: string }) => l.key)).toEqual(["showcase", "friendly"]);
    expect(body.colour).toEqual({ hex: "#2F5D46", name: "Fern" });
    expect(body).toMatchObject({ canPick: false, url: "/admin/brand-kit/look" });
  });

  it("gives the picked look, its line, whether decks use it and the two links", async () => {
    await setTenantLook("ten_A", { key: "friendly", by: "usr_admin" }, db);
    let body = await (await GET(get())).json();
    expect(body.look).toMatchObject({ key: "friendly", label: "Friendly", decks: false });
    expect(body.look.line).toContain("Pages only");
    expect(body.noLook).toBeUndefined();
    expect(body.links.css).toBe("http://localhost/looks/ten_A/look.css");
    expect(body.links.tokens).toMatch(/\/looks\/ten_A\/look\.tokens\.json$/);

    await setTenantLook("ten_A", { key: "bold", by: "usr_admin" }, db);
    body = await (await GET(get())).json();
    expect(body.look).toMatchObject({ key: "bold", label: "Bold", decks: true });
  });
});
