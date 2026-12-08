import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// A deck's look (decision 9) and a deck for one fund (decision 1), RAISE_REASONS_ENABLED.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const limits = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant")>()), isRateLimited: limits.isRateLimited }));
const access = vi.hoisted(() => ({ brandCanUse: vi.fn(async () => true) }));
vi.mock("@/lib/plans/brandAccess", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/plans/brandAccess")>()), brandCanUse: access.brandCanUse }));

const { POST: LOOK } = await import("./route");
const { POST: COPY } = await import("../copy/route");
const { createRaiseDoc, readRaiseDoc } = await import("@/lib/raise/docs/store");
const { preSeedSlides } = await import("@/lib/raise/docs/testing/fixtures");
const { reasonsOn } = await import("@/lib/raise/said/testing/env");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as const;
const member = { ...admin, userId: "usr_member", role: "member" };
const req = (body?: unknown) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const at = (docId: string) => ({ params: Promise.resolve({ docId }) });

let db: FakeFirestore;
let id: string;
beforeEach(async () => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  store.db = db;
  db.seed("tenants", "ten_acme", { tenantName: "Acme", rootDomain: "acme.example.com", status: "active", region: "us", allowedOrigins: [], ownerId: "usr_admin" });
  reasonsOn();
  session.getAdminContext.mockResolvedValue(admin);
  const made = await createRaiseDoc(admin, { audience: "investor", stage: "seed", title: "Acme seed deck", slides: preSeedSlides(), sources: [], outline: "investor_seed", by: "vizzy", note: "First draft by Vizzy." }, { db });
  if (!made.ok) throw new Error(made.error);
  id = made.value.id;
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/raise/docs/[docId]/look", () => {
  it("is not found with the switch off, and for admins only", async () => {
    vi.stubEnv("RAISE_REASONS_ENABLED", "false");
    expect((await LOOK(req({ look: "clean", baseVersion: 1 }), at(id))).status).toBe(404);
    vi.stubEnv("RAISE_REASONS_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(member);
    expect((await LOOK(req({ look: "clean", baseVersion: 1 }), at(id))).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await LOOK(req({ look: "clean", baseVersion: 1 }), at(id))).status).toBe(401);
  });

  it("refuses a look this build doesn't have, bad input and an old version", async () => {
    expect((await LOOK(req({ look: "neon", baseVersion: 1 }), at(id))).status).toBe(400);
    expect((await LOOK(req({ look: "clean" }), at(id))).status).toBe(400);
    expect((await LOOK(req({ look: "clean", baseVersion: 4 }), at(id))).status).toBe(409);
  });

  it("saves no version for the look a deck already has (none is Clean), and sets the brand's default", async () => {
    const res = await LOOK(req({ look: "clean", baseVersion: 1, makeDefault: true }), at(id));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.saved).toBe(false);
    expect(body.doc.look).toMatchObject({ key: "clean", label: "Clean", defaultKey: "clean", choices: [{ key: "clean", label: "Clean" }] });
    expect(db.raw("tenants", "ten_acme")).toMatchObject({ raiseDeckLook: "clean" });
    expect((await readRaiseDoc(admin, id, { db }))!.version).toBe(1);
  });
});

describe("/api/admin/raise/docs/[docId]/copy", () => {
  it("makes a deck for one fund in the brand's default look, linked to the deck it came from", async () => {
    const res = await COPY(req({ fund: "Meadow Seed Fund" }), at(id));
    expect(res.status).toBe(201);
    const { doc } = await res.json();
    expect(doc.title).toBe("Acme seed deck for Meadow Seed Fund");
    expect(doc.fund).toEqual({ name: "Meadow Seed Fund", copyOf: { docId: id, n: 1 }, sourceTitle: "Acme seed deck", sourceGone: false });
    expect(doc.look.key).toBe("clean");
  });

  it("asks the plan, refuses another brand's deck and bad input, and is gone with the switch off", async () => {
    access.brandCanUse.mockResolvedValueOnce(false);
    expect((await COPY(req({ fund: "Meadow" }), at(id))).status).toBe(403);
    expect((await COPY(req({ fund: "" }), at(id))).status).toBe(400);
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_fernhill" });
    expect((await COPY(req({ fund: "Meadow" }), at(id))).status).toBe(404);
    session.getAdminContext.mockResolvedValue(admin);
    vi.stubEnv("RAISE_REASONS_ENABLED", "false");
    expect((await COPY(req({ fund: "Meadow" }), at(id))).status).toBe(404);
  });
});
