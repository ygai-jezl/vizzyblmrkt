import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Pitch scripts (RAISE_SCRIPTS_ENABLED): admins on a plan with the Raise kit write one from the
// deck's newest version. The deck's version stays as it was, and another brand's deck is not found.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));
const access = vi.hoisted(() => ({ brandCanUse: vi.fn(async () => true) }));
vi.mock("@/lib/plans/brandAccess", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/plans/brandAccess")>()), brandCanUse: access.brandCanUse }));
const model = vi.hoisted(() => ({ generateJsonWithSchema: vi.fn() }));
vi.mock("@/lib/agents/gemini", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/agents/gemini")>()), generateJsonWithSchema: model.generateJsonWithSchema }));

const { POST } = await import("./route");
const { createRaiseDoc, readRaiseDoc } = await import("@/lib/raise/docs/store");
const { preSeedSlides } = await import("@/lib/raise/docs/testing/fixtures");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as const;
const other = { tenantId: "ten_fernhill", region: "us", source: "idtoken", userId: "usr_fern", role: "admin" } as const;
const req = (body: unknown) => new Request("http://localhost/api/admin/raise/docs/x/scripts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const at = (docId: string) => ({ params: Promise.resolve({ docId }) });

const answer = JSON.stringify({
  parts: [
    { key: "hook", text: "Small teams lose a day a week to busywork.", slides: [2] },
    { key: "solution", text: "Acme makes that simple for small teams.", slides: [3] },
    { key: "ask", text: "We are raising a seed round to reach more teams.", slides: [10] },
  ],
});

let db: FakeFirestore;
let id: string;
beforeEach(async () => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("RAISE_SCRIPTS_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  model.generateJsonWithSchema.mockResolvedValue(answer);
  const made = await createRaiseDoc(admin, { audience: "investor", stage: "pre_seed", title: "Acme pre-seed", slides: preSeedSlides(), sources: [], outline: "investor_pre_seed", by: "vizzy", note: "First draft by Vizzy." }, { db });
  if (!made.ok) throw new Error(made.error);
  id = made.value.id;
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/raise/docs/[docId]/scripts", () => {
  it("is not there with its switch off", async () => {
    vi.stubEnv("RAISE_SCRIPTS_ENABLED", "");
    expect((await POST(req({ minutes: 1 }), at(id))).status).toBe(404);
    expect(model.generateJsonWithSchema).not.toHaveBeenCalled();
  });

  it("is for signed in admins only", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await POST(req({ minutes: 1 }), at(id))).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...admin, userId: "usr_member", role: "member" });
    expect((await POST(req({ minutes: 1 }), at(id))).status).toBe(403);
    expect(model.generateJsonWithSchema).not.toHaveBeenCalled();
  });

  it("refuses a length it doesn't write, a brand without the Raise kit, and too many at once", async () => {
    expect((await POST(req({ minutes: 2 }), at(id))).status).toBe(400);
    expect((await POST(req({ minutes: 1, ask: "x".repeat(301) }), at(id))).status).toBe(400);
    access.brandCanUse.mockResolvedValueOnce(false);
    const refused = await POST(req({ minutes: 1 }), at(id));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "not_included" });
    limits.isRateLimited.mockResolvedValueOnce(true);
    expect((await POST(req({ minutes: 1 }), at(id))).status).toBe(429);
    expect(limits.isRateLimited).toHaveBeenCalledWith("tenant:ten_acme", { prefix: "raise_revise", burstLimit: 6, hourlyLimit: 40 }, expect.anything());
    expect(model.generateJsonWithSchema).not.toHaveBeenCalled();
  });

  it("writes one and shows it on the deck, leaving the deck's version alone", async () => {
    const res = await POST(req({ minutes: 1, ask: "Lead with the busywork" }), at(id));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.doc.version).toBe(1);
    expect(body.doc.canScript).toBe(true);
    expect(body.doc.scripts).toHaveLength(1);
    expect(body.doc.scripts[0]).toMatchObject({ minutes: 1, fromVersion: 1, stale: false, by: "You" });
    expect(body.doc.scripts[0].parts.map((p: { label: string }) => p.label)).toEqual(["Hook", "What we do", "The ask"]);
    expect(body.doc.scripts[0].parts[2].from).toBe("From slide 10 · The ask");
    const saved = (await readRaiseDoc(admin, id, { db }))!;
    expect(saved.version).toBe(1);
    expect(saved.scripts?.[0]?.by).toBe("usr_admin");
    expect(model.generateJsonWithSchema.mock.calls[0]![0]).toContain("Lead with the busywork");
  });

  it("says so when it couldn't write one, and keeps nothing", async () => {
    model.generateJsonWithSchema.mockRejectedValueOnce(new Error("timeout"));
    const res = await POST(req({ minutes: 3 }), at(id));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "not_written" });
    expect((await readRaiseDoc(admin, id, { db }))!.scripts).toBeUndefined();
  });

  it("never finds another brand's deck", async () => {
    session.getAdminContext.mockResolvedValue(other);
    expect((await POST(req({ minutes: 1 }), at(id))).status).toBe(404);
    expect(model.generateJsonWithSchema).not.toHaveBeenCalled();
  });
});
