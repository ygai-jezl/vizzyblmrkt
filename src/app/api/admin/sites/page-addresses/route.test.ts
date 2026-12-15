import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { PAGE_TAG_CHECK_LIMIT } from "@/lib/sites/pageAddresses";

// Page addresses on Page & widget: origin, switch, sign-in, admin for changes, a strict body, a
// per-brand limit, and only ever the signed-in brand's addresses. The page read is faked: no
// request leaves the test.

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
const pages = vi.hoisted(() => ({ html: null as string | null, read: vi.fn() }));
vi.mock("@/lib/security/ssrf", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/security/ssrf")>()),
  safeFetch: (url: string, _init: unknown, opts: { allowedOrigins?: readonly string[] }) => {
    pages.read(url, opts.allowedOrigins);
    return Promise.resolve(pages.html === null ? new Response("gone", { status: 404 }) : new Response(pages.html, { headers: { "content-type": "text/html; charset=utf-8" } }));
  },
}));

const list = await import("./route");
const check = await import("./check/route");

const ORIGIN = "https://fernhill.base44.app";
const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const adminB = { ...admin, tenantId: "ten_B", userId: "usr_b" };

const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("https://yougrow.test/api/admin/sites/page-addresses", {
    method,
    headers: { "content-type": "application/json", host: "yougrow.test", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const checkReq = (body: unknown) => new Request("https://yougrow.test/api/admin/sites/page-addresses/check", { method: "POST", headers: { "content-type": "application/json", host: "yougrow.test" }, body: JSON.stringify(body) });

function tenant(name: string) {
  return {
    tenantName: name,
    rootDomain: `${name.toLowerCase()}.example`,
    status: "active",
    region: "us",
    allowedOrigins: [`https://${name.toLowerCase()}.example`],
    ownerId: "usr_owner",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  };
}

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitState();
  db = new FakeFirestore();
  db.seed("tenants", "ten_A", tenant("Fernhill"));
  db.seed("tenants", "ten_B", tenant("Other"));
  store.db = db;
  pages.html = null;
  vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "true");
  vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

async function brand(id = "ten_A") {
  return db.raw("tenants", id) ?? {};
}

describe("the gate", () => {
  it("503s with the switch off, before sign-in", async () => {
    vi.stubEnv("SITES_TAG_VERIFY_ENABLED", "");
    expect((await list.GET(req("GET"))).status).toBe(503);
    expect((await list.POST(req("POST", { address: ORIGIN }))).status).toBe(503);
    expect((await check.POST(checkReq({ origin: ORIGIN }))).status).toBe(503);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("503s with page keys off, since the switch needs them", async () => {
    vi.stubEnv("SITES_PAGE_KEYS_ENABLED", "");
    expect((await list.POST(req("POST", { address: ORIGIN }))).status).toBe(503);
  });

  it("refuses a cross site call before anything else", async () => {
    const res = await list.POST(req("POST", { address: ORIGIN }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401s without sign-in", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await list.GET(req("GET"))).status).toBe(401);
    expect((await list.POST(req("POST", { address: ORIGIN }))).status).toBe(401);
  });

  it("lets a member look, and only an admin add, check or remove", async () => {
    session.getAdminContext.mockResolvedValue(member);
    expect((await list.GET(req("GET"))).status).toBe(200);
    expect((await list.POST(req("POST", { address: ORIGIN }))).status).toBe(403);
    expect((await check.POST(checkReq({ origin: ORIGIN }))).status).toBe(403);
    expect((await list.DELETE(req("DELETE", { origin: ORIGIN }))).status).toBe(403);
    expect((await brand()).pageTagClaims).toBeUndefined();
  });
});

describe("the body", () => {
  it("400s on a missing, extra or damaged field, and on an address that can't be added", async () => {
    for (const body of [null, {}, { address: "" }, { address: ORIGIN, tenantId: "ten_B" }, { address: 42 }]) {
      expect((await list.POST(req("POST", body))).status, JSON.stringify(body)).toBe(400);
    }
    expect(await (await list.POST(req("POST", { address: "http://fernhill.base44.app" }))).json()).toEqual({ error: "not_https" });
    expect(await (await list.POST(req("POST", { address: "localhost" }))).json()).toEqual({ error: "reserved" });
    for (const body of [{ origin: "fernhill.base44.app" }, { origin: `${ORIGIN}/` }, { origin: "http://fernhill.base44.app" }, { origin: ORIGIN, x: 1 }]) {
      expect((await check.POST(checkReq(body))).status, JSON.stringify(body)).toBe(400);
      expect((await list.DELETE(req("DELETE", body))).status, JSON.stringify(body)).toBe(400);
    }
    expect(pages.read).not.toHaveBeenCalled();
  });
});

describe("add, check and remove", () => {
  it("adds an address waiting for its tag, proves it when the tag is in the head, then removes it", async () => {
    const added = await list.POST(req("POST", { address: "fernhill.base44.app" }));
    expect(added.status).toBe(201);
    const { address } = (await added.json()) as { address: { origin: string; state: string; tag: string } };
    expect(address).toMatchObject({ origin: ORIGIN, state: "pending" });
    expect(pages.read).not.toHaveBeenCalled();

    pages.html = `<html><head>${address.tag}</head><body></body></html>`;
    const checked = await check.POST(checkReq({ origin: ORIGIN }));
    expect(checked.status).toBe(200);
    expect(await checked.json()).toMatchObject({ result: "found", address: { state: "proven" }, addresses: [{ origin: ORIGIN, state: "proven" }] });
    expect(pages.read).toHaveBeenCalledWith(`${ORIGIN}/`, [ORIGIN]);
    expect((await brand()).pageTagOrigins).toEqual([ORIGIN]);
    expect((await brand()).allowedOrigins).toEqual(["https://fernhill.example"]);

    const again = await list.POST(req("POST", { address: ORIGIN }));
    expect(again.status).toBe(200);

    const removed = await list.DELETE(req("DELETE", { origin: ORIGIN }));
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ addresses: [] });
    expect((await brand()).pageTagOrigins).toEqual([]);
  });

  it("says what a check found when the tag isn't in the head", async () => {
    const { address } = (await (await list.POST(req("POST", { address: ORIGIN }))).json()) as { address: { tag: string } };
    pages.html = `<html><head></head><body>${address.tag}</body></html>`;
    expect(await (await check.POST(checkReq({ origin: ORIGIN }))).json()).toMatchObject({ result: "not_in_head", address: { state: "pending" } });
  });

  it("409s on an address another brand holds, or the brand's own verified domain", async () => {
    expect(await (await list.POST(req("POST", { address: "other.example" }))).json()).toEqual({ error: "taken" });
    expect(await (await list.POST(req("POST", { address: "fernhill.example" }))).json()).toEqual({ error: "already_verified" });
  });

  it("never lets one brand see, check or remove another's address", async () => {
    await list.POST(req("POST", { address: ORIGIN }));
    session.getAdminContext.mockResolvedValue(adminB);
    expect(await (await list.GET(req("GET"))).json()).toEqual({ addresses: [] });
    expect((await check.POST(checkReq({ origin: ORIGIN }))).status).toBe(404);
    expect((await list.DELETE(req("DELETE", { origin: ORIGIN }))).status).toBe(404);
    expect(pages.read).not.toHaveBeenCalled();
    session.getAdminContext.mockResolvedValue(admin);
    expect(await (await list.GET(req("GET"))).json()).toMatchObject({ addresses: [{ origin: ORIGIN, state: "pending" }] });
    expect((await brand("ten_B")).pageTagClaims).toBeUndefined();
  });

  it("429s past the brand's check limit, reading nothing more", async () => {
    await list.POST(req("POST", { address: ORIGIN }));
    for (let i = 0; i < PAGE_TAG_CHECK_LIMIT.burstLimit; i += 1) expect((await check.POST(checkReq({ origin: ORIGIN }))).status).toBe(200);
    const reads = pages.read.mock.calls.length;
    const limited = await check.POST(checkReq({ origin: ORIGIN }));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "too_many_calls" });
    expect(pages.read.mock.calls.length).toBe(reads);
  });
});
