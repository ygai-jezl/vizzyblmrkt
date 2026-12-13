import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Content › Raise kit › Updates (RAISE_UPDATES_ENABLED): the switch, then sign-in, then the role,
// then input. Members read, draft and edit; admins set up the list, test and send.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));
const model = vi.hoisted(() => ({ generateJsonWithSchema: vi.fn(async () => null as string | null) }));
vi.mock("@/lib/agents/gemini", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/agents/gemini")>()), generateJsonWithSchema: model.generateJsonWithSchema }));
const mail = vi.hoisted(() => ({ sendEmail: vi.fn(async () => ({ sent: true, provider: "mandrill", id: "m1" })) }));
vi.mock("@/lib/email", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/email")>()), sendEmail: mail.sendEmail }));

const list = await import("./route");
const setup = await import("./setup/route");
const one = await import("./[updateId]/route");
const numbers = await import("./[updateId]/numbers/route");
const test = await import("./[updateId]/test/route");
const send = await import("./[updateId]/send/route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.com" };
const member = { ...admin, userId: "usr_member", role: "member", email: "teammate@example.com" };
const other = { tenantId: "ten_fernhill", region: "us", source: "idtoken", userId: "usr_fern", role: "admin", email: "fern@example.com" };
const req = (path: string, method: string, body?: unknown) =>
  new Request(`http://localhost/api/admin/raise/updates${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (updateId: string) => ({ params: Promise.resolve({ updateId }) });
const tenantRow = (id: string, privacy: boolean) => ({
  tenantName: id === "ten_acme" ? "Acme" : "Fernhill",
  rootDomain: `${id}.example`,
  ownerId: "usr_admin",
  status: "active",
  region: "us",
  allowedOrigins: [],
  ...(privacy ? { emailSenderConfig: { privacyPolicyUrl: "https://acme.example/privacy" } } : {}),
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_UPDATES_ENABLED", "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  vi.stubEnv("PLANS_ENABLED", "");
  vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
  session.getAdminContext.mockResolvedValue(admin);
  db.seed("tenants", "ten_acme", tenantRow("ten_acme", true));
  db.seed("tenants", "ten_fernhill", tenantRow("ten_fernhill", true));
});
afterEach(() => vi.unstubAllEnvs());

async function draft(): Promise<string> {
  model.generateJsonWithSchema.mockResolvedValueOnce(JSON.stringify({ title: "Acme, November 2026", intro: "Sharing shipped.", wins: ["Shipped sharing."], hard: [], help: ["Intros to agencies."] }));
  const res = await list.POST(req("", "POST", { brief: "We shipped sharing." }));
  expect(res.status).toBe(201);
  return (await res.json()).update.id;
}

describe("/api/admin/raise/updates", () => {
  it("404s with the switch off, before anything else", async () => {
    vi.stubEnv("RAISE_UPDATES_ENABLED", "false");
    for (const res of [await list.GET(req("", "GET")), await list.POST(req("", "POST", {})), await setup.POST(req("/setup", "POST")), await send.POST(req("/ru_aaaaaaaaaaaa/send", "POST", { baseVersion: 1 }), params("ru_aaaaaaaaaaaa"))]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "raise_updates_disabled" });
    }
    vi.stubEnv("RAISE_UPDATES_ENABLED", "true");
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    expect((await list.GET(req("", "GET"))).status).toBe(404);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401s signed out; a member reads and drafts but can't set up, test, send or delete", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await list.GET(req("", "GET"))).status).toBe(401);
    expect((await setup.POST(req("/setup", "POST"))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    const overview = await list.GET(req("", "GET"));
    expect(overview.status).toBe(200);
    expect(overview.headers.get("cache-control")).toBe("no-store");
    expect(await overview.json()).toEqual({ list: null, updates: [], canAdmin: false });
    expect((await setup.POST(req("/setup", "POST"))).status).toBe(403);
    const id = await draft();
    expect((await test.POST(req(`/${id}/test`, "POST"), params(id))).status).toBe(403);
    expect((await send.POST(req(`/${id}/send`, "POST", { baseVersion: 1 }), params(id))).status).toBe(403);
    expect((await one.DELETE(req(`/${id}`, "DELETE"), params(id))).status).toBe(403);
    const view = await (await one.GET(req(`/${id}`, "GET"), params(id))).json();
    expect(view).toMatchObject({ canAdmin: false, update: { id, status: "draft" } });
    expect(mail.sendEmail).not.toHaveBeenCalled();
  });

  it("400s bad input, 403s without the Raise kit and 429s when rate limited", async () => {
    for (const body of [{ brief: "x".repeat(1501) }, { ai: "yes" }, { extra: 1 }]) expect((await list.POST(req("", "POST", body))).status, JSON.stringify(body)).toBe(400);
    const id = await draft();
    for (const body of [{}, { baseVersion: 0 }, { baseVersion: 1, text: { title: "x" } }, { baseVersion: 1, numbers: [{ keep: "nope" }] }, null]) {
      expect((await one.PUT(req(`/${id}`, "PUT", body), params(id))).status, JSON.stringify(body)).toBe(400);
    }
    expect((await send.POST(req(`/${id}/send`, "POST", { baseVersion: "1" }), params(id))).status).toBe(400);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "raise_kit");
    vi.stubEnv("PLANS_ENABLED", "true");
    const out = await list.POST(req("", "POST", {}));
    expect(out.status).toBe(403);
    expect(await out.json()).toEqual({ error: "not_included" });
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    vi.stubEnv("PLANS_ENABLED", "");
    limits.isRateLimited.mockResolvedValueOnce(true);
    expect((await list.POST(req("", "POST", {}))).status).toBe(429);
  });

  it("sets up the list once, drafts, saves, tests and sends to the people who confirmed", async () => {
    const made = await setup.POST(req("/setup", "POST"));
    expect(made.status).toBe(201);
    const { list: l } = await made.json();
    expect(l.id).toMatch(/^ul-[a-z0-9]{20}$/);
    expect((await setup.POST(req("/setup", "POST"))).status).toBe(200);
    db.seed("signups", "su_ann", { tenantId: "ten_acme", campaignId: l.id, status: "verified_active", email: "ann@example.com", createdAt: "2026-11-01T00:00:00.000Z" });
    db.seed("signups", "su_cy", { tenantId: "ten_acme", campaignId: l.id, status: "unverified", email: "cy@example.com", createdAt: "2026-11-01T00:00:00.000Z" });

    const id = await draft();
    const view = await (await one.GET(req(`/${id}`, "GET"), params(id))).json();
    expect(view).toMatchObject({ recipients: 1, waiting: 1, listSetUp: true, privacyUrl: true, canAdmin: true, checks: { blocks: [] } });
    const saved = await one.PUT(req(`/${id}`, "PUT", { baseVersion: 1, text: { title: "Acme, November", intro: "Hello.", wins: ["One."], hard: [], help: [] }, numbers: [{ typed: { name: "Runway", value: 14, unit: "count", from: "our accounts" } }] }), params(id));
    expect(saved.status).toBe(200);
    const after = await saved.json();
    expect(after).toMatchObject({ saved: true, update: { version: 2, title: "Acme, November", numbers: [{ block: { meaning: "typed", value: 14, source: { kind: "typed", typedBy: "usr_admin", from: "our accounts" } } }] } });
    expect((await one.PUT(req(`/${id}`, "PUT", { baseVersion: 1, text: { title: "Old", intro: "", wins: [], hard: [], help: [] } }), params(id))).status).toBe(409);
    expect((await numbers.POST(req(`/${id}/numbers`, "POST", { baseVersion: 2 }), params(id))).status).toBe(200);

    const t = await test.POST(req(`/${id}/test`, "POST"), params(id));
    expect(await t.json()).toEqual({ ok: true, to: "founder@example.com" });
    expect(mail.sendEmail).toHaveBeenCalledTimes(1);
    expect((mail.sendEmail.mock.calls[0] as unknown[])[0]).toMatchObject({ to: "founder@example.com" });

    const shown = await (await one.GET(req(`/${id}`, "GET"), params(id))).json();
    const current = shown.update.version;
    expect(shown.sendHash).toMatch(/^[a-f0-9]{64}$/);
    expect((await send.POST(req(`/${id}/send`, "POST", { baseVersion: current, hash: "0".repeat(64) }), params(id))).status).toBe(409);
    const sent = await send.POST(req(`/${id}/send`, "POST", { baseVersion: current, hash: shown.sendHash }), params(id));
    expect(sent.status).toBe(200);
    expect(await sent.json()).toMatchObject({ ok: true, queued: 1, update: { status: "sent", sent: { recipients: 1 } } });
    expect(db.dump("email_jobs").map((j) => j.payload)).toEqual([{ updateId: id, signupId: "su_ann" }]);
    expect((await send.POST(req(`/${id}/send`, "POST", { baseVersion: current, hash: shown.sendHash }), params(id))).status).toBe(409);
    expect((await one.DELETE(req(`/${id}`, "DELETE"), params(id))).status).toBe(409);
  });

  it("refuses Send without a privacy policy, and never shows one brand's update to another", async () => {
    db.seed("tenants", "ten_acme", tenantRow("ten_acme", false));
    await setup.POST(req("/setup", "POST"));
    const id = await draft();
    const hash = (await (await one.GET(req(`/${id}`, "GET"), params(id))).json()).sendHash;
    const out = await send.POST(req(`/${id}/send`, "POST", { baseVersion: 1, hash }), params(id));
    expect(out.status).toBe(422);
    const body = await out.json();
    expect(body.error).toBe("cant_send");
    expect(body.blocks.join(" ")).toContain("privacy policy");
    session.getAdminContext.mockResolvedValue(other);
    expect((await one.GET(req(`/${id}`, "GET"), params(id))).status).toBe(404);
    expect((await one.PUT(req(`/${id}`, "PUT", { baseVersion: 1, text: { title: "Taken", intro: "", wins: [], hard: [], help: [] } }), params(id))).status).toBe(404);
    expect((await one.DELETE(req(`/${id}`, "DELETE"), params(id))).status).toBe(404);
    expect(await (await list.GET(req("", "GET"))).json()).toEqual({ list: null, updates: [], canAdmin: true });
  });

  it("offers pounds, dollars and euros for a typed amount, and all eight with RAISE_MORE_CURRENCIES_ENABLED", async () => {
    const id = await draft();
    const typed = (currency: string, baseVersion: number) => ({ baseVersion, numbers: [{ typed: { name: "Monthly sales", value: 14200, unit: "money", currency } }] });
    expect((await (await one.GET(req(`/${id}`, "GET"), params(id))).json()).currencies).toEqual(["GBP", "USD", "EUR"]);
    const refused = await one.PUT(req(`/${id}`, "PUT", typed("INR", 1)), params(id));
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "invalid_input", issues: [{ path: "numbers.0.typed.currency", message: "amounts here can't be in INR: use GBP, USD or EUR" }] });

    vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "true");
    expect((await (await one.GET(req(`/${id}`, "GET"), params(id))).json()).currencies).toEqual(["GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"]);
    const saved = await one.PUT(req(`/${id}`, "PUT", typed("INR", 1)), params(id));
    expect(saved.status).toBe(200);
    const after = await saved.json();
    expect(after.update.numbers[0].block).toMatchObject({ currency: "INR", display: "₹14,200" });

    // Off again: the update keeps its rupees and still takes them, but nothing newly offered only when on.
    vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "false");
    expect((await (await one.GET(req(`/${id}`, "GET"), params(id))).json()).currencies).toEqual(["GBP", "USD", "EUR", "INR"]);
    const keep = { baseVersion: 2, numbers: [{ keep: after.update.numbers[0].block.id }, { typed: { name: "Costs", value: 9000, unit: "money", currency: "INR" } }] };
    expect((await one.PUT(req(`/${id}`, "PUT", keep), params(id))).status).toBe(200);
    expect((await one.PUT(req(`/${id}`, "PUT", typed("CAD", 3)), params(id))).status).toBe(400);
  });
});
