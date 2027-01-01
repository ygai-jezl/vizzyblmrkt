import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A count typed by hand: same origin, then the switch (404), sign-in (401), admin (403) and a strict
// body (400). src/lib/ideas/counts.test.ts covers the rest; here it is a stub.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const counts = vi.hoisted(() => ({ addCount: vi.fn(), removeCount: vi.fn() }));
vi.mock("@/lib/ideas/counts", async (orig) => ({ ...(await orig<object>()), ...counts }));
const { POST, DELETE } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const MARKET = { what: "Saturday market", n: 14, of: "boxes", on: "2027-02-13" };
const params = { params: Promise.resolve({ campaignId: "dog-biscuits" }) };
const ask = (method: "POST" | "DELETE", body: unknown, headers: Record<string, string> = {}) =>
  (method === "POST" ? POST : DELETE)(new Request("http://localhost/api/admin/campaigns/dog-biscuits/idea/counts", { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), params);
const untouched = () => expect(counts.addCount.mock.calls.length + counts.removeCount.mock.calls.length).toBe(0);

beforeEach(() => {
  vi.clearAllMocks();
  for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED"]) vi.stubEnv(key, "true");
  session.getAdminContext.mockResolvedValue(admin);
  counts.addCount.mockResolvedValue({ ok: true, counts: [{ id: "ic_aaaaaaaa", ...MARKET }] });
  counts.removeCount.mockResolvedValue({ ok: true, counts: [] });
});
afterEach(() => vi.unstubAllEnvs());

describe.each([
  ["POST", MARKET],
  ["DELETE", { id: "ic_aaaaaaaa" }],
] as const)("%s /api/admin/campaigns/[campaignId]/idea/counts", (method, body) => {
  it("is not found while the switch is off, before anything else", async () => {
    vi.stubEnv("IDEA_SIGNALS_ENABLED", "");
    expect((await ask(method, body)).status).toBe(404);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    untouched();
  });
  it("refuses another site, somebody signed out and a member", async () => {
    expect((await ask(method, body, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await ask(method, body)).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect((await ask(method, body)).status).toBe(403);
    untouched();
  });
  it("refuses a body it doesn't know", async () => {
    for (const bad of [undefined, {}, { ...body, by: "usr_other" }, { ...body, tenantId: "ten_B" }]) expect((await ask(method, bad)).status).toBe(400);
    untouched();
  });
});

it("adds and removes as the signed in admin, and passes on why not", async () => {
  expect(await (await ask("POST", MARKET)).json()).toEqual({ ok: true, counts: [{ id: "ic_aaaaaaaa", ...MARKET }] });
  expect(counts.addCount).toHaveBeenCalledWith(admin, "dog-biscuits", MARKET);
  expect(await (await ask("DELETE", { id: "ic_aaaaaaaa" })).json()).toEqual({ ok: true, counts: [] });
  expect(counts.removeCount).toHaveBeenCalledWith(admin, "dog-biscuits", "ic_aaaaaaaa");
  counts.addCount.mockResolvedValue({ ok: false, status: 400, error: "counts_full" });
  const full = await ask("POST", MARKET);
  expect([full.status, await full.json()]).toEqual([400, { error: "counts_full" }]);
});
