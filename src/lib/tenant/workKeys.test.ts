import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { shapeRecordingFirestore } from "./testing/queryShape";
import { TenantIsolationError, TenantValidationError } from "./errors";
import {
  WORK_KEYS,
  createWorkKey,
  findSignInConnection,
  getWorkKey,
  listWorkKeysByBrand,
  listWorkKeysByBrands,
  listWorkKeysByUser,
  reserveWorkKeyDay,
  revokeWorkKey,
  touchWorkKey,
  widenSignInConnection,
  endSignInTokens,
} from "./workKeys";
import { newWorkKey, revokedMarkOf, workKeyHash, workKeyHint } from "@/lib/work/keys/token";
import type { WorkKey } from "@/lib/work/keys/types";
import type { FirestoreLike } from "./types";

// Work keys' store, on the fake control plane. Made up people and brands only (Lumen, Hearth Bakery).
const T0 = "2026-11-20T09:00:00.000Z";
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
let n = 0;
/** A fresh key id: `wk_` and 20 base32 characters. */
function keyId(): string {
  n += 1;
  let x = n;
  let s = "";
  while (x > 0) {
    s = B32[x % 32] + s;
    x = Math.floor(x / 32);
  }
  return `wk_${s.padStart(20, "a")}`;
}

function aKey(over: Partial<WorkKey> = {}): WorkKey {
  const made = newWorkKey();
  return {
    id: keyId(),
    userId: "uid_nina",
    brandId: "ten_lumen",
    name: "Laptop",
    app: "claude_code",
    access: "read_write",
    hash: workKeyHash(made.keyId, made.secret),
    hint: workKeyHint(made.secret),
    createdAt: T0,
    expiresAt: "2027-02-18T09:00:00.000Z",
    lastUsedAt: null,
    lastTool: null,
    today: null,
    revokedAt: null,
    revokedBy: null,
    revokedWhy: null,
    revokedMark: null,
    sessions: true,
    transcripts: false,
    ...over,
  };
}

describe("making a key's record", () => {
  it("creates it atomically, never over another, and reads it back by id", async () => {
    const db = new FakeFirestore();
    const key = aKey();
    await createWorkKey(key, db);
    expect(await getWorkKey(key.id, db)).toEqual(key);
    await expect(createWorkKey({ ...key, name: "Other" }, db)).rejects.toBeInstanceOf(TenantIsolationError);
    expect((await getWorkKey(key.id, db))?.name).toBe("Laptop");
  });

  it("refuses a record that isn't a key's, and keeps only the fields of one", async () => {
    const db = new FakeFirestore();
    await expect(createWorkKey(aKey({ id: "wk_short" }), db)).rejects.toBeInstanceOf(TenantValidationError);
    await expect(createWorkKey(aKey({ name: "" }), db)).rejects.toBeInstanceOf(TenantValidationError);
    await expect(createWorkKey(aKey({ name: "two\nlines" }), db)).rejects.toBeInstanceOf(TenantValidationError);
    await expect(createWorkKey(aKey({ hash: "not a hash" }), db)).rejects.toBeInstanceOf(TenantValidationError);
    await expect(createWorkKey({ ...aKey(), email: "nina@example.com" } as WorkKey, db)).resolves.toBeDefined();
    for (const doc of db.dump(WORK_KEYS)) expect(JSON.stringify(doc)).not.toContain("@");
  });

  it("holds no field with the key or its secret in it", async () => {
    const db = new FakeFirestore();
    const made = newWorkKey();
    await createWorkKey(aKey({ id: made.keyId, hash: workKeyHash(made.keyId, made.secret), hint: workKeyHint(made.secret) }), db);
    const stored = JSON.stringify(db.raw(WORK_KEYS, made.keyId));
    expect(stored).not.toContain(made.token);
    expect(stored).not.toContain(made.secret);
    expect(stored).not.toContain(made.token.slice(0, 40));
  });

  it("answers null for an id that isn't one, a missing key, or a record that doesn't read as a key", async () => {
    const db = new FakeFirestore();
    expect(await getWorkKey("nope", db)).toBeNull();
    expect(await getWorkKey(keyId(), db)).toBeNull();
    const id = keyId();
    db.seed(WORK_KEYS, id, { userId: "uid_nina" });
    expect(await getWorkKey(id, db)).toBeNull();
  });
});

describe("reading keys", () => {
  it("lists by person and by brand, newest first, by equality alone", async () => {
    const fake = new FakeFirestore();
    const ops: string[] = [];
    const db = shapeRecordingFirestore(fake, ops);
    const old = await createWorkKey(aKey({ createdAt: "2026-11-01T09:00:00.000Z" }), db);
    const mid = await createWorkKey(aKey({ createdAt: "2026-11-10T09:00:00.000Z", brandId: "ten_lumen-eu" }), db);
    const newest = await createWorkKey(aKey({ createdAt: T0 }), db);
    await createWorkKey(aKey({ userId: "uid_sam" }), db);
    expect((await listWorkKeysByUser("uid_nina", db)).map((k) => k.id)).toEqual([newest.id, mid.id, old.id]);
    expect((await listWorkKeysByBrand("ten_lumen-eu", db)).map((k) => k.id)).toEqual([mid.id]);
    expect(await listWorkKeysByUser("", db)).toEqual([]);
    // Equality on one field, in document id order: no composite index.
    expect(new Set(ops)).toEqual(new Set(["where userId ==", "where brandId ==", "orderBy __name__"]));
  });

  it("reads 31 brands in two `in` reads of at most 30", async () => {
    const fake = new FakeFirestore();
    const ops: string[] = [];
    const db = shapeRecordingFirestore(fake, ops);
    const brands = Array.from({ length: 31 }, (_, i) => `ten_b${i}`);
    for (const b of brands) await createWorkKey(aKey({ brandId: b }), db);
    await createWorkKey(aKey({ brandId: "ten_elsewhere" }), db);
    const asked: unknown[][] = [];
    const spy: FirestoreLike = {
      runTransaction: (fn) => db.runTransaction(fn),
      collection: (name) => {
        const col = db.collection(name);
        return new Proxy(col, {
          get(target, prop) {
            const v = Reflect.get(target, prop) as unknown;
            if (prop === "where") {
              return (field: string, op: string, value: unknown) => {
                if (op === "in") asked.push(value as unknown[]);
                return (v as (...a: unknown[]) => unknown).call(target, field, op, value);
              };
            }
            return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
          },
        });
      },
    };
    const keys = await listWorkKeysByBrands([...brands, brands[0]!], spy);
    expect(keys).toHaveLength(31);
    expect(keys.some((k) => k.brandId === "ten_elsewhere")).toBe(false);
    expect(asked.map((a) => a.length)).toEqual([30, 1]);
  });

  it("pages a long list in document id order", async () => {
    const db = new FakeFirestore();
    for (let i = 0; i < 305; i += 1) await createWorkKey(aKey({ revokedAt: T0, revokedBy: "uid_nina", revokedWhy: "replaced", hash: "" }), db);
    expect(await listWorkKeysByUser("uid_nina", db)).toHaveLength(305);
  });
});

describe("revoking a key", () => {
  it("clears the hash first, then marks it revoked, and keeps the record", async () => {
    const db = new FakeFirestore();
    const key = await createWorkKey(aKey(), db);
    const done = await revokeWorkKey(key.id, { by: "uid_nina", why: "lost", at: T0 }, db);
    expect(done).toMatchObject({ hash: "", revokedAt: T0, revokedBy: "uid_nina", revokedWhy: "lost", revokedMark: revokedMarkOf(key.hash) });
    expect(await getWorkKey(key.id, db)).toEqual(done);
    expect(db.raw(WORK_KEYS, key.id)).toBeDefined();
  });

  it("has stopped the key even when marking it fails", async () => {
    const fake = new FakeFirestore();
    const key = await createWorkKey(aKey(), fake);
    let updates = 0;
    const db: FirestoreLike = {
      runTransaction: (fn) => fake.runTransaction(fn),
      collection: (name) => {
        const col = fake.collection(name);
        return new Proxy(col, {
          get(target, prop) {
            if (prop === "doc") {
              return (id: string) => {
                const ref = target.doc(id);
                return new Proxy(ref, {
                  get(r, p) {
                    if (p === "update") {
                      return async (data: Record<string, unknown>) => {
                        updates += 1;
                        if (updates === 2) throw new Error("UNAVAILABLE");
                        return r.update(data);
                      };
                    }
                    const v = Reflect.get(r, p) as unknown;
                    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(r) : v;
                  },
                });
              };
            }
            const v = Reflect.get(target, prop) as unknown;
            return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
          },
        });
      },
    };
    await expect(revokeWorkKey(key.id, { by: "uid_nina", why: "lost", at: T0 }, db)).rejects.toThrow("UNAVAILABLE");
    const stored = await getWorkKey(key.id, fake);
    expect(stored?.hash).toBe("");
    expect(stored?.revokedAt).toBeNull();
  });

  it("leaves a key revoked before as it was, and answers null for none", async () => {
    const db = new FakeFirestore();
    const key = await createWorkKey(aKey(), db);
    await revokeWorkKey(key.id, { by: "uid_nina", why: "lost", at: T0 }, db);
    const again = await revokeWorkKey(key.id, { by: "uid_leo", why: "replaced", at: "2026-11-21T09:00:00.000Z" }, db);
    expect(again).toMatchObject({ revokedBy: "uid_nina", revokedWhy: "lost", revokedAt: T0 });
    expect(await revokeWorkKey(keyId(), { by: "uid_nina", why: "lost", at: T0 }, db)).toBeNull();
  });
});

describe("last used", () => {
  it("is written at most every 15 minutes a key", async () => {
    const db = new FakeFirestore();
    const key = await createWorkKey(aKey(), db);
    const at = new Date("2026-11-20T10:00:00.000Z");
    expect(await touchWorkKey(key.id, { at, tool: "get_task", known: null }, db)).toBe(true);
    expect((await getWorkKey(key.id, db))?.lastTool).toBe("get_task");
    const soon = new Date(at.getTime() + 14 * 60_000);
    expect(await touchWorkKey(key.id, { at: soon, tool: "save_plan", known: at.toISOString() }, db)).toBe(false);
    expect((await getWorkKey(key.id, db))?.lastTool).toBe("get_task");
    const later = new Date(at.getTime() + 15 * 60_000);
    expect(await touchWorkKey(key.id, { at: later, tool: "save_plan", known: at.toISOString() }, db)).toBe(true);
    expect(await getWorkKey(key.id, db)).toMatchObject({ lastUsedAt: later.toISOString(), lastTool: "save_plan" });
  });
});

describe("a key's day caps", () => {
  it("count one at a time up to the cap, and start again on a new day", async () => {
    const db = new FakeFirestore();
    const key = await createWorkKey(aKey(), db);
    expect(await reserveWorkKeyDay(key.id, "plans", 2, "2026-11-20", db)).toEqual({ ok: true, used: 1 });
    expect(await reserveWorkKeyDay(key.id, "plans", 2, "2026-11-20", db)).toEqual({ ok: true, used: 2 });
    expect(await reserveWorkKeyDay(key.id, "plans", 2, "2026-11-20", db)).toEqual({ ok: false, why: "full", used: 2 });
    // Another counter keeps its own count.
    expect(await reserveWorkKeyDay(key.id, "logs", 100, "2026-11-20", db)).toEqual({ ok: true, used: 1 });
    // A new day starts every counter at 0.
    expect(await reserveWorkKeyDay(key.id, "plans", 2, "2026-11-21", db)).toEqual({ ok: true, used: 1 });
    expect((await getWorkKey(key.id, db))?.today).toEqual({ day: "2026-11-21", logs: 0, suggestions: 0, drafts: 0, plans: 1, sessions: 0, notes: 0 });
  });

  it("lets only one of two reservations at 99 of 100 through", async () => {
    const db = new FakeFirestore();
    const key = await createWorkKey(aKey({ today: { day: "2026-11-20", logs: 99, suggestions: 0, drafts: 0, plans: 0, sessions: 0, notes: 0 } }), db);
    // The other reservation lands between this one's read and its commit.
    let other: Awaited<ReturnType<typeof reserveWorkKeyDay>> | undefined;
    db.onBeforeCommit = async () => {
      other = await reserveWorkKeyDay(key.id, "logs", 100, "2026-11-20", db);
    };
    const first = await reserveWorkKeyDay(key.id, "logs", 100, "2026-11-20", db);
    expect(other).toEqual({ ok: true, used: 100 });
    expect(first).toEqual({ ok: false, why: "full", used: 100 });
    expect((await getWorkKey(key.id, db))?.today?.logs).toBe(100);
  });

  it("refuses a revoked key or none", async () => {
    const db = new FakeFirestore();
    const key = await createWorkKey(aKey(), db);
    await revokeWorkKey(key.id, { by: "uid_nina", why: "lost", at: T0 }, db);
    expect(await reserveWorkKeyDay(key.id, "logs", 100, "2026-11-20", db)).toEqual({ ok: false, why: "missing" });
    expect(await reserveWorkKeyDay(keyId(), "logs", 100, "2026-11-20", db)).toEqual({ ok: false, why: "missing" });
  });
});

describe("a connection an app made by signing in (website builder 9)", () => {
  const NOW = new Date("2026-12-22T10:00:00.000Z");
  const connection = (over: Partial<WorkKey> = {}): WorkKey =>
    aKey({
      name: "Claude Code",
      hash: "ab".repeat(32),
      hint: "none",
      sessions: false,
      permissions: ["sites"],
      signIn: { client: "https://claude.example.test/oauth/client.json", host: "claude.example.test", back: "localhost" },
      ...over,
    });

  it("keeps its app, checked host and return host, and a key without one reads as before", async () => {
    const db = new FakeFirestore();
    const c = connection();
    await createWorkKey(c, db);
    expect(await getWorkKey(c.id, db)).toEqual(c);
    const k = aKey();
    await createWorkKey(k, db);
    expect((await getWorkKey(k.id, db))?.signIn).toBeUndefined();
    expect(Object.keys(db.raw(WORK_KEYS, k.id) ?? {})).not.toContain("signIn");
  });

  it("is found for its person, app and brand only, while live", async () => {
    const db = new FakeFirestore();
    const c = connection();
    await createWorkKey(c, db);
    await createWorkKey(connection({ brandId: "ten_hearth" }), db);
    await createWorkKey(aKey(), db);
    expect((await findSignInConnection("uid_nina", c.signIn!.client, "ten_lumen", NOW, db))?.id).toBe(c.id);
    expect(await findSignInConnection("uid_omar", c.signIn!.client, "ten_lumen", NOW, db)).toBeNull();
    expect(await findSignInConnection("uid_nina", "https://other.example.test/app.json", "ten_lumen", NOW, db)).toBeNull();
    await revokeWorkKey(c.id, { by: "uid_nina", why: "not_needed", at: NOW.toISOString() }, db);
    expect(await findSignInConnection("uid_nina", c.signIn!.client, "ten_lumen", NOW, db)).toBeNull();
  });

  it("is found for an app builder only when it was made for it, and for any other sign in only when it wasn't (Work task 85)", async () => {
    const db = new FakeFirestore();
    const plain = connection();
    const lovable = connection({ signIn: { ...plain.signIn!, back: "api.lovable.dev", builder: "lovable" } });
    await createWorkKey(plain, db);
    await createWorkKey(lovable, db);
    expect(await getWorkKey(lovable.id, db)).toEqual(lovable);
    const find = (builder?: string | null) => findSignInConnection("uid_nina", plain.signIn!.client, "ten_lumen", NOW, db, builder);
    expect((await find("lovable"))?.id).toBe(lovable.id);
    expect((await find())?.id).toBe(plain.id);
    expect((await find(null))?.id).toBe(plain.id);
    expect(await find("base44")).toBeNull();
    // Widening keeps whose it is.
    expect((await widenSignInConnection(lovable.id, { server: "sites", access: "read" }, db))?.signIn?.builder).toBe("lovable");
    expect((await endSignInTokens(lovable.id, "sites", db))?.signIn?.builder).toBe("lovable");
    expect((await getWorkKey(lovable.id, db))?.signIn?.builder).toBe("lovable");
  });

  it("takes day caps like a key, since its hash is random rather than empty", async () => {
    const db = new FakeFirestore();
    const c = connection();
    await createWorkKey(c, db);
    expect(await reserveWorkKeyDay(c.id, "logs", 5, "2026-12-22", db)).toEqual({ ok: true, used: 1 });
  });

  it("widens to another server, and never changes a key or a revoked connection", async () => {
    const db = new FakeFirestore();
    const c = connection();
    const k = aKey();
    await createWorkKey(c, db);
    await createWorkKey(k, db);
    expect(await widenSignInConnection(c.id, { server: "work", access: "read" }, db)).toMatchObject({ permissions: ["work", "sites"], access: "read" });
    expect(await widenSignInConnection(k.id, { server: "sites", access: "read" }, db)).toBeNull();
    expect((await getWorkKey(k.id, db))?.permissions).toBeUndefined();
    await revokeWorkKey(c.id, { by: "uid_nina", why: "not_needed", at: NOW.toISOString() }, db);
    expect(await widenSignInConnection(c.id, { server: "work", access: "read_write" }, db)).toBeNull();
  });

  it("opens Products or not as its person chose, and as it was when they weren't asked, from the record as it is now", async () => {
    const db = new FakeFirestore();
    const c = connection();
    await createWorkKey(c, db);
    const allow = async (reach: Parameters<typeof widenSignInConnection>[1]) => (await widenSignInConnection(c.id, reach, db))?.permissions;
    expect(await allow({ server: "sites", access: "read" })).toEqual(["sites"]);
    expect(await allow({ server: "sites", access: "read", products: true })).toEqual(["sites", "products"]);
    expect(await allow({ server: "work", access: "read" })).toEqual(["work", "sites", "products"]);
    expect(await allow({ server: "sites", access: "read", products: false })).toEqual(["work", "sites"]);
    expect(await allow({ server: "work", access: "read" })).toEqual(["work", "sites"]);
    expect((await getWorkKey(c.id, db))?.permissions).toEqual(["work", "sites"]);
  });

  it("counts each end of a server's tokens, or of both, keeps the rest of the connection, and never touches a key", async () => {
    const db = new FakeFirestore();
    const c = connection();
    const k = aKey();
    await createWorkKey(c, db);
    await createWorkKey(k, db);
    expect((await endSignInTokens(c.id, "sites", db))?.signIn?.endings).toEqual({ sites: 1 });
    expect((await endSignInTokens(c.id, null, db))?.signIn?.endings).toEqual({ sites: 2, work: 1 });
    const kept = await getWorkKey(c.id, db);
    expect(kept?.signIn).toEqual({ ...c.signIn, endings: { sites: 2, work: 1 } });
    expect(await widenSignInConnection(c.id, { server: "work", access: "read" }, db)).toMatchObject({ signIn: { endings: { sites: 2, work: 1 } } });
    expect(await endSignInTokens(k.id, "sites", db)).toBeNull();
    expect((await getWorkKey(k.id, db))?.signIn).toBeUndefined();
  });
});
