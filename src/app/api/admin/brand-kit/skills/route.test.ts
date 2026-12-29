import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand › Skills: origin, switch, sign-in, plan, then who may do it. The store does the rest.
const session = vi.hoisted(() => ({ getAdminContextWithHome: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({
  listSkills: vi.fn(async () => []),
  createSkill: vi.fn(),
  saveSkill: vi.fn(),
  goBack: vi.fn(),
  turnOn: vi.fn(),
  turnOff: vi.fn(),
  declineVersion: vi.fn(),
  removeSkill: vi.fn(),
  exportSkill: vi.fn(),
}));
vi.mock("@/lib/brandSkills/store", () => store);
const uses = vi.hoisted(() => ({ markNotForThis: vi.fn(async () => ({ ok: true, value: null })), markNotForPiece: vi.fn(async () => ({ ok: true, value: null })) }));
vi.mock("@/lib/brandSkills/uses", () => uses);
const plans = vi.hoisted(() => ({ brandCanUse: vi.fn(async () => true) }));
vi.mock("@/lib/plans/brandAccess", () => plans);
const review = vi.hoisted(() => ({ forgetReviewCount: vi.fn() }));
vi.mock("@/lib/review/summary", () => review);
const live = vi.hoisted(() => ({ isBrandAdminLive: vi.fn(async () => true) }));
vi.mock("@/lib/tenant", () => ({ ...live, verifiedPersonOf: (s: { ctx: { userId?: string } }) => (s.ctx.userId ? { userId: s.ctx.userId } : null) }));

const { GET, POST } = await import("./route");
const { PUT, DELETE } = await import("./[skillId]/route");
const on = await import("./[skillId]/on/route");
const decline = await import("./[skillId]/decline/route");
const back = await import("./[skillId]/back/route");
const notForThis = await import("./[skillId]/not-for-this/route");
const exported = await import("./[skillId]/export/route");

const ID = `bs_${"a".repeat(32)}`;
const USE = `bsu_${"b".repeat(32)}`;
const PIECE = { workspaceId: "ws_1", planId: "plan_1", nodeId: "n1" };
const params = { params: Promise.resolve({ skillId: ID }) };
const WORDS = { name: " Product  drop ", description: "Use when restocking", jobs: ["posts"], instructions: "Go.\r\nNow." };
const CLEAN = { ...WORDS, name: "Product drop", instructions: "Go.\nNow." };
const ctx = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "admin" };
const req = (method: string, body?: unknown, headers: Record<string, string> = {}, path = "") =>
  new Request(`http://localhost/api/admin/brand-kit/skills${path}`, { method, headers: { host: "localhost", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

const every = () => [
  GET(req("GET")),
  POST(req("POST", WORDS)),
  PUT(req("PUT", { ...WORDS, base: 1 }), params),
  DELETE(req("DELETE"), params),
  on.PUT(req("PUT", { version: 1 }), params),
  on.DELETE(req("DELETE"), params),
  decline.POST(req("POST", { version: 1 }), params),
  back.POST(req("POST", { to: 1, base: 2 }), params),
  exported.GET(req("GET"), params),
  notForThis.POST(req("POST", { use: USE }), params),
  notForThis.POST(req("POST", { use: null, piece: PIECE }), params),
];
const untouched = () => [...Object.values(store), ...Object.values(uses)].forEach((fn) => expect(fn).not.toHaveBeenCalled());

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
  session.getAdminContextWithHome.mockResolvedValue({ ctx, homeTenantId: "ten_A", homeRole: "admin" });
  plans.brandCanUse.mockResolvedValue(true);
  live.isBrandAdminLive.mockResolvedValue(true);
  for (const fn of [store.createSkill, store.saveSkill, store.goBack, store.turnOn, store.turnOff, store.declineVersion]) fn.mockResolvedValue({ ok: true, value: { id: ID } });
  store.removeSkill.mockResolvedValue({ ok: true, value: null });
  store.exportSkill.mockResolvedValue({ ok: true, value: { filename: "product-drop.zip", zip: new Uint8Array([80, 75]) } });
});
afterEach(() => vi.unstubAllEnvs());

describe("the Skills APIs", () => {
  it("answer off with the switch off, before sign-in", async () => {
    vi.stubEnv("BRAND_SKILLS_ENABLED", "");
    for (const res of await Promise.all(every())) {
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "brand_skills_disabled" });
    }
    expect(session.getAdminContextWithHome).not.toHaveBeenCalled();
    untouched();
  });

  it("refuse someone signed out, another site, and a brand without it", async () => {
    session.getAdminContextWithHome.mockResolvedValueOnce(null);
    expect((await GET(req("GET"))).status).toBe(401);
    expect((await POST(req("POST", WORDS, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    plans.brandCanUse.mockResolvedValue(false);
    for (const res of await Promise.all(every())) expect(await res.json()).toEqual({ error: "not_included" });
    untouched();
  });

  it("let a member write, save, go back and export, and say they aren't an admin", async () => {
    live.isBrandAdminLive.mockResolvedValue(false);
    expect((await POST(req("POST", WORDS))).status).toBe(201);
    expect(store.createSkill).toHaveBeenCalledWith(ctx, CLEAN, { admin: false });
    expect((await PUT(req("PUT", { ...WORDS, base: 3 }), params)).status).toBe(200);
    expect(store.saveSkill).toHaveBeenCalledWith(ctx, ID, CLEAN, 3, { admin: false });
    expect((await back.POST(req("POST", { to: 1, base: 2 }), params)).status).toBe(200);
    expect((await exported.GET(req("GET"), params)).status).toBe(200);
    expect(review.forgetReviewCount).toHaveBeenCalledTimes(3);
  });

  it("take Not for this from anyone in the brand, for one use by its id", async () => {
    live.isBrandAdminLive.mockResolvedValue(false);
    expect((await notForThis.POST(req("POST", { use: USE }), params)).status).toBe(200);
    expect(uses.markNotForThis).toHaveBeenCalledWith(ctx, ID, USE);
    expect((await notForThis.POST(req("POST", { use: "../x" }), params)).status).toBe(400);
    expect(review.forgetReviewCount).not.toHaveBeenCalled();
  });

  it("take it for a piece a writer made too, with or without a kept use, and nothing that isn't an id", async () => {
    live.isBrandAdminLive.mockResolvedValue(false);
    for (const use of [USE, null]) {
      expect((await notForThis.POST(req("POST", { use, piece: PIECE }), params)).status).toBe(200);
      expect(uses.markNotForPiece).toHaveBeenLastCalledWith(ctx, ID, use, PIECE);
    }
    expect(uses.markNotForThis).not.toHaveBeenCalled();
    vi.clearAllMocks();
    for (const bad of [{ use: null }, { piece: PIECE }, { use: USE, piece: { ...PIECE, nodeId: "a/b" } }, { use: USE, piece: { workspaceId: "ws_1" } }]) {
      expect((await notForThis.POST(req("POST", bad), params)).status).toBe(400);
    }
    untouched();
  });

  it("refuse to turn one on or off for someone whose session still says admin but who no longer is", async () => {
    live.isBrandAdminLive.mockResolvedValue(false);
    expect((await on.PUT(req("PUT", { version: 1 }), params)).status).toBe(403);
    expect((await on.DELETE(req("DELETE"), params)).status).toBe(403);
    expect(store.turnOn).not.toHaveBeenCalled();
    expect((await decline.POST(req("POST", { version: 1 }), params)).status).toBe(403);
    expect(store.turnOff).not.toHaveBeenCalled();
    expect(store.declineVersion).not.toHaveBeenCalled();
  });

  it("turn on the version the admin read, and pass on why not", async () => {
    expect((await on.PUT(req("PUT", { version: 4 }), params)).status).toBe(200);
    expect(store.turnOn).toHaveBeenCalledWith(ctx, ID, 4);
    store.turnOn.mockResolvedValue({ ok: false, status: 409, error: "newer_version" });
    const res = await on.PUT(req("PUT", { version: 4 }), params);
    expect([res.status, await res.json()]).toEqual([409, { error: "newer_version" }]);
  });

  it("refuse words that can't be saved, and a brand named in the body changes nothing", async () => {
    for (const bad of [{ ...WORDS, name: " " }, { ...WORDS, instructions: "" }, { ...WORDS, jobs: ["nope"] }, null]) expect((await POST(req("POST", bad))).status).toBe(400);
    expect((await PUT(req("PUT", WORDS), params)).status).toBe(400);
    await POST(req("POST", { ...WORDS, tenantId: "ten_B" }));
    expect(store.createSkill).toHaveBeenCalledTimes(1);
    expect(store.createSkill).toHaveBeenCalledWith(ctx, CLEAN, { admin: true });
  });

  it("download a .zip, of a named version when asked", async () => {
    const res = await exported.GET(req("GET", undefined, {}, "/x/export?version=2"), params);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="product-drop.zip"');
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([80, 75]));
    expect(store.exportSkill).toHaveBeenCalledWith(ctx, ID, 2);
    expect((await exported.GET(req("GET", undefined, {}, "/x/export?version=abc"), params)).status).toBe(400);
  });
});
