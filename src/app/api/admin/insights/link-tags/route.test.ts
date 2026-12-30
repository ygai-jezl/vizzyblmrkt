import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Tag the links in what I send: switch, then sign-in, then admin; a strict body; only this brand changes.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));

const { PUT } = await import("./route");
const { getTenantById } = await import("@/lib/tenant");
const { linkTagsOn } = await import("@/lib/linkTags/flags");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const put = (body: unknown, origin = "http://localhost") =>
  new Request("http://localhost/api/admin/insights/link-tags", {
    method: "PUT",
    headers: { "content-type": "application/json", origin, host: "localhost" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

let db: FakeFirestore;
const saved = (id: string) => db.raw("tenants", id)?.linkTags;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LINK_TAGS_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  db = new FakeFirestore();
  for (const id of ["ten_A", "ten_B"]) {
    db.seed("tenants", id, {
      tenantName: `Example ${id}`,
      rootDomain: "harbourkiln.example",
      status: "active",
      region: "us",
      allowedOrigins: ["https://harbourkiln.example"],
      billingTier: "mvp_free",
      ownerId: "usr_owner",
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt: "2026-09-01T00:00:00.000Z",
    });
  }
  store.db = db;
});
afterEach(() => vi.unstubAllEnvs());

describe("PUT /api/admin/insights/link-tags", () => {
  it("503s with the switch off, before anyone is looked up, and saves nothing", async () => {
    vi.stubEnv("LINK_TAGS_ENABLED", "");
    expect((await PUT(put({ on: true }))).status).toBe(503);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(saved("ten_A")).toBeUndefined();
  });

  it("401s signed out, 403s a member and another site, and saves nothing", async () => {
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await PUT(put({ on: true }))).status).toBe(401);
    session.getAdminContext.mockResolvedValueOnce({ ...admin, userId: "usr_member", role: "member" });
    expect((await PUT(put({ on: true }))).status).toBe(403);
    expect((await PUT(put({ on: true }, "https://elsewhere.example"))).status).toBe(403);
    expect(saved("ten_A")).toBeUndefined();
  });

  it.each([["no body", "not json"], ["null", null], ["no value", {}], ["a word", { on: "true" }], ["a brand in the body", { on: true, tenantId: "ten_B" }]])(
    "400s %s, and saves nothing",
    async (_name, body) => {
      expect((await PUT(put(body))).status).toBe(400);
      expect(saved("ten_A")).toBeUndefined();
      expect(saved("ten_B")).toBeUndefined();
    },
  );

  it("saves an admin's tick for this brand only, with who and when, and takes it off again", async () => {
    const res = await PUT(put({ on: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ on: true });
    expect(saved("ten_A")).toEqual({ on: true, by: "usr_admin", at: expect.any(String) });
    expect(saved("ten_B")).toBeUndefined();
    expect(linkTagsOn(await getTenantById("ten_A"))).toBe(true);
    expect(linkTagsOn(await getTenantById("ten_B"))).toBe(false);

    expect((await PUT(put({ on: false }))).status).toBe(200);
    expect(saved("ten_A")).toMatchObject({ on: false });
    expect(linkTagsOn(await getTenantById("ten_A"))).toBe(false);
  });

  it("404s when the brand's record is gone", async () => {
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_gone" });
    expect((await PUT(put({ on: true }))).status).toBe(404);
  });
});
