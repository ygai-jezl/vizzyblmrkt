import { getDb, isAlreadyExists } from "./firestore";
import { TenantIsolationError, TenantValidationError } from "./errors";
import type { FirestoreLike, QueryLike } from "./types";
import { keyPermissions, WORK_KEY_ID, WORK_KEY_LIMITS, WORK_KEY_PERMISSIONS, WorkKeySchema, type WorkKey, type WorkKeyDay, type WorkKeyDayCounter, type WorkKeyInput, type WorkKeyRevokeWhy } from "@/lib/work/keys/types";
import { revokedMarkOf } from "@/lib/work/keys/token";

/**
 * Work keys' only store (K's Work slice, plan section 4): `work_keys/{id}` in the control plane,
 * one document a key. No organisation is kept on it: who sees it, its view and its organisation's
 * limits are worked out live from its brand (src/lib/work/keys/service.ts).
 *
 * - Made with an atomic create, so a key id is never reused.
 * - Read by id, by equality on `userId`, by equality on `brandId`, and by `brandId` `in` a list of
 *   at most 30 a read. Each read is sorted in memory, newest first, so no composite index.
 * - Revoking clears the hash first, then marks the key revoked (revokeConnection's order: stop it
 *   working, then record it). The record is kept for audit, with no time to live.
 * - `lastUsedAt` and `lastTool` are written at most every 15 minutes a key.
 * - A key's day caps are counters on its own record (`today`), reset on a new day and reserved in
 *   one transaction before the write they count. The write itself lands in a regional database,
 *   and Firestore runs no transaction across two, so a write that then fails leaves the count one
 *   high: the cap errs strict.
 *
 * Never holds the key, an address or an IP.
 */

export const WORK_KEYS = "work_keys";
/** Ids in one `in` read (Firestore's limit). */
const IN_CHUNK = 30;
/** One page of an equality read; reads take every page up to MAX_READ. */
const PAGE = 300;
/** The most keys one read returns: far past the live caps, with years of revoked keys. */
const MAX_READ = 2_000;

function controlDb(db?: FirestoreLike): FirestoreLike {
  return db ?? (getDb() as unknown as FirestoreLike);
}

function checkId(id: string): void {
  if (typeof id !== "string" || !WORK_KEY_ID.test(id)) throw new TenantValidationError("bad_work_key:id");
}

function parsed(id: string, data: Record<string, unknown> | undefined): WorkKey | null {
  if (!data) return null;
  const r = WorkKeySchema.safeParse({ ...data, id });
  return r.success ? r.data : null;
}

/** Make a key's record. Throws TenantIsolationError if the id is taken (never re-pointed). */
export async function createWorkKey(key: WorkKeyInput, db?: FirestoreLike): Promise<WorkKey> {
  const first = WorkKeySchema.safeParse(key);
  if (!first.success) throw new TenantValidationError(`bad_work_key:${first.error.issues[0]?.path.join(".") ?? "shape"}`);
  const { id, ...doc } = first.data;
  try {
    await controlDb(db).collection(WORK_KEYS).doc(id).create(doc);
  } catch (err) {
    if (isAlreadyExists(err)) throw new TenantIsolationError(`${WORK_KEYS}/${id} already exists`);
    throw err;
  }
  return first.data;
}

/** A key by id, or null when there is none or it doesn't read as a key. */
export async function getWorkKey(id: string, db?: FirestoreLike): Promise<WorkKey | null> {
  if (typeof id !== "string" || !WORK_KEY_ID.test(id)) return null;
  const snap = await controlDb(db).collection(WORK_KEYS).doc(id).get();
  return snap.exists ? parsed(id, snap.data()) : null;
}

const newestFirst = (a: WorkKey, b: WorkKey) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1);

/** Every page of an equality read, in document id order, then newest first. */
async function readAll(build: () => QueryLike): Promise<WorkKey[]> {
  const out: WorkKey[] = [];
  let after: string | null = null;
  let seen = 0;
  for (;;) {
    let q = build().orderBy("__name__", "asc");
    if (after) q = q.startAfter(after);
    const snap = await q.limit(Math.min(PAGE, MAX_READ - seen)).get();
    for (const d of snap.docs) {
      const k = parsed(d.id, d.data());
      if (k) out.push(k);
    }
    seen += snap.docs.length;
    if (snap.docs.length < PAGE || seen >= MAX_READ) break;
    after = snap.docs[snap.docs.length - 1]!.id;
  }
  return out.sort(newestFirst);
}

/** A person's keys, in every organisation, newest first. */
export async function listWorkKeysByUser(userId: string, db?: FirestoreLike): Promise<WorkKey[]> {
  if (!userId) return [];
  const store = controlDb(db);
  return readAll(() => store.collection(WORK_KEYS).where("userId", "==", userId));
}

/** The keys made in a brand, newest first. */
export async function listWorkKeysByBrand(brandId: string, db?: FirestoreLike): Promise<WorkKey[]> {
  if (!brandId) return [];
  const store = controlDb(db);
  return readAll(() => store.collection(WORK_KEYS).where("brandId", "==", brandId));
}

/** The keys made in any of these brands, 30 brand ids a read, newest first. */
export async function listWorkKeysByBrands(brandIds: readonly string[], db?: FirestoreLike): Promise<WorkKey[]> {
  const ids = [...new Set(brandIds.filter(Boolean))];
  const store = controlDb(db);
  const out: WorkKey[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    out.push(...(await readAll(() => store.collection(WORK_KEYS).where("brandId", "in", chunk))));
  }
  return out.sort(newestFirst);
}

/** The most records the builds software check reads. */
const LIVE_KEY_READ = 20;

/**
 * Whether any of these brands has a key that isn't revoked and hasn't expired (K's Work slice,
 * decision 23: an organisation with one builds software). A connection from an app that signed in
 * (website builder 9) isn't a key: a plant shop that connects its chat app to Sites still doesn't
 * build software. One read of at most 20: equality on `revokedAt` (null) and `brandId` `in` the
 * first 30, which Firestore serves by merging its single field indexes, so no composite index; the
 * expiry is checked on the keys it finds. Keys past their expiry that nobody revoked, or
 * connections, can hide a live key behind them, so this can say no where a later key would say yes:
 * the lines it shows wait for the next key.
 */
export async function hasLiveWorkKeyIn(brandIds: readonly string[], now: Date, db?: FirestoreLike): Promise<boolean> {
  const ids = [...new Set(brandIds.filter(Boolean))].slice(0, IN_CHUNK);
  if (!ids.length) return false;
  const snap = await controlDb(db).collection(WORK_KEYS).where("brandId", "in", ids).where("revokedAt", "==", null).limit(LIVE_KEY_READ).get();
  return snap.docs.some((d) => {
    const key = parsed(d.id, d.data());
    return key !== null && !key.signIn && key.revokedAt === null && key.hash !== "" && Date.parse(key.expiresAt) > now.getTime();
  });
}

export interface WorkKeyRevoke {
  /** The user id of who revoked it. */
  by: string;
  why: WorkKeyRevokeWhy;
  at: string;
}

/**
 * Revoke a key: its hash is cleared first, so it stops working, then it is marked revoked with who,
 * when and why. If the second write fails, the key already works no more. A key revoked before is
 * left as it was. Null when there is no such key.
 */
export async function revokeWorkKey(id: string, revoke: WorkKeyRevoke, db?: FirestoreLike): Promise<WorkKey | null> {
  checkId(id);
  const ref = controlDb(db).collection(WORK_KEYS).doc(id);
  const snap = await ref.get();
  const key = snap.exists ? parsed(id, snap.data()) : null;
  if (!key) return null;
  if (key.revokedAt !== null) return key;
  await ref.update({ hash: "" });
  const mark = { revokedAt: revoke.at, revokedBy: revoke.by, revokedWhy: revoke.why, revokedMark: key.hash ? revokedMarkOf(key.hash) : null };
  await ref.update(mark);
  return { ...key, hash: "", ...mark };
}

/**
 * Note a call: `lastUsedAt` and `lastTool`, written only when the last write is 15 minutes old or
 * more. `known` is the lastUsedAt the caller already holds (the auth cache), so no read is needed.
 * True when it wrote.
 */
export async function touchWorkKey(id: string, use: { at: Date; tool: string; known: string | null }, db?: FirestoreLike): Promise<boolean> {
  checkId(id);
  if (use.known && use.at.getTime() - Date.parse(use.known) < WORK_KEY_LIMITS.touchEveryMs) return false;
  if (!/^[a-z][a-z_]{0,39}$/.test(use.tool)) throw new TenantValidationError("bad_work_key:tool");
  await controlDb(db).collection(WORK_KEYS).doc(id).update({ lastUsedAt: use.at.toISOString(), lastTool: use.tool });
  return true;
}

export type WorkKeyReservation = { ok: true; used: number } | { ok: false; why: "full"; used: number } | { ok: false; why: "missing" };

/**
 * Take one of a key's day allowance for `counter` on `day` (the key's brand's day), in one
 * transaction: a new day starts every counter at 0, a full counter refuses, else it adds one.
 * Refuses a revoked key. Throws when the database does.
 */
export async function reserveWorkKeyDay(id: string, counter: WorkKeyDayCounter, cap: number, day: string, db?: FirestoreLike): Promise<WorkKeyReservation> {
  checkId(id);
  if (!Number.isInteger(cap) || cap < 0) throw new TenantValidationError("bad_work_key:cap");
  const store = controlDb(db);
  const ref = store.collection(WORK_KEYS).doc(id);
  return store.runTransaction(async (txn): Promise<WorkKeyReservation> => {
    const snap = await txn.get(ref);
    const key = snap.exists ? parsed(id, snap.data()) : null;
    if (!key || key.revokedAt !== null || key.hash === "") return { ok: false, why: "missing" };
    const today: WorkKeyDay =
      key.today && key.today.day === day ? key.today : { day, logs: 0, suggestions: 0, drafts: 0, plans: 0, sessions: 0, notes: 0 };
    const used = today[counter] ?? 0;
    if (used >= cap) return { ok: false, why: "full", used };
    txn.update(ref, { today: { ...today, [counter]: used + 1 } });
    return { ok: true, used: used + 1 };
  });
}

/**
 * Count transcript bytes a key kept today (K's Work slice, at most `cap` a day), in one transaction
 * on its brand's `day`: refused when the day is full already, else the bytes are added (0 only
 * checks). Bytes are known once a part is kept, so a part can take a key past the line once.
 */
export async function addWorkKeyTranscriptBytes(id: string, bytes: number, cap: number, day: string, db?: FirestoreLike): Promise<WorkKeyReservation> {
  checkId(id);
  if (!Number.isInteger(bytes) || bytes < 0 || !Number.isInteger(cap) || cap < 0) throw new TenantValidationError("bad_work_key:bytes");
  const store = controlDb(db);
  const ref = store.collection(WORK_KEYS).doc(id);
  return store.runTransaction(async (txn): Promise<WorkKeyReservation> => {
    const snap = await txn.get(ref);
    const key = snap.exists ? parsed(id, snap.data()) : null;
    if (!key || key.revokedAt !== null || key.hash === "") return { ok: false, why: "missing" };
    const today: WorkKeyDay =
      key.today && key.today.day === day ? key.today : { day, logs: 0, suggestions: 0, drafts: 0, plans: 0, sessions: 0, notes: 0, transcriptBytes: 0 };
    const used = today.transcriptBytes ?? 0;
    if (used >= cap) return { ok: false, why: "full", used };
    if (bytes > 0) txn.update(ref, { today: { ...today, transcriptBytes: used + bytes } });
    return { ok: true, used: used + bytes };
  });
}

/** Set or clear the note that a key's hook needs updating (decision S18). A key that is gone changes nothing. */
export async function noteWorkKeyHook(id: string, hook: WorkKey["hook"], db?: FirestoreLike): Promise<void> {
  checkId(id);
  const parsedHook = WorkKeySchema.shape.hook.safeParse(hook ?? null);
  if (!parsedHook.success) throw new TenantValidationError("bad_work_key:hook");
  const ref = controlDb(db).collection(WORK_KEYS).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return;
  await ref.update({ hook: parsedHook.data ?? null });
}

/**
 * A person's live connection for one app in one brand (Sign in with YouGrow, website builder 9),
 * or null: an app that connects its second server joins the connection it already has. `builder` is the
 * app builder signing in, or null: a connection made for a builder's AI is found only by that AI's next
 * sign in, and any other sign in finds only the rest (Work task 85). Read by equality on `userId`, then
 * picked in memory, so no index.
 */
export async function findSignInConnection(userId: string, client: string, brandId: string, now: Date, db?: FirestoreLike, builder: string | null = null): Promise<WorkKey | null> {
  const mine = await listWorkKeysByUser(userId, db);
  return (
    mine.find(
      (k) =>
        k.signIn?.client === client &&
        (k.signIn.builder ?? null) === builder &&
        k.brandId === brandId &&
        k.revokedAt === null &&
        k.hash !== "" &&
        Date.parse(k.expiresAt) > now.getTime(),
    ) ?? null
  );
}

/**
 * End a connection's tokens for one server, or both, while the connection lives on: the count of
 * endings goes up in a transaction, and every token made under the old count is refused from now
 * on. Deleting those tokens afterwards is only tidying. Null when there is no such connection.
 */
export async function endSignInTokens(id: string, server: "sites" | "work" | null, db?: FirestoreLike): Promise<WorkKey | null> {
  checkId(id);
  const store = controlDb(db);
  const ref = store.collection(WORK_KEYS).doc(id);
  return store.runTransaction(async (txn): Promise<WorkKey | null> => {
    const snap = await txn.get(ref);
    const key = snap.exists ? parsed(id, snap.data()) : null;
    if (!key || !key.signIn) return null;
    const endings = { ...(key.signIn.endings ?? {}) };
    for (const s of server ? [server] : (["sites", "work"] as const)) endings[s] = (endings[s] ?? 0) + 1;
    const signIn = { ...key.signIn, endings };
    txn.update(ref, { signIn });
    return { ...key, signIn };
  });
}

/** What a person allows a connection they already have: one more server, the access they chose, and Products when they were asked. */
export interface SignInReach {
  server: "sites" | "work";
  access: WorkKey["access"];
  /** Ticked or not; left out when nobody was asked, and the connection then keeps what it has. */
  products?: boolean;
}

/**
 * Widen a live connection to another server, and set its access and Products to what its person
 * chose this time. What it opens is worked out from the record inside the transaction, so another
 * Allow at the same moment can't put back what this one took away. Only a connection changes, never a
 * key; a revoked one is left as it was. Null when there is no such connection.
 */
export async function widenSignInConnection(id: string, reach: SignInReach, db?: FirestoreLike): Promise<WorkKey | null> {
  checkId(id);
  const ref = controlDb(db).collection(WORK_KEYS).doc(id);
  const store = controlDb(db);
  return store.runTransaction(async (txn): Promise<WorkKey | null> => {
    const snap = await txn.get(ref);
    const key = snap.exists ? parsed(id, snap.data()) : null;
    if (!key || !key.signIn || key.revokedAt !== null || key.hash === "") return null;
    const held = keyPermissions(key);
    const permissions = WORK_KEY_PERMISSIONS.filter((p) => (p === "products" && reach.products !== undefined ? reach.products : p === reach.server || held.includes(p)));
    const next = WorkKeySchema.safeParse({ ...key, permissions, access: reach.access });
    if (!next.success) throw new TenantValidationError("bad_work_key:reach");
    txn.update(ref, { permissions: next.data.permissions, access: next.data.access });
    return next.data;
  });
}
