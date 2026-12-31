import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { forTenant } from "@/lib/tenant";
import { TenantCollection } from "@/lib/tenant/repository";
import type { TenantContext } from "@/lib/tenant/types";
import type { ProductConnection } from "@/lib/types/productConnection";
import { createConnection, rotateConnectionSecret } from "./keys";
import { __resetConnectionCaches, invalidateConnectionCaches } from "./connectionAuth";
import { handleMe, handlePatchUser, type V2HttpDeps } from "./v2/http";
import { __resetWrongSecretNotes, noteRightSecret, noteWrongSecret, WRONG_SECRET_NOTE_MS } from "./wrongSecret";
import { touchHealth } from "./ingest";
import { recordContextHealth } from "./contextClient";
import { rotateProductConnectionSecret } from "./adminApi";
import { base44ConnectStatus } from "./base44Status";

const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const NOW = Date.parse("2026-12-17T20:25:00Z");
const BASE44 = { platform: "base44" as const, appId: null, by: "chosen" as const, at: "2026-12-17T20:23:00Z" };

beforeAll(() => {
  process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
});
beforeEach(() => {
  process.env.API_V2_ENABLED = "true";
  process.env.BASE44_CONNECT_ENABLED = "true";
  __resetConnectionCaches();
  __resetRateLimitState();
  __resetWrongSecretNotes();
});
afterEach(() => {
  delete process.env.API_V2_ENABLED;
  delete process.env.BASE44_CONNECT_ENABLED;
  vi.restoreAllMocks();
});

function request(auth: { keyId: string; secret: string } | null, body: unknown = { firstName: "Sam" }): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth) headers.authorization = `Basic ${Buffer.from(`${auth.keyId}:${auth.secret}`).toString("base64")}`;
  return new Request("https://yougrow.test/api/v2/users/u_1", { method: "PATCH", headers, body: JSON.stringify(body) });
}

async function setup(builtWith: typeof BASE44 | null = BASE44) {
  const db = new FakeFirestore();
  seedBrand(db, ctx.tenantId, { region: ctx.region });
  const { connection, secret } = await createConnection(ctx, { name: "base44test", kind: "custom", builtWith }, db);
  let now = NOW;
  const deps: V2HttpDeps = { db, nowMs: () => now };
  const right = { keyId: connection.keyId, secret };
  const wrong = { keyId: connection.keyId, secret: "ygs_not_the_one_yougrow_made" };
  const call = (auth: { keyId: string; secret: string } | null) => handlePatchUser(request(auth), "u_1", deps);
  const stored = async () => (await forTenant(ctx, db).productConnections.getById(connection.id))!;
  return { db, connection, right, wrong, call, stored, setNow: (ms: number) => (now = ms) };
}

describe("a wrong secret on a Base44 app's connection", () => {
  it("answers the same plain 401, and notes only the time on the connection", async () => {
    const w = await setup();
    const wrongRes = await w.call(w.wrong);
    const unknownRes = await w.call({ keyId: "ygk_nope", secret: w.right.secret });
    expect(wrongRes.status).toBe(401);
    expect(await wrongRes.json()).toEqual(await unknownRes.json());
    expect(wrongRes.headers.get("www-authenticate")).toBe(unknownRes.headers.get("www-authenticate"));
    const conn = await w.stored();
    expect(conn.health.lastWrongSecretAt).toBe(new Date(NOW).toISOString());
    expect(JSON.stringify(conn)).not.toContain(w.wrong.secret);
    expect(base44ConnectStatus(conn.health)).toBe("wrong_secret");
  });

  it("keeps what else health holds", async () => {
    const w = await setup();
    await w.call(w.right);
    w.setNow(NOW + 2 * WRONG_SECRET_NOTE_MS);
    await w.call(w.wrong);
    const conn = await w.stored();
    expect(conn.health.lastEventAt).toBe(new Date(NOW).toISOString());
    expect(conn.health.lastWrongSecretAt).toBe(new Date(NOW + 2 * WRONG_SECRET_NOTE_MS).toISOString());
  });

  it("writes at most once a minute, then again", async () => {
    const w = await setup();
    await w.call(w.wrong);
    w.setNow(NOW + 30_000);
    await w.call(w.wrong);
    // Another instance: no memory of the note and no cached connection; the stored note holds the limit.
    __resetConnectionCaches();
    __resetWrongSecretNotes();
    w.setNow(NOW + 59_000);
    expect((await w.call(w.wrong)).status).toBe(401);
    expect((await w.stored()).health.lastWrongSecretAt).toBe(new Date(NOW).toISOString());
    w.setNow(NOW + WRONG_SECRET_NOTE_MS + 1);
    await w.call(w.wrong);
    expect((await w.stored()).health.lastWrongSecretAt).toBe(new Date(NOW + WRONG_SECRET_NOTE_MS + 1).toISOString());
  });

  it("notes nothing for an unknown key id, a missing header or the right secret", async () => {
    const w = await setup();
    expect((await w.call({ keyId: "ygk_nope", secret: "ygs_x" })).status).toBe(401);
    expect((await w.call(null)).status).toBe(401);
    expect((await w.call(w.right)).status).toBe(200);
    const conn = await w.stored();
    expect(conn.health.lastWrongSecretAt ?? null).toBeNull();
    expect(base44ConnectStatus(conn.health)).toBe("connected");
  });

  it("shows a right secret after a wrong one at once, inside the minute, and stamps it once", async () => {
    const w = await setup();
    await w.call(w.right); // lastEventAt = NOW
    w.setNow(NOW + 10_000);
    await w.call(w.wrong);
    expect(base44ConnectStatus((await w.stored()).health)).toBe("wrong_secret");
    w.setNow(NOW + 20_000);
    expect((await w.call(w.right)).status).toBe(200);
    let conn = await w.stored();
    expect(conn.health.lastEventAt).toBe(new Date(NOW).toISOString()); // still once a minute
    expect(conn.health.lastAuthOkAt).toBe(new Date(NOW + 20_000).toISOString());
    expect(base44ConnectStatus(conn.health)).toBe("connected");
    w.setNow(NOW + 30_000);
    await w.call(w.right);
    conn = await w.stored();
    expect(conn.health.lastAuthOkAt).toBe(new Date(NOW + 20_000).toISOString());
  });

  it("clears on any call that signs in, such as a key check with GET /api/v2/me", async () => {
    const w = await setup();
    await w.call(w.wrong);
    const basic = (a: { keyId: string; secret: string }) => ({ authorization: `Basic ${Buffer.from(`${a.keyId}:${a.secret}`).toString("base64")}` });
    const me = await handleMe(new Request("https://yougrow.test/api/v2/me", { headers: basic(w.right) }), { db: w.db, nowMs: () => NOW + 5_000 });
    expect(me.status).toBe(200);
    expect(base44ConnectStatus((await w.stored()).health)).toBe("waiting");
  });

  it("a context pull's health from a connection read earlier keeps the note and its sign in", async () => {
    const w = await setup();
    const stale = await w.stored();
    await w.call(w.wrong);
    w.setNow(NOW + 5_000);
    await w.call(w.right);
    await recordContextHealth(ctx, stale, { ok: false, error: "timeout", latencyMs: 5_000 }, w.db);
    const conn = await w.stored();
    expect(conn.health.lastWrongSecretAt).toBe(new Date(NOW).toISOString());
    expect(conn.health.lastAuthOkAt).toBe(new Date(NOW + 5_000).toISOString());
    expect(conn.health.lastContextError).toBe("timeout");
    expect(conn.health.consecutiveContextFailures).toBe(1);
  });

  it("a good context pull from a connection read earlier keeps the note and its sign in too", async () => {
    const w = await setup();
    const stale = await w.stored();
    await w.call(w.wrong);
    w.setNow(NOW + 5_000);
    await w.call(w.right);
    await recordContextHealth(ctx, stale, { ok: true, context: {} as never, warnings: [], latencyMs: 10 }, w.db);
    const conn = await w.stored();
    expect(conn.health.lastWrongSecretAt).toBe(new Date(NOW).toISOString());
    expect(conn.health.lastAuthOkAt).toBe(new Date(NOW + 5_000).toISOString());
    expect(conn.health.lastContextOkAt).toEqual(expect.any(String));
    expect(conn.health.consecutiveContextFailures).toBe(0);
  });

  it("a health stamp from a connection read earlier never undoes the note", async () => {
    const w = await setup();
    const before = await w.stored(); // no note yet
    w.setNow(NOW + 1_000);
    await w.call(w.wrong);
    await touchHealth(ctx, before, { accepted: 1, duplicates: 0, rejected: [] }, NOW + 2 * WRONG_SECRET_NOTE_MS, w.db);
    const conn = await w.stored();
    expect(conn.health.lastWrongSecretAt).toBe(new Date(NOW + 1_000).toISOString());
    expect(conn.health.lastEventAt).toBe(new Date(NOW + 2 * WRONG_SECRET_NOTE_MS).toISOString());
  });

  it("notes the GET /api/v2/me check too", async () => {
    const w = await setup();
    const res = await handleMe(new Request("https://yougrow.test/api/v2/me", { headers: { authorization: `Basic ${Buffer.from(`${w.wrong.keyId}:${w.wrong.secret}`).toString("base64")}` } }), { db: w.db, nowMs: () => NOW });
    expect(res.status).toBe(401);
    expect((await w.stored()).health.lastWrongSecretAt).toBe(new Date(NOW).toISOString());
  });

  it("holds the limit in memory too, when the connection it read is older than the note", async () => {
    const w = await setup();
    const stale = await w.stored(); // read before any note, as a cached copy would be
    await noteWrongSecret(ctx, stale, NOW, w.db);
    await noteWrongSecret(ctx, stale, NOW + 30_000, w.db);
    expect((await w.stored()).health.lastWrongSecretAt).toBe(new Date(NOW).toISOString());
  });

  it("notes a wrong call straight after Make a new secret, not a minute later", async () => {
    const w = await setup();
    await w.call(w.wrong);
    expect((await rotateProductConnectionSecret(ctx, w.connection.id, w.db)).status).toBe(200);
    w.setNow(NOW + 5_000);
    await w.call(w.wrong);
    expect((await w.stored()).health.lastWrongSecretAt).toBe(new Date(NOW + 5_000).toISOString());
  });

  it("is cleared by a new secret", async () => {
    const w = await setup();
    await w.call(w.wrong);
    await rotateConnectionSecret(ctx, w.connection.id, w.db, NOW + 5_000);
    invalidateConnectionCaches(w.connection.keyId, ctx.tenantId, w.connection.id);
    const conn = await w.stored();
    expect(conn.health.lastWrongSecretAt).toBeNull();
    expect(base44ConnectStatus(conn.health)).toBe("waiting");
  });
});

describe("who gets a note", () => {
  it("never a product not built with Base44", async () => {
    const w = await setup(null);
    expect((await w.call(w.wrong)).status).toBe(401);
    expect((await w.stored()).health.lastWrongSecretAt ?? null).toBeNull();
  });

  it("no one while BASE44_CONNECT_ENABLED is off", async () => {
    const w = await setup();
    delete process.env.BASE44_CONNECT_ENABLED;
    expect((await w.call(w.wrong)).status).toBe(401);
    expect((await w.stored()).health.lastWrongSecretAt ?? null).toBeNull();
  });
});

describe("noteRightSecret", () => {
  it("writes nothing when there is no newer wrong secret note", async () => {
    const w = await setup();
    await noteRightSecret(ctx, await w.stored(), NOW, w.db);
    expect((await w.stored()).health.lastAuthOkAt ?? null).toBeNull();
  });

  it("a right call through the gate with no note writes nothing to the connection", async () => {
    const w = await setup();
    const before = w.db.writeCountFor("product_connections", w.connection.id);
    const basic = { authorization: `Basic ${Buffer.from(`${w.right.keyId}:${w.right.secret}`).toString("base64")}` };
    for (const ms of [NOW, NOW + 1_000, NOW + 2_000]) {
      const me = await handleMe(new Request("https://yougrow.test/api/v2/me", { headers: basic }), { db: w.db, nowMs: () => ms });
      expect(me.status).toBe(200);
    }
    expect(w.db.writeCountFor("product_connections", w.connection.id)).toBe(before);
  });

  it("stamps once for right calls that all read the connection before the stamp", async () => {
    const w = await setup();
    await w.call(w.wrong);
    const seen = await w.stored(); // every concurrent call holds this copy, note and all
    await Promise.all([noteRightSecret(ctx, seen, NOW + 1_000, w.db), noteRightSecret(ctx, seen, NOW + 1_001, w.db)]);
    await noteRightSecret(ctx, seen, NOW + 2_000, w.db);
    const writes = w.db.writeCountFor("product_connections", w.connection.id);
    expect((await w.stored()).health.lastAuthOkAt).toBe(new Date(NOW + 1_000).toISOString());
    await noteRightSecret(ctx, seen, NOW + 1_000 + WRONG_SECRET_NOTE_MS, w.db); // a minute on, it may try again
    expect(w.db.writeCountFor("product_connections", w.connection.id)).toBe(writes + 1);
  });

  it("a failed stamp still answers 200", async () => {
    const w = await setup();
    await w.call(w.wrong);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const update = TenantCollection.prototype.update;
    vi.spyOn(TenantCollection.prototype, "update").mockImplementation(async function (this: TenantCollection<never>, ...args) {
      if (JSON.stringify(args[1]).includes("lastAuthOkAt")) throw new Error("unavailable");
      return update.apply(this, args);
    });
    w.setNow(NOW + 5_000);
    expect((await w.call(w.right)).status).toBe(200);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("right secret stamp failed"));
  });

  it("tries a failed stamp again a minute later at most, not on every right call", async () => {
    const w = await setup();
    await w.call(w.wrong);
    const seen = await w.stored(); // the cached copy, note and all, that the right calls hold
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(TenantCollection.prototype, "update").mockRejectedValue(new Error("unavailable"));
    await noteRightSecret(ctx, seen, NOW + 1_000, w.db);
    await noteRightSecret(ctx, seen, NOW + 2_000, w.db);
    expect(warn).toHaveBeenCalledTimes(1);
    await noteRightSecret(ctx, seen, NOW + 1_000 + WRONG_SECRET_NOTE_MS, w.db);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("stamps nothing for a call that started before the note", async () => {
    const w = await setup();
    w.setNow(NOW + 5_000);
    await w.call(w.wrong);
    await noteRightSecret(ctx, await w.stored(), NOW + 4_000, w.db);
    expect((await w.stored()).health.lastAuthOkAt ?? null).toBeNull();
    await noteRightSecret(ctx, await w.stored(), NOW + 6_000, w.db); // and the next one still stamps
    expect((await w.stored()).health.lastAuthOkAt).toBe(new Date(NOW + 6_000).toISOString());
  });

  it("stamps nothing for a product not built with Base44, or with BASE44_CONNECT_ENABLED off", async () => {
    const other = await setup(null);
    const noted = { ...(await other.stored()), health: { lastWrongSecretAt: new Date(NOW).toISOString() } };
    await noteRightSecret(ctx, noted, NOW + 1_000, other.db);
    expect((await other.stored()).health.lastAuthOkAt ?? null).toBeNull();
    const w = await setup();
    await w.call(w.wrong);
    process.env.BASE44_CONNECT_ENABLED = "false";
    await noteRightSecret(ctx, await w.stored(), NOW + 1_000, w.db);
    expect((await w.stored()).health.lastAuthOkAt ?? null).toBeNull();
  });
});

describe("noteWrongSecret never changes the answer", () => {
  it("swallows a failed write", async () => {
    const db = new FakeFirestore();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const gone = { id: "pcn_gone", tenantId: ctx.tenantId, keyId: "ygk_gone", builtWith: BASE44, health: {} } as unknown as ProductConnection;
    await expect(noteWrongSecret(ctx, gone, NOW, db)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("wrong secret note failed for ten_A/pcn_gone"));
    expect(warn.mock.calls.flat().join(" ")).not.toContain("ygs_");
  });
});

describe("base44ConnectStatus", () => {
  it("waits, connects, and says when the latest call had the wrong secret", () => {
    expect(base44ConnectStatus(undefined)).toBe("waiting");
    expect(base44ConnectStatus({})).toBe("waiting");
    expect(base44ConnectStatus({ lastWrongSecretAt: "2026-12-17T20:25:00Z" })).toBe("wrong_secret");
    expect(base44ConnectStatus({ lastEventAt: "2026-12-17T20:26:00Z", lastWrongSecretAt: "2026-12-17T20:25:00Z" })).toBe("connected");
    expect(base44ConnectStatus({ lastEventAt: "2026-12-17T20:24:00Z", lastWrongSecretAt: "2026-12-17T20:25:00Z" })).toBe("wrong_secret");
    expect(base44ConnectStatus({ lastEventAt: "not a time", lastWrongSecretAt: null })).toBe("waiting");
  });
});
