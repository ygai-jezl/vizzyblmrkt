import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand, setStopped } from "@/lib/tenant/testing/brand";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { appendEvents, forTenant, proposeAgentAction } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { enrolmentDocId } from "@/lib/lifecycle/enrol";
import { ctx as lifecycleCtx, publishOnboarding, seedWorld, T0 } from "@/lib/lifecycle/testing/fixtures";
import { createConnection, revokeConnection, rotateConnectionSecret } from "../keys";
import { __resetConnectionCaches, invalidateConnectionCaches } from "../connectionAuth";
import { productUserDocId } from "../profile";
import { SANDBOX_CATALOG } from "../sandbox";
import { isSuppressedFor, suppressEmail } from "@/lib/email/suppression";
import { BRAND_STOPPED } from "./contract";
import { handleBatch, handleDeleteUser, handleGetUser, handleMe, handlePatchUser, handleUserEvent, type V2HttpDeps } from "./http";
import { createSiteKey } from "@/lib/waitlist/siteKeys";
import { personIdForAddress, personIdForProductUser } from "@/lib/ontology/personRef";
import { repointJobKey } from "@/lib/ontology/moves";
import { personIdOf } from "@/lib/audience/personSync";
import { processEmailJobs } from "@/lib/email/delivery";
import { fieldChangedEvent } from "@/lib/ontology/eventBuilders";
import { productUserPersonId } from "@/lib/ontology/erase";
import type { ContactPersonId } from "@/lib/ontology/person";
import { agentDedupeKey } from "@/lib/types/agentAction";

const ctxA: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const ctxB: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };
const NOW = Date.parse("2026-09-25T12:00:00Z");

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  process.env.API_V2_ENABLED = "true";
  __resetConnectionCaches();
  __resetRateLimitState();
});
afterEach(() => {
  delete process.env.API_V2_ENABLED;
  delete process.env.LIFECYCLE_ENABLED;
});

type Auth = { keyId: string; secret: string };

function request(method: string, auth: Auth | null, body?: unknown): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth) headers.authorization = `Basic ${Buffer.from(`${auth.keyId}:${auth.secret}`).toString("base64")}`;
  return new Request("https://yougrow.test/api/v2/users/x", {
    method,
    headers,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

async function setup(ctx: TenantContext = ctxA, db = new FakeFirestore()) {
  seedBrand(db, ctx.tenantId, { region: ctx.region });
  const { connection, secret } = await createConnection(ctx, { name: "Acme", kind: "custom" }, db);
  const auth = { keyId: connection.keyId, secret };
  let now = NOW;
  const deps: V2HttpDeps = { db, nowMs: () => now };
  const patch = (userId: string, body: unknown) => handlePatchUser(request("PATCH", auth, body), userId, deps);
  const get = (userId: string) => handleGetUser(request("GET", auth), userId, deps);
  const del = (userId: string) => handleDeleteUser(request("DELETE", auth), userId, deps);
  return { db, connection, secret, auth, deps, patch, get, del, setNow: (ms: number) => (now = ms) };
}

const json = async (res: Response) => (await res.json()) as Record<string, unknown>;

describe("API v2 auth and gate", () => {
  it("is off (404) until API_V2_ENABLED is on", async () => {
    const w = await setup();
    delete process.env.API_V2_ENABLED;
    const res = await w.patch("u_1", { email: "a@example.com" });
    expect(res.status).toBe(404);
    expect((await json(res)).error).toBe("api_disabled");
  });

  it("needs Basic auth with the right key id and secret", async () => {
    const w = await setup();
    const noAuth = await handlePatchUser(request("PATCH", null, {}), "u_1", w.deps);
    expect(noAuth.status).toBe(401);
    expect(noAuth.headers.get("www-authenticate")).toContain("Basic");
    expect((await handlePatchUser(request("PATCH", { keyId: w.auth.keyId, secret: "ygs_wrong" }, {}), "u_1", w.deps)).status).toBe(401);
    expect((await handlePatchUser(request("PATCH", { keyId: "ygk_nope", secret: w.secret }, {}), "u_1", w.deps)).status).toBe(401);
  });

  it("stops accepting a revoked key, and accepts the previous secret for a day after a rotation", async () => {
    const w = await setup();
    const rotated = await rotateConnectionSecret(ctxA, w.connection.id, w.db, NOW);
    invalidateConnectionCaches(w.connection.keyId, ctxA.tenantId, w.connection.id);
    expect((await w.patch("u_1", { firstName: "Old secret" })).status).toBe(200);
    const fresh = await handlePatchUser(request("PATCH", { keyId: w.auth.keyId, secret: rotated!.secret }, { firstName: "New" }), "u_1", w.deps);
    expect(fresh.status).toBe(200);
    await revokeConnection(ctxA, w.connection.id, w.db);
    invalidateConnectionCaches(w.connection.keyId, ctxA.tenantId, w.connection.id);
    expect((await w.patch("u_1", { firstName: "x" })).status).toBe(401);
  });

  it("rate-limits per key after auth, with Retry-After", async () => {
    const w = await setup();
    const res = await handlePatchUser(request("PATCH", w.auth, { firstName: "A" }), "u_1", { ...w.deps, rateLimit: async () => true });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
  });

  it("refuses bodies over 512 KB", async () => {
    const w = await setup();
    const res = await w.patch("u_1", JSON.stringify({ traits: { big: "x".repeat(600 * 1024) } }));
    expect(res.status).toBe(413);
  });
});

describe("GET /api/v2/me", () => {
  it("names the connection behind the key, and needs the key", async () => {
    const w = await setup();
    const res = await handleMe(request("GET", w.auth), w.deps);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ connection: { id: w.connection.id, name: "Acme", environment: null, status: "active" }, keyId: w.auth.keyId, rotating: false });
    expect((await handleMe(request("GET", null), w.deps)).status).toBe(401);
    delete process.env.API_V2_ENABLED;
    expect((await handleMe(request("GET", w.auth), w.deps)).status).toBe(404);
  });

  it("says which environment the connection is for, and when a rotation is under way", async () => {
    const db = new FakeFirestore();
    seedBrand(db, "ten_A");
    const { connection, secret } = await createConnection(ctxA, { name: "Acme (staging)", kind: "custom" }, db);
    await rotateConnectionSecret(ctxA, connection.id, db, NOW);
    invalidateConnectionCaches(connection.keyId, ctxA.tenantId, connection.id);
    const res = await handleMe(request("GET", { keyId: connection.keyId, secret }), { db, nowMs: () => NOW + 60_000 });
    expect(await json(res)).toMatchObject({ connection: { environment: "staging" }, rotating: true });
  });

  it("refuses a launch's site key", async () => {
    const db = new FakeFirestore();
    const r = await createSiteKey(ctxA, "news", { db, nowMs: NOW });
    if ("error" in r) throw new Error(r.error);
    const site = { keyId: r.key.keyId, secret: r.secret };
    expect((await handleMe(request("GET", site), { db, nowMs: () => NOW })).status).toBe(401);
    expect((await handlePatchUser(request("PATCH", site, { email: "sam@example.com" }), "u1", { db, nowMs: () => NOW })).status).toBe(401);
  });
});

describe("a stopped brand", () => {
  const HALF_MINUTE = 30_000;
  const everyCall = (w: Awaited<ReturnType<typeof setup>>, auth = w.auth) => [
    handlePatchUser(request("PATCH", auth, { firstName: "Late" }), "u_1", w.deps),
    handleBatch(request("POST", auth, { users: [{ userId: "u_2", firstName: "Late" }] }), w.deps),
    handleUserEvent(request("POST", auth, { event: "report.exported" }), "u_1", w.deps),
    handleGetUser(request("GET", auth), "u_1", w.deps),
    handleMe(request("GET", auth), w.deps),
  ];

  it("keeps nothing its app sends and says why, and is as before once it is started again", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "alex@example.com", firstName: "Alex" });
    const kept = () => ["product_users", "product_events", "email_jobs"].map((c) => w.db.dump(c));
    const before = structuredClone(kept());

    setStopped(w.db, "ten_A", true);
    w.setNow(NOW + HALF_MINUTE); // within half a minute of being stopped
    for (const res of await Promise.all(everyCall(w))) {
      expect(res.status).toBe(403);
      expect(await json(res)).toEqual(BRAND_STOPPED);
    }
    expect(kept()).toEqual(before);

    setStopped(w.db, "ten_A", false);
    w.setNow(NOW + 2 * HALF_MINUTE);
    expect((await Promise.all(everyCall(w))).map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await json(await w.get("u_1"))).toMatchObject({ firstName: "Late", email: "alex@example.com" });
  });

  it("keeps a no to email its app sends, and nothing else of what came with it", async () => {
    const w = await setup();
    for (const id of ["u_1", "u_2", "u_3"]) await w.patch(id, { email: `${id}@example.com`, firstName: "Alex", consent: "consent" });
    setStopped(w.db, "ten_A", true);
    w.setNow(NOW + HALF_MINUTE);
    const kept = async (res: Response) => {
      expect(res.status).toBe(403);
      return (await json(res)).kept;
    };
    // A mistake in another field never loses it.
    expect(await kept(await w.patch("u_1", { subscribed: false, firstName: "Late", steps: "nonsense" }))).toEqual([{ userId: "u_1", fields: ["subscribed"] }]);
    const batch = { users: [{ userId: "u_2", consent: null, traits: { plan: "pro" } }, { userId: "u_3", excluded: { reason: "staff" }, consent: "none" }, { userId: "u_4", firstName: "New" }, { userId: "u_5", subscribed: false, email: "new@example.com" }, { nobody: true }, 7] };
    expect(await kept(await handleBatch(request("POST", w.auth, batch), w.deps))).toEqual([
      { userId: "u_2", fields: ["consent"] },
      { userId: "u_3", fields: ["consent", "excluded"] },
      { userId: "u_5", fields: ["subscribed"] },
    ]);
    setStopped(w.db, "ten_A", false);
    w.setNow(NOW + 2 * HALF_MINUTE);
    expect(await json(await w.get("u_1"))).toMatchObject({ subscribed: false, firstName: "Alex", consent: "consent" });
    expect(await json(await w.get("u_2"))).toMatchObject({ consent: null, traits: {}, subscribed: true });
    expect(await json(await w.get("u_3"))).toMatchObject({ consent: "none", excluded: { reason: "staff" } });
    expect((await w.get("u_4")).status).toBe(404);
    // Somebody it never saw: only the no, so what comes after the brand is started again can't undo it unsaid.
    expect(await json(await w.get("u_5"))).toMatchObject({ subscribed: false, email: null, firstName: null });
    expect(await json(await w.patch("u_5", { email: "new@example.com", signedUpAt: new Date(NOW).toISOString() }))).toMatchObject({ applied: true, user: { subscribed: false } });
  });

  it("never takes a yes, an older word than the one it has, or anything of somebody who was deleted", async () => {
    const w = await setup();
    const at = (ms: number) => new Date(ms).toISOString();
    await w.patch("u_1", { email: "alex@example.com", subscribed: false, consent: "none", excluded: { reason: "staff" } });
    await w.patch("u_2", { email: "bo@example.com", updatedAt: at(NOW) });
    await w.patch("u_3", { email: "cam@example.com" });
    await w.del("u_3");
    setStopped(w.db, "ten_A", true);
    w.setNow(NOW + HALF_MINUTE);
    const before = structuredClone(w.db.dump("product_users"));
    for (const [id, body] of [
      ["u_1", { subscribed: true, consent: "consent", excluded: null }],
      ["u_2", { subscribed: false, updatedAt: at(NOW - 1000) }],
      ["u_3", { subscribed: false }],
      ["batch", { subscribed: false }],
      ["u_1", "not json"],
      ["u_1", [{ subscribed: false }]],
    ] as const) {
      const res = await w.patch(id, body);
      expect([res.status, (await json(res)).kept], JSON.stringify(body)).toEqual([403, undefined]);
    }
    expect(w.db.dump("product_users")).toEqual(before);
  });

  it("keeps nothing at all once the brand's deletion has begun, or its record is gone", async () => {
    for (const change of [(w: Awaited<ReturnType<typeof setup>>) => w.db.seed("tenants", "ten_A", { ...w.db.raw("tenants", "ten_A"), status: "suspended", deletingAt: "2026-09-25T00:00:00.000Z" }), (w: Awaited<ReturnType<typeof setup>>) => w.db.cols.get("tenants")!.delete("ten_A")]) {
      const w = await setup();
      __resetConnectionCaches();
      change(w);
      const res = await w.patch("u_1", { subscribed: false });
      expect([res.status, await json(res)]).toEqual([403, BRAND_STOPPED]);
      expect(w.db.dump("product_users")).toEqual([]);
    }
  });

  it("asks the app to send a no again when it couldn't be kept", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "alex@example.com" });
    setStopped(w.db, "ten_A", true);
    w.setNow(NOW + HALF_MINUTE);
    w.db.writeFails = () => true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await w.patch("u_1", { subscribed: false })).status).toBe(500);
    vi.restoreAllMocks();
    w.db.writeFails = undefined;
    expect((await json(await w.patch("u_1", { subscribed: false }))).kept).toEqual([{ userId: "u_1", fields: ["subscribed"] }]);
  });

  it("still erases a user when its app asks, as that is owed to them whatever the brand does", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "alex@example.com", traits: { plan: "pro" } });
    setStopped(w.db, "ten_A", true);
    w.setNow(NOW + HALF_MINUTE);
    expect((await w.del("u_1")).status).toBe(204);
    expect(await forTenant(ctxA, w.db).productUsers.getById(productUserDocId(w.connection.id, "u_1"))).toMatchObject({ status: "deleted", externalUserId: "", email: null });
  });

  it("is told apart only by the brand's own key, and another brand on the copy goes on", async () => {
    const db = new FakeFirestore();
    const [a, b] = [await setup(ctxA, db), await setup(ctxB, db)];
    setStopped(db, "ten_A", true);
    expect((await Promise.all(everyCall(a, { keyId: a.auth.keyId, secret: "ygs_wrong" }))).map((r) => r.status)).toEqual([401, 401, 401, 401, 401]);
    expect((await a.patch("u_1", { firstName: "Late" })).status).toBe(403);
    expect((await b.patch("u_1", { firstName: "Bo" })).status).toBe(200);
  });

  it("answers for a brand whose record is gone as for a stopped one", async () => {
    const w = await setup();
    const { connection_keys, product_connections } = { connection_keys: w.db.raw("connection_keys", w.auth.keyId), product_connections: w.db.raw("product_connections", w.connection.id) };
    const db = new FakeFirestore();
    db.seed("connection_keys", w.auth.keyId, connection_keys!);
    db.seed("product_connections", w.connection.id, product_connections!);
    __resetConnectionCaches();
    expect((await handlePatchUser(request("PATCH", w.auth, { firstName: "Late" }), "u_1", { db, nowMs: () => NOW })).status).toBe(403);
    expect(db.dump("product_users")).toEqual([]);
  });

  it("is looked up at most every 30 seconds, however much its app sends", async () => {
    const w = await setup();
    const reads = () => w.db.collectionCalls("tenants");
    const before = reads();
    await w.patch("u_1", { firstName: "Alex" });
    expect(reads()).toBe(before + 1);
    w.setNow(NOW + HALF_MINUTE - 1);
    await w.patch("u_1", { firstName: "Alexa" });
    expect(reads()).toBe(before + 1);
    w.setNow(NOW + HALF_MINUTE);
    await w.patch("u_1", { firstName: "Alexandra" });
    expect(reads()).toBe(before + 2);
  });

  it("asks the app to try again when it can't tell, and keeps nothing on a guess", async () => {
    const w = await setup();
    w.db.getFails = (collection) => collection === "tenants";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await w.patch("u_1", { firstName: "Alex" });
    vi.restoreAllMocks();
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("5");
    expect(w.db.dump("product_users")).toEqual([]);
    // Not remembered: the next call asks again.
    w.db.getFails = undefined;
    expect((await w.patch("u_1", { firstName: "Alex" })).status).toBe(200);
  });
});

describe("PATCH /api/v2/users/{userId}", () => {
  it("creates and merges the user's state; GET returns it", async () => {
    const w = await setup();
    const created = await w.patch("u_1", { email: "alex@example.com", firstName: "Alex", traits: { plan: "pro", role: "admin" }, consent: "consent" });
    expect(created.status).toBe(200);
    expect(await json(created)).toMatchObject({ applied: true, user: { userId: "u_1", email: "alex@example.com", subscribed: true } });
    await w.patch("u_1", { traits: { role: "editor" }, facts: { sov: 12 }, subscribed: false });
    const got = await json(await w.get("u_1"));
    expect(got).toMatchObject({ userId: "u_1", firstName: "Alex", traits: { plan: "pro", role: "editor" }, facts: { sov: 12 }, subscribed: false, enrolments: [], optOuts: [] });
  });

  it("answers 400 naming the fields that are wrong", async () => {
    const w = await setup();
    const res = await w.patch("u_1", { subscribed: "false", nope: 1 });
    expect(res.status).toBe(400);
    const b = await json(res);
    expect(b.error).toBe("invalid");
    expect(JSON.stringify(b.fields)).toContain("subscribed");
    expect(JSON.stringify(b.fields)).toContain("nope");
    expect((await w.patch("batch", { firstName: "x" })).status).toBe(400); // reserved ids
    expect((await w.patch("..", { firstName: "x" })).status).toBe(400);
    expect((await w.patch("u_1", "{not json")).status).toBe(400);
  });

  it("applies the rest when only profile fields are invalid, and names the ones it left as they were", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "alex@example.com", timezone: "Europe/London" });
    const res = await w.patch("u_1", { timezone: "Mars/Olympus", email: "not-an-email", subscribed: false, excluded: { reason: "staff" } });
    expect(res.status).toBe(200);
    const b = await json(res);
    expect(b).toMatchObject({ applied: true, user: { email: "alex@example.com", timezone: "Europe/London", subscribed: false, excluded: { reason: "staff" } } });
    expect((b.ignoredFields as Array<{ path: string }>).map((f) => f.path).sort()).toEqual(["email", "timezone"]);
    // Beside any other problem, a profile field is still part of a 400.
    const bad = await w.patch("u_1", { timezone: "Mars/Olympus", subscribed: "no" });
    expect(bad.status).toBe(400);
    expect(JSON.stringify((await json(bad)).fields)).toContain("subscribed");
  });

  it("skips a stale write with a 200 that says so", async () => {
    const w = await setup();
    await w.patch("u_1", { firstName: "New", updatedAt: "2026-09-25T11:00:00Z" });
    const res = await w.patch("u_1", { firstName: "Old", updatedAt: "2026-09-25T10:00:00Z" });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ applied: false, reason: "stale_write", storedUpdatedAt: "2026-09-25T11:00:00.000Z", user: { firstName: "New" } });
  });

  it("is tenant-scoped by the key: another tenant's key can't see the user", async () => {
    const db = new FakeFirestore();
    const a = await setup(ctxA, db);
    const b = await setup(ctxB, db);
    await a.patch("u_1", { email: "alex@example.com" });
    expect((await b.get("u_1")).status).toBe(404);
  });
});

describe("DELETE /api/v2/users/{userId}", () => {
  it("erases the user (204, repeatable) and leaves a tombstone without the user id", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "alex@example.com", traits: { plan: "pro" } });
    expect((await w.del("u_1")).status).toBe(204);
    expect((await w.get("u_1")).status).toBe(404);
    expect((await w.del("u_1")).status).toBe(204);
    const tomb = await forTenant(ctxA, w.db).productUsers.getById(productUserDocId(w.connection.id, "u_1"));
    expect(tomb).toMatchObject({ status: "deleted", externalUserId: "", email: null });
    const events = await forTenant(ctxA, w.db).productEvents.find({ where: [["productUserId", "==", tomb!.id]], limit: 10 });
    expect(events).toHaveLength(0);
  });

  it("ignores a late write older than the deletion, and starts a fresh person on a newer one", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "alex@example.com" });
    await w.del("u_1");
    const late = await w.patch("u_1", { firstName: "Ghost", updatedAt: "2026-09-25T11:00:00Z" });
    expect(await json(late)).toEqual({ applied: false, reason: "deleted_later", storedUpdatedAt: null });
    w.setNow(NOW + 3600_000);
    const fresh = await w.patch("u_1", { email: "back@example.com", updatedAt: "2026-09-25T12:30:00Z" });
    expect(await json(fresh)).toMatchObject({ applied: true, user: { email: "back@example.com", traits: {} } });
  });

  it("records a tombstone for a user it never saw", async () => {
    const w = await setup();
    expect((await w.del("u_never")).status).toBe(204);
    const late = await w.patch("u_never", { firstName: "Late", updatedAt: "2026-09-25T11:00:00Z" });
    expect(await json(late)).toMatchObject({ applied: false, reason: "deleted_later" });
  });
});

describe("date facts in a write", () => {
  const CATALOG = { ...SANDBOX_CATALOG, facts: [...SANDBOX_CATALOG.facts, { id: "last_active_at", label: "Last active", type: "date" as const, unit: null, description: "", source: "" }] };
  async function withDates() {
    const db = new FakeFirestore();
    seedBrand(db, "ten_A");
    const { connection, secret } = await createConnection(ctxA, { name: "Acme", kind: "custom", catalog: CATALOG }, db);
    const auth = { keyId: connection.keyId, secret };
    const deps: V2HttpDeps = { db, nowMs: () => NOW };
    return { auth, deps, patch: (userId: string, body: unknown) => handlePatchUser(request("PATCH", auth, body), userId, deps) };
  }
  beforeEach(() => {
    process.env.CONNECT_DATE_FACTS = "true";
  });
  afterEach(() => {
    delete process.env.CONNECT_DATE_FACTS;
  });

  it("keeps a date, and leaves one that isn't a date as it was — naming it, never a 400", async () => {
    const w = await withDates();
    const first = await json(await w.patch("u_1", { email: "alex@example.com", facts: { last_active_at: "2026-09-20T08:00:00Z" } }));
    expect(first).toMatchObject({ applied: true, user: { facts: { last_active_at: "2026-09-20T08:00:00Z" } } });
    expect(first.ignoredFields).toBeUndefined();

    const res = await w.patch("u_1", { firstName: "Alex", facts: { last_active_at: "last Tuesday", share_of_voice: 12 } });
    expect(res.status).toBe(200);
    const b = await json(res);
    expect(b).toMatchObject({ applied: true, user: { firstName: "Alex", facts: { last_active_at: "2026-09-20T08:00:00Z", share_of_voice: 12 } } });
    expect(b.ignoredFields).toMatchObject([{ path: "facts.last_active_at" }]);
    expect(JSON.stringify(b.ignoredFields)).toContain("not a date");
    // A plain day and a removal are both fine.
    expect(await json(await w.patch("u_1", { facts: { last_active_at: "2026-09-24" } }))).toMatchObject({ user: { facts: { last_active_at: "2026-09-24" } } });
    expect(((await json(await w.patch("u_1", { facts: { last_active_at: null } }))).user as { facts: object }).facts).not.toHaveProperty("last_active_at");
  });

  it("does the same per item in a batch", async () => {
    const w = await withDates();
    const b = await json(
      await handleBatch(request("POST", w.auth, { users: [{ userId: "u_1", facts: { last_active_at: "2026-09-20T08:00:00Z" } }, { userId: "u_2", facts: { last_active_at: "soon" } }] }), w.deps),
    );
    expect(b).toMatchObject({ applied: 2, failed: 0 });
    expect(b.results).toMatchObject([{ index: 1, userId: "u_2", status: "applied", reason: "fields_ignored", fields: [{ path: "facts.last_active_at" }] }]);
  });

  it("checks nothing while date facts are switched off", async () => {
    delete process.env.CONNECT_DATE_FACTS;
    const w = await withDates();
    const b = await json(await w.patch("u_1", { facts: { last_active_at: "last Tuesday" } }));
    expect(b).toMatchObject({ applied: true, user: { facts: { last_active_at: "last Tuesday" } } });
    expect(b.ignoredFields).toBeUndefined();
  });
});

describe("POST /api/v2/users/batch", () => {
  it("applies item by item; reports the ignored and failed ones, and applied ones with ignored fields", async () => {
    const w = await setup();
    await w.patch("u_2", { firstName: "New", updatedAt: "2026-09-25T11:00:00Z" });
    const res = await handleBatch(
      request("POST", w.auth, {
        users: [
          { userId: "u_1", email: "one@example.com" },
          { userId: "u_2", firstName: "Old", updatedAt: "2026-09-25T10:00:00Z" },
          { userId: "u_3", timezone: "Mars/Olympus" },
          { email: "no-id@example.com" },
        ],
      }),
      w.deps,
    );
    expect(res.status).toBe(200);
    const b = await json(res);
    expect(b).toMatchObject({ applied: 2, ignored: 1, failed: 1 });
    expect(b.results).toMatchObject([
      { index: 1, userId: "u_2", status: "ignored", reason: "stale_write" },
      { index: 2, userId: "u_3", status: "applied", reason: "fields_ignored", fields: [{ path: "timezone" }] },
      { index: 3, userId: null, status: "failed", reason: "invalid" },
    ]);
    expect((await w.get("u_1")).status).toBe(200);
  });

  it("refuses a malformed batch, or more than 100 users, as a whole", async () => {
    const w = await setup();
    const tooMany = { users: Array.from({ length: 101 }, (_, i) => ({ userId: `u_${i}` })) };
    expect((await handleBatch(request("POST", w.auth, tooMany), w.deps)).status).toBe(400);
    expect((await handleBatch(request("POST", w.auth, { people: [] }), w.deps)).status).toBe(400);
  });
});

describe("POST /api/v2/users/{userId}/events", () => {
  it("records a milestone once per idempotency key, for a user YouGrow holds", async () => {
    const w = await setup();
    const send = (body: unknown) => handleUserEvent(request("POST", w.auth, body), "u_1", w.deps);
    expect((await send({ event: "report.exported" })).status).toBe(404);
    await w.patch("u_1", { email: "alex@example.com" });
    expect(await json(await send({ event: "report.exported", idempotencyKey: "k1" }))).toEqual({ recorded: true, duplicate: false });
    expect(await json(await send({ event: "report.exported", idempotencyKey: "k1" }))).toEqual({ recorded: false, duplicate: true });
    expect((await send({ event: "user.signed_up" })).status).toBe(400);
  });
});

describe("sign-up enrolment through the API", () => {
  it("enrols on the write that carries signedUpAt, and a retry doesn't enrol twice", async () => {
    process.env.LIFECYCLE_ENABLED = "true";
    const db = new FakeFirestore();
    seedWorld(db);
    const { connection, secret } = await createConnection(lifecycleCtx, { name: "Acme", kind: "custom", catalog: SANDBOX_CATALOG }, db);
    const { journey } = await publishOnboarding(db, { mode: "live", connectionId: connection.id });
    const auth = { keyId: connection.keyId, secret };
    const deps: V2HttpDeps = { db, nowMs: () => T0 + 60_000 };
    const body = { email: "alex@example.com", signedUpAt: new Date(T0).toISOString(), consent: "consent" };
    expect((await handlePatchUser(request("PATCH", auth, body), "alex", deps)).status).toBe(200);
    expect((await handlePatchUser(request("PATCH", auth, body), "alex", deps)).status).toBe(200);
    const id = enrolmentDocId(journey.id, productUserDocId(connection.id, "alex"));
    expect(await forTenant(lifecycleCtx, db).lifecycleEnrolments.getById(id)).toMatchObject({ status: "active", anchorAt: new Date(T0).toISOString() });
    const view = await json(await handleGetUser(request("GET", auth), "alex", deps));
    expect(view.enrolments).toMatchObject([{ journeyId: journey.id, status: "active", mode: "live" }]);
  });
});

describe("entities: the things a person has several of (CONNECT_ENTITIES_ENABLED)", () => {
  beforeEach(() => {
    process.env.CONNECT_ENTITIES_ENABLED = "true";
  });
  afterEach(() => {
    delete process.env.CONNECT_ENTITIES_ENABLED;
  });

  it("stores them, merges each like the user, removes one with null, and returns them", async () => {
    const w = await setup();
    const first = await w.patch("u_1", {
      email: "a@example.com",
      entities: {
        brand_1: { kind: "brand", name: "Acme", parentId: "ws_1", role: "owner", steps: { create_brand: "2026-09-25T10:00:00Z" }, facts: { share_of_voice: 12 } },
        brand_2: { kind: "brand", name: "Beta", role: "owner" },
      },
    });
    expect(first.status).toBe(200);
    await w.patch("u_1", { entities: { brand_1: { steps: { run_audit: "2026-09-25T11:00:00Z" }, facts: { share_of_voice: null } }, brand_2: null } });
    const view = await json(await w.get("u_1"));
    expect(view.entities).toEqual({
      brand_1: {
        kind: "brand",
        name: "Acme",
        parentId: "ws_1",
        role: "owner",
        steps: { create_brand: "2026-09-25T10:00:00.000Z", run_audit: "2026-09-25T11:00:00.000Z" },
        facts: {},
        activeAt: null,
      },
    });
  });

  it("needs a kind the first time it sees an entity, and holds at most 50", async () => {
    const w = await setup();
    const res = await w.patch("u_1", { entities: { brand_1: { name: "Acme" } } });
    expect(res.status).toBe(400);
    expect(await json(res)).toMatchObject({ fields: [{ path: "entities.brand_1.kind" }] });
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`b${i}`, { kind: "brand" }]));
    expect((await w.patch("u_1", { entities: many })).status).toBe(400);
  });

  it("clears them when the user is erased", async () => {
    const w = await setup();
    await w.patch("u_1", { entities: { brand_1: { kind: "brand", name: "Acme" } } });
    await w.del("u_1");
    const stored = await forTenant(ctxA, w.db).productUsers.getById(productUserDocId(w.connection.id, "u_1"));
    expect(stored?.entities).toEqual({});
  });

  it("with the flag off, leaves entities out and says so, and applies the rest", async () => {
    delete process.env.CONNECT_ENTITIES_ENABLED;
    const w = await setup();
    const res = await json(await w.patch("u_1", { firstName: "Alex", entities: { brand_1: { kind: "brand" } } }));
    expect(res).toMatchObject({ applied: true, user: { firstName: "Alex", entities: {} }, ignoredFields: [{ path: "entities" }] });
  });

  it("keeps a milestone's entity on its Events row", async () => {
    const w = await setup();
    await w.patch("u_1", { entities: { brand_1: { kind: "brand" } } });
    const res = await handleUserEvent(request("POST", w.auth, { event: "audit.completed", entityId: "brand_1" }), "u_1", w.deps);
    expect(res.status).toBe(200);
    const rows = await forTenant(ctxA, w.db).productEvents.find({ limit: 20 });
    expect(rows.find((r) => r.event === "audit.completed")).toMatchObject({ entityId: "brand_1" });
  });

  it("can't be sent entity.created as an event: YouGrow derives it", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "a@example.com" });
    expect((await handleUserEvent(request("POST", w.auth, { event: "entity.created" }), "u_1", w.deps)).status).toBe(400);
  });
});

describe("the opt-in trigger through the API (LIFECYCLE_CONSENT_AT_SEND)", () => {
  afterEach(() => {
    delete process.env.LIFECYCLE_CONSENT_AT_SEND;
  });

  async function optInWorld() {
    process.env.LIFECYCLE_ENABLED = "true";
    process.env.LIFECYCLE_CONSENT_AT_SEND = "true";
    const db = new FakeFirestore();
    seedWorld(db);
    const { connection, secret } = await createConnection(lifecycleCtx, { name: "Acme", kind: "custom", catalog: SANDBOX_CATALOG }, db);
    const { journey } = await publishOnboarding(db, {
      mode: "live",
      connectionId: connection.id,
      settings: { trigger: { event: "user.marketing_consent_granted", maxEventAgeHours: 72 } },
    });
    const auth = { keyId: connection.keyId, secret };
    const deps: V2HttpDeps = { db, nowMs: () => T0 + 60_000 };
    const patch = (userId: string, body: unknown) => handlePatchUser(request("PATCH", auth, body), userId, deps);
    const enrolment = (userId: string) =>
      forTenant(lifecycleCtx, db).lifecycleEnrolments.getById(enrolmentDocId(journey.id, productUserDocId(connection.id, userId)));
    return { auth, deps, patch, enrolment };
  }

  it("enrols someone YouGrow knew once their consent becomes one the connection accepts", async () => {
    const w = await optInWorld();
    await w.patch("alex", { email: "alex@example.com", consent: "none" });
    expect(await w.enrolment("alex")).toBeNull();
    expect((await w.patch("alex", { consent: "consent" })).status).toBe(200);
    expect(await w.enrolment("alex")).toMatchObject({ status: "active", source: "trigger" });
  });

  it("doesn't fire on a user's first write (a sign-up or a backfill), or when consent stays the same", async () => {
    const w = await optInWorld();
    await w.patch("sam", { email: "sam@example.com", consent: "consent" });
    expect(await w.enrolment("sam")).toBeNull();
    await w.patch("sam", { firstName: "Sam", consent: "consent" });
    expect(await w.enrolment("sam")).toBeNull();
  });

  it("doesn't fire with the flag off", async () => {
    const w = await optInWorld();
    delete process.env.LIFECYCLE_CONSENT_AT_SEND;
    await w.patch("alex", { email: "alex@example.com", consent: "none" });
    await w.patch("alex", { consent: "consent" });
    expect(await w.enrolment("alex")).toBeNull();
  });

  it("can't be sent as an event: YouGrow derives it from consent", async () => {
    const w = await optInWorld();
    await w.patch("alex", { email: "alex@example.com" });
    const res = await handleUserEvent(request("POST", w.auth, { event: "user.marketing_consent_granted" }), "alex", w.deps);
    expect(res.status).toBe(400);
  });
});

describe("the opt-in trigger after the sign-up window (LIFECYCLE_OPT_IN_AFTER_SIGNUP)", () => {
  const HOUR = 3600_000;
  afterEach(() => {
    delete process.env.LIFECYCLE_CONSENT_AT_SEND;
    delete process.env.LIFECYCLE_OPT_IN_AFTER_SIGNUP;
  });

  /** An opt-in journey, plus a consent-only sign-up journey when `signupWindowHours` is given. */
  async function world(opts: { signupWindowHours?: number } = {}) {
    process.env.LIFECYCLE_ENABLED = "true";
    process.env.LIFECYCLE_CONSENT_AT_SEND = "true";
    process.env.LIFECYCLE_OPT_IN_AFTER_SIGNUP = "true";
    const db = new FakeFirestore();
    seedWorld(db);
    const { connection, secret } = await createConnection(lifecycleCtx, { name: "Acme", kind: "custom", catalog: SANDBOX_CATALOG }, db);
    const optIn = await publishOnboarding(db, {
      mode: "live",
      connectionId: connection.id,
      settings: { trigger: { event: "user.marketing_consent_granted", maxEventAgeHours: 72 } },
    });
    const signup = opts.signupWindowHours
      ? await publishOnboarding(db, {
          mode: "live",
          connectionId: connection.id,
          settings: { trigger: { event: "user.signed_up", maxEventAgeHours: opts.signupWindowHours }, entry: { requireMarketingConsent: true } },
        })
      : null;
    const auth = { keyId: connection.keyId, secret };
    let now = T0;
    const deps: V2HttpDeps = { db, nowMs: () => now };
    const patch = (userId: string, body: unknown) => handlePatchUser(request("PATCH", auth, body), userId, deps);
    const inJourney = async (journeyId: string, userId: string) =>
      (await forTenant(lifecycleCtx, db).lifecycleEnrolments.getById(enrolmentDocId(journeyId, productUserDocId(connection.id, userId)))) !== null;
    const signUp = (userId: string) => patch(userId, { email: `${userId}@example.com`, signedUpAt: new Date(T0).toISOString(), consent: "none" });
    return { patch, signUp, inJourney, optIn: optIn.journey.id, signup: signup?.journey.id ?? "", setNow: (ms: number) => (now = ms) };
  }

  it("doesn't fire for consent minutes after a first write without it: the sign-up journey takes them", async () => {
    const w = await world({ signupWindowHours: 72 });
    await w.signUp("alex");
    w.setNow(T0 + 5 * 60_000);
    await w.patch("alex", { consent: "consent" });
    expect(await w.inJourney(w.optIn, "alex")).toBe(false);
    expect(await w.inJourney(w.signup, "alex")).toBe(true);
  });

  it("fires for an opt-in after the sign-up window", async () => {
    const w = await world();
    await w.signUp("sam");
    w.setNow(T0 + 73 * HOUR);
    await w.patch("sam", { consent: "consent" });
    expect(await w.inJourney(w.optIn, "sam")).toBe(true);
  });

  it("waits for the longest sign-up window, so nobody joins both", async () => {
    const w = await world({ signupWindowHours: 168 });
    await w.signUp("kim");
    await w.signUp("lee");
    w.setNow(T0 + 100 * HOUR);
    await w.patch("kim", { consent: "consent" });
    expect([await w.inJourney(w.optIn, "kim"), await w.inJourney(w.signup, "kim")]).toEqual([false, true]);
    w.setNow(T0 + 170 * HOUR);
    await w.patch("lee", { consent: "consent" });
    expect([await w.inJourney(w.optIn, "lee"), await w.inJourney(w.signup, "lee")]).toEqual([true, false]);
  });

  it("counts from when YouGrow first heard of them when there's no signedUpAt", async () => {
    const w = await world();
    await w.patch("ash", { email: "ash@example.com", consent: "none" });
    w.setNow(T0 + HOUR);
    await w.patch("ash", { consent: "consent" });
    expect(await w.inJourney(w.optIn, "ash")).toBe(false);
    w.setNow(T0 + 2 * HOUR);
    await w.patch("ash", { consent: "none" });
    w.setNow(T0 + 80 * HOUR);
    await w.patch("ash", { consent: "consent" });
    expect(await w.inJourney(w.optIn, "ash")).toBe(true);
  });
});

describe("what the Events tab shows for API v2", () => {
  const rows = async (w: Awaited<ReturnType<typeof setup>>) => forTenant(ctxA, w.db).productEvents.find({ limit: 50 });
  const rejections = async (w: Awaited<ReturnType<typeof setup>>) =>
    (await forTenant(ctxA, w.db).connectionDiagnostics.getById(w.connection.id))?.recentRejections ?? [];

  it("keeps a row for a write that changed nothing, and no user id for one older than a deletion", async () => {
    const w = await setup();
    await w.patch("u_1", { firstName: "New", updatedAt: "2026-09-25T11:00:00Z" });
    await w.patch("u_1", { firstName: "Old", updatedAt: "2026-09-25T10:00:00Z" });
    expect((await rows(w)).filter((e) => !e.applied)).toMatchObject([{ externalUserId: "u_1", skipped: "stale_write" }]);
    await w.patch("u_2", { firstName: "Sam" });
    await w.del("u_2");
    await w.patch("u_2", { firstName: "Late", updatedAt: "2026-09-25T11:00:00Z" });
    const late = (await rows(w)).find((e) => e.skipped === "deleted_later");
    expect(late).toMatchObject({ applied: false, externalUserId: "", productUserId: "", payload: {} });
  });

  it("keeps a row for each erasure, without the user id, and still erases the user's own rows", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "a@example.com" });
    await w.del("u_1");
    const r = await rows(w);
    expect(r.some((e) => e.externalUserId === "u_1")).toBe(false);
    expect(r).toMatchObject([{ type: "erase", externalUserId: "", productUserId: "", applied: true }]);
  });

  it("lists 400s among the rejections, by field path and never by value", async () => {
    const w = await setup();
    expect((await w.patch("u_1", { subscribed: "yes-please" })).status).toBe(400);
    expect((await w.patch("u_1", "{not json")).status).toBe(400);
    const reasons = (await rejections(w)).map((x) => x.reason);
    expect(reasons).toEqual(expect.arrayContaining([expect.stringMatching(/^PATCH: invalid: subscribed/), "PATCH: invalid JSON"]));
    expect(JSON.stringify(reasons)).not.toContain("yes-please");
  });

  it("notes the profile fields it left as they were", async () => {
    const w = await setup();
    await w.patch("u_1", { timezone: "Mars/Olympus", firstName: "Alex" });
    expect(await rows(w)).toMatchObject([{ applied: true, payload: { firstName: "Alex" }, ignoredFields: ["timezone"] }]);
  });

  describe("writes that changed nothing (CONNECT_QUIET_UNCHANGED_WRITES)", () => {
    const unchanged = async (w: Awaited<ReturnType<typeof setup>>) =>
      (await forTenant(ctxA, w.db).connectionDiagnostics.getById(w.connection.id))?.unchangedWrites;
    beforeEach(() => {
      process.env.CONNECT_QUIET_UNCHANGED_WRITES = "true";
    });
    afterEach(() => {
      delete process.env.CONNECT_QUIET_UNCHANGED_WRITES;
    });

    it("leaves no row, counts it, and still keeps the write's time", async () => {
      const w = await setup();
      const state = { email: "a@example.com", firstName: "Alex", consent: "consent", facts: { projects: 2 } };
      await w.patch("u_1", { ...state, updatedAt: "2026-09-25T10:00:00Z" });
      await w.patch("u_1", { ...state, updatedAt: "2026-09-25T11:00:00Z" }); // a re-sync: nothing changed
      await w.patch("u_1", { ...state, facts: { projects: 3 } }); // a change
      await w.patch("u_1", { ...state, facts: { projects: 3 }, timezone: "Mars/Olympus" }); // nothing changed, but a field was left out
      expect(await rows(w)).toHaveLength(3);
      expect(await unchanged(w)).toMatchObject({ count: 1 });
      // The quiet write still moved the bar: an older write is now stale.
      const late = await json(await w.patch("u_1", { firstName: "Old", updatedAt: "2026-09-25T10:30:00Z" }));
      expect(late).toMatchObject({ applied: false, reason: "stale_write" });
    });

    it("counts unchanged batch items, and lists every write again with the flag off", async () => {
      const w = await setup();
      const batch = async (users: unknown[]) => json(await handleBatch(request("POST", w.auth, { users }), w.deps));
      const items = [
        { userId: "a", firstName: "Ann", facts: { projects: 1 } },
        { userId: "b", firstName: "Bo", traits: { plan: "pro" } },
      ];
      await batch(items);
      expect(await batch(items)).toMatchObject({ applied: 2, ignored: 0, failed: 0, results: [] });
      expect(await rows(w)).toHaveLength(2);
      expect(await unchanged(w)).toMatchObject({ count: 2 });
      delete process.env.CONNECT_QUIET_UNCHANGED_WRITES;
      await batch(items);
      expect(await rows(w)).toHaveLength(4);
    });
  });
});

describe("erasure cascade", () => {
  it("removes AI drafts, unlinks invites, and keeps opt-outs working without the address", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "Alex@Example.com" });
    const id = productUserDocId(w.connection.id, "u_1");
    w.db.seed("lifecycle_drafts", "d_1", { tenantId: ctxA.tenantId, productUserId: id, previewHtml: "<p>Hi Alex</p>" });
    w.db.seed("invites", "inv_1", { tenantId: ctxA.tenantId, productUserId: id, emailHash: "h" });
    await suppressEmail(ctxA, { email: "alex@example.com", reason: "unsubscribe", source: "footer" }, w.db);
    expect(await isSuppressedFor(ctxA, "alex@example.com", "onboarding", w.db)).toBe(true);

    expect((await w.del("u_1")).status).toBe(204);

    const repo = forTenant(ctxA, w.db);
    expect(await repo.lifecycleDrafts.getById("d_1")).toBeNull();
    expect(await repo.invites.getById("inv_1")).toMatchObject({ productUserId: null, emailHash: "h" });
    const rows = await repo.emailSuppressions.find({ where: [["reason", "==", "unsubscribe"]], limit: 5 });
    expect(rows.map((r) => [r.email, r.normalizedEmail])).toEqual([["", ""]]);
    expect(await isSuppressedFor(ctxA, "alex@example.com", "onboarding", w.db)).toBe(true); // still honoured
  });
});

describe("the person on product events (ONTOLOGY_PERSON_IDS_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  const rowsOf = (db: FakeFirestore) => db.dump("product_events") as Array<Record<string, unknown>>;

  it("writes the person on identify and track rows: their address, or their own pu: person before one", async () => {
    const w = await setup();
    const id = productUserDocId(w.connection.id, "u_1");
    await w.patch("u_1", { firstName: "Alex" });
    const noAddress = personIdForProductUser(ctxA.tenantId, { id, emailNormalized: null }, w.connection);
    expect(rowsOf(w.db).map((r) => r.personId)).toEqual([noAddress]);

    await w.patch("u_1", { email: "Alex@Example.com" });
    await handleUserEvent(request("POST", w.auth, { event: "report.exported" }), "u_1", w.deps);
    const withAddress = personIdForAddress(ctxA.tenantId, "alex@example.com");
    const rows = rowsOf(w.db);
    expect(rows).toHaveLength(3);
    expect(rows.slice(1).map((r) => [r.type, r.personId])).toEqual([
      ["identify", withAddress],
      ["track", withAddress],
    ]);
    expect(withAddress).not.toBe(noAddress);
  });

  it("writes it on batch rows too", async () => {
    const w = await setup();
    await handleBatch(request("POST", w.auth, { users: [{ userId: "u_1", email: "one@example.com" }, { userId: "u_2", email: "two@example.com" }] }), w.deps);
    expect(rowsOf(w.db).map((r) => r.personId).sort()).toEqual(
      [personIdForAddress(ctxA.tenantId, "one@example.com"), personIdForAddress(ctxA.tenantId, "two@example.com")].sort(),
    );
  });

  it("writes none on the erase row, or a late write after it", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "alex@example.com" });
    await w.del("u_1");
    await w.patch("u_1", { firstName: "Ghost", updatedAt: "2026-09-25T11:00:00Z" });
    const rows = rowsOf(w.db);
    const erase = rows.find((r) => r.type === "erase");
    expect(erase).toBeDefined();
    expect(erase).not.toHaveProperty("personId");
    const late = rows.find((r) => r.skipped === "deleted_later");
    expect(late).toBeDefined();
    expect(late).not.toHaveProperty("personId");
  });

  it("writes none for a sandbox's users", async () => {
    const db = new FakeFirestore();
    seedBrand(db, "ten_A");
    const { connection, secret } = await createConnection(
      ctxA,
      {
        name: "Sandbox",
        kind: "sandbox",
        catalog: SANDBOX_CATALOG,
        sandboxUsers: [{ userId: "sandbox_alex", email: "alex@example.com", firstName: "Alex", timezone: "Europe/London", steps: {}, facts: [], insights: [] }],
      },
      db,
    );
    const res = await handlePatchUser(request("PATCH", { keyId: connection.keyId, secret }, { email: "alex@example.com" }), "sandbox_alex", { db, nowMs: () => NOW });
    expect(res.status).toBe(200);
    expect(rowsOf(db)).toHaveLength(1);
    expect(rowsOf(db)[0]).not.toHaveProperty("personId");
  });

  it("writes none while the switch is off, or the person links are", async () => {
    for (const [links, ids] of [["true", "false"], ["false", "true"]] as const) {
      vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", links);
      vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", ids);
      const w = await setup();
      await w.patch("u_1", { email: "alex@example.com" });
      await handleUserEvent(request("POST", w.auth, { event: "report.exported" }), "u_1", w.deps);
      expect(rowsOf(w.db)).toHaveLength(2);
      for (const r of rowsOf(w.db)) expect(r).not.toHaveProperty("personId");
    }
  });
});

describe("person moves after a product write (ONTOLOGY_PERSON_IDS_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  const moves = (db: FakeFirestore) => db.dump("person_moves") as Array<Record<string, unknown>>;

  it("a user saved with no address, then with one, is merged: a pending move and a queued repoint job", async () => {
    const w = await setup();
    const id = productUserDocId(w.connection.id, "u_1");
    await w.patch("u_1", { firstName: "Alex" });
    expect(moves(w.db)).toHaveLength(0);
    await w.patch("u_1", { email: "alex@example.com" });
    const ada = personIdForAddress(ctxA.tenantId, "alex@example.com")!;
    expect(moves(w.db)).toEqual([
      expect.objectContaining({
        kind: "record.merged",
        fromPersonId: personIdOf(ctxA.tenantId, `pu:${id}`),
        personId: ada,
        productUserId: id,
        connectionId: w.connection.id,
        repoint: "pending",
      }),
    ]);
    expect(w.db.raw("email_jobs", repointJobKey(ctxA.tenantId, id, ada))).toMatchObject({ type: "person_repoint", status: "pending", payload: { productUserId: id } });
    expect(JSON.stringify(moves(w.db))).not.toContain("alex@example.com");
  });

  it("the queued job brings their earlier rows along, then goes, and the move says done", async () => {
    const w = await setup();
    await w.patch("u_1", { firstName: "Alex" });
    await w.patch("u_1", { email: "alex@example.com" });
    // The scheduled drain (it has a deadline): inline drains leave person repoints to it.
    await processEmailJobs(ctxA, 25, w.db, { deadlineAt: Date.now() + 60_000 });
    const ada = personIdForAddress(ctxA.tenantId, "alex@example.com");
    expect((w.db.dump("product_events") as Array<Record<string, unknown>>).map((r) => r.personId)).toEqual([ada, ada]);
    expect(w.db.dump("email_jobs").filter((j) => j.type === "person_repoint")).toHaveLength(0);
    expect(moves(w.db)).toEqual([expect.objectContaining({ repoint: "done" })]);
  });

  it("a later address change is repointed, and so is an address that goes", async () => {
    const w = await setup();
    await w.patch("u_1", { email: "alex@example.com" });
    w.setNow(NOW + 1000);
    await w.patch("u_1", { email: "alex@new.example.com", updatedAt: new Date(NOW + 1000).toISOString() });
    w.setNow(NOW + 2000);
    await w.patch("u_1", { email: null, updatedAt: new Date(NOW + 2000).toISOString() });
    expect(moves(w.db).map((m) => [m.kind, m.fromPersonId, m.personId])).toEqual([
      ["record.repointed", personIdForAddress(ctxA.tenantId, "alex@example.com"), personIdForAddress(ctxA.tenantId, "alex@new.example.com")],
      ["record.repointed", personIdForAddress(ctxA.tenantId, "alex@new.example.com"), personIdOf(ctxA.tenantId, `pu:${productUserDocId(w.connection.id, "u_1")}`)],
    ]);
  });

  it("a batch with two writes for the same user at one time leaves two moves", async () => {
    const w = await setup();
    await w.patch("u_1", { firstName: "Alex" });
    await handleBatch(
      request("POST", w.auth, { users: [{ userId: "u_1", email: "one@example.com" }, { userId: "u_1", email: "two@example.com" }] }),
      w.deps,
    );
    const rows = moves(w.db);
    expect(rows.map((m) => m.kind)).toEqual(["record.merged", "record.repointed"]);
    expect(new Set(w.db.cols.get("person_moves")!.keys()).size).toBe(2);
  });

  it("leaves no move or job while the switch is off", async () => {
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
    const w = await setup();
    await w.patch("u_1", { firstName: "Alex" });
    await w.patch("u_1", { email: "alex@example.com" });
    expect(moves(w.db)).toHaveLength(0);
    expect(w.db.dump("email_jobs").filter((j) => j.type === "person_repoint")).toHaveLength(0);
  });
});

describe("event history and agent actions on DELETE /api/v2/users/{userId}", () => {
  const demo: TenantContext = { tenantId: "ten_demo", region: "us", source: "system" };
  const MEMBER = { type: "member" as const, id: "uid_1" };
  const AT = "2026-09-25T10:00:00.000Z";
  afterEach(() => vi.unstubAllEnvs());

  /** A field change about a person (naming the product user when given) and an open suggestion about them. */
  async function rowsAbout(db: FakeFirestore, personId: ContactPersonId, key: string, productUserId?: string) {
    await appendEvents(
      demo,
      [fieldChangedEvent({ subject: { type: "person", id: personId }, personId, productUserId: productUserId ?? null, fieldId: "plan", object: "person", before: null, after: "pro", source: "sync", actor: MEMBER, at: AT, nonce: () => key })],
      { db },
    );
    await proposeAgentAction(
      demo,
      {
        dedupeKey: agentDedupeKey("person_fields.suggest", key),
        agent: "vizzy",
        action: "person_fields.suggest",
        target: { type: "person", id: personId },
        personId,
        proposal: null,
        basis: null,
        signals: [],
        review: null,
        requestedBy: MEMBER,
        expiresAt: "2026-10-25T10:00:00.000Z",
        at: AT,
      },
      { db },
    );
  }
  const held = (db: FakeFirestore, field: "personId" | "productUserId", value: string) =>
    [...db.dump("ontology_events"), ...db.dump("agent_actions")].filter((r) => r.tenantId === "ten_demo" && r[field] === value).length;

  it("removes rows naming the user and rows under their pu: person, with every switch off", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "false");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "false");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
    const w = await setup(demo);
    await w.patch("u_1", { email: "alex@example.com" });
    await w.patch("u_2", { email: "sam@example.com" });
    const id = productUserDocId(w.connection.id, "u_1");
    const other = productUserDocId(w.connection.id, "u_2");
    const alex = personIdForAddress("ten_demo", "alex@example.com")!;
    await rowsAbout(w.db, alex, "named", id);
    await rowsAbout(w.db, productUserPersonId("ten_demo", id), "pu");
    await rowsAbout(w.db, productUserPersonId("ten_demo", other), "pu_other");
    expect((await w.del("u_1")).status).toBe(204);
    expect(held(w.db, "productUserId", id)).toBe(0);
    expect(held(w.db, "personId", productUserPersonId("ten_demo", id))).toBe(0);
    expect(held(w.db, "personId", productUserPersonId("ten_demo", other))).toBe(3);
  });

  it("after the user gained an address with ONTOLOGY_PERSON_IDS_ENABLED off, removes the pu: rows and the person's whose record went with them", async () => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
    const w = await setup(demo);
    await w.patch("u_1", { firstName: "Alex" });
    const id = productUserDocId(w.connection.id, "u_1");
    const puPerson = productUserPersonId("ten_demo", id);
    expect(w.db.raw("contacts", puPerson)).toBeDefined();
    await rowsAbout(w.db, puPerson, "before_address");
    await w.patch("u_1", { email: "alex@example.com" });
    expect(w.db.raw("contacts", puPerson)).toBeUndefined();
    const alex = personIdForAddress("ten_demo", "alex@example.com")!;
    expect(w.db.raw("contacts", alex)).toBeDefined();
    await rowsAbout(w.db, alex, "after_address");

    expect((await w.del("u_1")).status).toBe(204);
    expect(w.db.raw("contacts", alex)).toBeUndefined();
    expect(held(w.db, "personId", puPerson)).toBe(0);
    expect(held(w.db, "personId", alex)).toBe(0);
  });
});
