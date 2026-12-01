import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, PEOPLE, T0, type World } from "@/lib/work/testing/world";
import { LUMEN_US, NINA, SAM } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";

// The Work keys routes (WORK_KEYS_ENABLED, K's Work slice): the switch (404 while off, before the
// session is read), then Work's gate (origin, WORK_ENABLED, sign in, who the person is in Work),
// then the input. Made up people and brands only (src/lib/work/testing/world.ts).
const session = vi.hoisted(() => ({ getAdminContext: vi.fn(), sessionSignedInAt: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => ({ getUsers: async () => ({ users: [] }) }) }));
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const keys = await import("./route");
const oneKey = await import("./[keyId]/route");

const HOST = "app.lumen.test";
const ORIGIN = `https://${HOST}`;

let w: World;
const as = (ctx: unknown) => session.getAdminContext.mockResolvedValue(ctx);
const signedInMinutesAgo = (userId: string, m: number) => session.sessionSignedInAt.mockResolvedValue({ userId, at: new Date(Date.now() - m * 60_000) });

function req(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/api/admin/work/keys${path}`, {
    method,
    headers: { "content-type": "application/json", host: HOST, origin: ORIGIN, ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}
const params = (keyId: string) => ({ params: Promise.resolve({ keyId }) });
const json = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  vi.spyOn(console, "info").mockImplementation(() => {});
  w = makeWorld(new Date().toISOString());
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  as(PEOPLE.nina);
  signedInMinutesAgo(NINA, 2);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("with the switch off", () => {
  it.each([
    ["WORK_KEYS_ENABLED off", { WORK_KEYS_ENABLED: "" }],
    ["WORK_ENABLED off", { WORK_ENABLED: "" }],
  ])("every keys route answers 404 before the session is read (%s)", async (_name, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const answers = [
      await keys.GET(req("")),
      await keys.POST(req("", "POST", { name: "Laptop", app: "claude_code" })),
      await oneKey.DELETE(req("/wk_aaaaaaaaaaaaaaaaaaaa", "DELETE", { why: "lost" }), params("wk_aaaaaaaaaaaaaaaaaaaa")),
    ];
    for (const r of answers) {
      expect(r.status).toBe(404);
      expect(await json(r)).toEqual({ error: "not_found" });
      expect(r.headers.get("cache-control")).toBe("no-store");
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(session.sessionSignedInAt).not.toHaveBeenCalled();
  });
});

describe("the gate", () => {
  it("refuses another site's request, then a signed out one", async () => {
    expect((await keys.POST(req("", "POST", { name: "Laptop", app: "claude_code" }, { origin: "https://evil.test" }))).status).toBe(403);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    as(null);
    expect((await keys.GET(req(""))).status).toBe(401);
    expect((await keys.POST(req("", "POST", { name: "Laptop", app: "claude_code" }))).status).toBe(401);
    expect(session.sessionSignedInAt).not.toHaveBeenCalled();
  });
});

describe("making a key", () => {
  it("answers the whole key once, keeps only its hash, and never caches the answer", async () => {
    const r = await keys.POST(req("", "POST", { name: "Laptop", app: "claude_code", expiresInDays: 30 }));
    expect(r.status).toBe(201);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const body = await json(r);
    expect(body.key).toMatch(/^ygw_[a-z2-7]{20}_/);
    expect(body.record).toMatchObject({ name: "Laptop", brandId: LUMEN_US, access: "read_write", mine: true });
    expect(body.record).not.toHaveProperty("hash");
    const stored = w.control.raw("work_keys", body.record.id);
    expect(JSON.stringify(stored)).not.toContain(body.key.slice(25, 68));
    // The list after it shows the key, never the key itself.
    const list = await json(await keys.GET(req("")));
    expect(list.yours.map((k: { id: string }) => k.id)).toEqual([body.record.id]);
    expect(JSON.stringify(list)).not.toContain(body.key);
  });

  it("asks for a fresh sign in when the last one is over 10 minutes old", async () => {
    signedInMinutesAgo(NINA, 30);
    const r = await keys.POST(req("", "POST", { name: "Laptop", app: "claude_code" }));
    expect(r.status).toBe(403);
    expect(await json(r)).toEqual({ error: "sign_in_again", message: "To make a key, sign in again. A key can last a year, so Work asks for a fresh sign in." });
    expect(w.control.dump("work_keys")).toHaveLength(0);
  });

  it("refuses a body it can't keep, and a brand or person named in it", async () => {
    for (const bad of ["not json", {}, { name: "Laptop", app: "vim" }, { name: "Laptop", app: "cursor", expiresInDays: 7 }, { name: "Laptop", app: "cursor", brandId: "ten_fernhill" }, { name: "Laptop", app: "cursor", userId: SAM }]) {
      const r = await keys.POST(req("", "POST", bad));
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(await json(r)).toMatchObject({ error: "invalid_input" });
    }
    expect((await keys.POST(req("", "POST", { name: "x".repeat(5_000), app: "cursor" }))).status).toBe(400);
  });
});

describe("revoking a key", () => {
  it("revokes a key its person may revoke, and answers 404 for one they can't see", async () => {
    const nina = await storedKey(w.control, NINA, LUMEN_US, { createdAt: T0 });
    as(PEOPLE.sam);
    const hidden = await oneKey.DELETE(req(`/${nina.key.id}`, "DELETE", { why: "lost" }), params(nina.key.id));
    expect(hidden.status).toBe(404);
    expect(await json(hidden)).toMatchObject({ error: "key_missing" });
    as(PEOPLE.nina);
    expect((await oneKey.DELETE(req(`/${nina.key.id}`, "DELETE", {}), params(nina.key.id))).status).toBe(400);
    const done = await oneKey.DELETE(req(`/${nina.key.id}`, "DELETE", { why: "lost" }), params(nina.key.id));
    expect(done.status).toBe(200);
    expect(await json(done)).toMatchObject({ id: nina.key.id, state: "revoked", revokedWhy: "lost", canRevoke: false });
    expect(w.control.raw("work_keys", nina.key.id)).toMatchObject({ hash: "", revokedBy: NINA });
    expect((await oneKey.DELETE(req("/nope", "DELETE", { why: "lost" }), params("nope"))).status).toBe(404);
  });
});
