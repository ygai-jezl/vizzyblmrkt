import { LOOP_RULES } from "@/lib/loops/registry";
import {
  BrandPointersSchema,
  ISO_WEEK_RE,
  LaneStateSchema,
  LOOP_DOC_PREFIXES,
  StampKeySchema,
  type BrandPointers,
  type CounterTree,
  type LaneState,
  type LoopDayDoc,
} from "@/lib/types/loopDay";
import { SCOPE_MAX_CHARS, SCOPE_RE } from "@/lib/types/loopStamp";
import { TenantIsolationError, TenantValidationError } from "./errors";
import { getDb } from "./firestore";
import { databaseIdForRegion } from "./region";
import { forTenant, TENANT_FIELD } from "./repository";
import type { DocRefLike, FirestoreLike, TenantContext, TransactionLike } from "./types";

/**
 * Tenant layer access for `loop_days` (regional, learning loops step 4): the loops' counts and
 * pointers per brand, with no words and no person (the ten kinds are in src/lib/types/loopDay.ts).
 * Reads and counter writes go through `forTenant(ctx).loopDays`, which checks each document is
 * this brand's; the transaction that moves `lb:` with its version row reaches the collection here,
 * the only other place allowed to (ESLint exempts src/lib/tenant/**).
 *
 * Every id is built here from the server's tenant id, never from a request, and holds that id
 * whole between colons, so a brand's ids never reach another brand's documents.
 */
export const LOOP_DAYS = "loop_days" as const;

const DAY_MS = 86_400_000;

/** The tenant ids an id may hold: no colon or slash, so the id's parts stay apart. */
const TENANT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function tenantPart(tenantId: string): string {
  if (!TENANT_ID_RE.test(tenantId)) throw new TenantValidationError("loop_days needs a tenant id of letters, digits, underscores and hyphens only");
  return tenantId;
}

/** A 12 hex hash: what names the inputs (`in:`) and each of their parts (`ip:`). */
const H12_RE = /^[0-9a-f]{12}$/;

function hashPart(h12: string): string {
  if (!H12_RE.test(h12)) throw new TenantValidationError("loop_days needs a hash of 12 lower case hex digits");
  return h12;
}

function weekPart(isoWeek: string): string {
  if (!ISO_WEEK_RE.test(isoWeek)) throw new TenantValidationError(`loop_days needs an ISO week such as 2026-W48, not ${isoWeek}`);
  return isoWeek;
}

/** A place and a situation a choice is kept by (src/lib/types/loopPicks.ts): a name from a fixed list, or a hash. */
const PICK_PART_RE = /^[A-Za-z0-9_]{1,40}$/;

function pickPart(part: string): string {
  if (!PICK_PART_RE.test(part)) throw new TenantValidationError("loop_days needs a place and a situation of letters, digits and underscores only");
  return part;
}

/** The ids of a brand's loop documents (src/lib/types/loopDay.ts). */
export const loopDayId = {
  /** A week's counters, in one of LOOP_RULES.shards shards, numbered from 0. */
  week(tenantId: string, isoWeek: string, shard: number): string {
    if (!Number.isInteger(shard) || shard < 0 || shard >= LOOP_RULES.shards) throw new TenantValidationError(`loop_days has shards 0 to ${LOOP_RULES.shards - 1}`);
    return `${LOOP_DOC_PREFIXES.week}:${tenantPart(tenantId)}:${weekPart(isoWeek)}:${shard}`;
  },
  /** The week folded from its shards. */
  folded(tenantId: string, isoWeek: string): string {
    return `${LOOP_DOC_PREFIXES.folded}:${tenantPart(tenantId)}:${weekPart(isoWeek)}`;
  },
  /** One learned version's totals, for a scope whose line learns. */
  version(tenantId: string, scope: string, v: number): string {
    if (scope.length > SCOPE_MAX_CHARS || !SCOPE_RE.test(scope)) throw new TenantValidationError(`loop_days needs a scope such as image_style.natural_photo, not ${scope}`);
    if (!Number.isInteger(v) || v < 0) throw new TenantValidationError("loop_days needs a version of 0 or more");
    return `${LOOP_DOC_PREFIXES.version}:${tenantPart(tenantId)}:${scope}:${v}`;
  },
  /** Which version each scope uses, the pause and the opt out. */
  brand: (tenantId: string) => `${LOOP_DOC_PREFIXES.brand}:${tenantPart(tenantId)}`,
  /** The lane's own state. */
  lane: (tenantId: string) => `${LOOP_DOC_PREFIXES.lane}:${tenantPart(tenantId)}`,
  /** The stamp key. */
  key: (tenantId: string) => `${LOOP_DOC_PREFIXES.key}:${tenantPart(tenantId)}`,
  /** Vizzy's week: each chat turn counted by the version of Vizzy that answered it. One document, never sharded. */
  vizzyWeek(tenantId: string, isoWeek: string): string {
    return `${LOOP_DOC_PREFIXES.vizzy}:${tenantPart(tenantId)}:${weekPart(isoWeek)}`;
  },
  /** The inputs of one Vizzy answer or article draft, by their pack hash (src/lib/agents/inputs.ts). */
  inputs(tenantId: string, pack: string): string {
    return `${LOOP_DOC_PREFIXES.inputs}:${tenantPart(tenantId)}:${hashPart(pack)}`;
  },
  /** One part of the inputs, by its hash. */
  part(tenantId: string, h12: string): string {
    return `${LOOP_DOC_PREFIXES.part}:${tenantPart(tenantId)}:${hashPart(h12)}`;
  },
  /** What people picked in one situation of one place (src/lib/loops/picks/keep.ts). */
  picks(tenantId: string, place: string, situation: string): string {
    return `${LOOP_DOC_PREFIXES.picks}:${tenantPart(tenantId)}:${pickPart(place)}:${pickPart(situation)}`;
  },
};

/** The Monday an ISO week starts on, at midnight UTC. */
export function isoWeekStart(isoWeek: string): Date {
  const [year, week] = weekPart(isoWeek).split("-W").map(Number) as [number, number];
  // 4 January is always in week 1; step back to its Monday, then on by whole weeks.
  const jan4 = Date.UTC(year, 0, 4);
  const mondayOfWeek1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS;
  return new Date(mondayOfWeek1 + (week - 1) * 7 * DAY_MS);
}

/**
 * When a week's documents go, by the time to live policy on ttlAt: a week's shards
 * LOOP_RULES.shardDays after the week ends, its folded copy LOOP_RULES.foldedKeepDays after, and
 * Vizzy's week LOOP_RULES.vizzyWeekDays after. Readers never rely on it: they pick weeks by
 * computed id.
 */
export function loopDayTtlAt(kind: "week" | "folded" | "vizzy", isoWeek: string): Date {
  const weekEnds = isoWeekStart(isoWeek).getTime() + 7 * DAY_MS;
  const days = kind === "week" ? LOOP_RULES.shardDays : kind === "folded" ? LOOP_RULES.foldedKeepDays : LOOP_RULES.vizzyWeekDays;
  return new Date(weekEnds + days * DAY_MS);
}

/** When an inputs document (`in:` or `ip:`) goes, by the time to live policy on ttlAt: LOOP_RULES.inputsDays after it was last used. */
export function inputsTtlAt(now: Date): Date {
  return new Date(now.getTime() + LOOP_RULES.inputsDays * DAY_MS);
}

/**
 * When a situation's choices (`lp:`) go, by the time to live policy on ttlAt: LOOP_RULES.picksDays
 * after the last one's day. A day and never a time, as a time could be matched to when one decision
 * was made elsewhere.
 */
export function picksTtlAt(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + LOOP_RULES.picksDays));
}

/** The same for counts of investor follow-ups, at the start of that month: a follow-up's own record keeps whose it was and when it was decided, so even a day could lead to one. */
export function pickCountsTtlAt(now: Date): Date {
  const at = picksTtlAt(now);
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
}

const regionalDb = (ctx: TenantContext, db?: FirestoreLike): FirestoreLike => db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);

/** An id must be one this brand's helpers built. */
function ownId(ctx: TenantContext, id: string): string {
  const parts = id.split(":");
  const prefixes: readonly string[] = Object.values(LOOP_DOC_PREFIXES);
  if (parts.length < 2 || !prefixes.includes(parts[0]!) || parts[1] !== tenantPart(ctx.tenantId)) {
    throw new TenantIsolationError(`${LOOP_DAYS}/${id} is not one of this brand's loop documents`);
  }
  return id;
}

/** Loop documents by id, each checked to be this brand's; a missing one is null. One read each, all at once. */
export async function readLoopDays(ctx: TenantContext, ids: readonly string[], db?: FirestoreLike): Promise<Array<LoopDayDoc | null>> {
  const repo = forTenant(ctx, db).loopDays;
  return Promise.all(ids.map((id) => repo.getById(ownId(ctx, id))));
}

/**
 * Add to a loop document's counters under `d`, in one merged write of increments: never a read
 * and never a transaction, so writers at once never wait on each other. The caller keeps it from
 * failing the work it counts (the meter's rule).
 */
export async function addToLoopDay(ctx: TenantContext, id: string, deltas: CounterTree, opts: { ttlAt?: Date } = {}, db?: FirestoreLike): Promise<void> {
  await forTenant(ctx, db).loopDays.increment(ownId(ctx, id), { d: deltas }, opts.ttlAt ? { ttlAt: opts.ttlAt } : {});
}

/**
 * Add to Vizzy's week (`vw:`), with its time to live, in one merged write of increments like
 * addToLoopDay: counts only, by hashes and names, with no words and no person. The caller keeps it
 * from failing the chat turn it counts.
 */
export async function addToVizzyWeek(ctx: TenantContext, isoWeek: string, deltas: CounterTree, db?: FirestoreLike): Promise<void> {
  await addToLoopDay(ctx, loopDayId.vizzyWeek(ctx.tenantId, isoWeek), deltas, { ttlAt: loopDayTtlAt("vizzy", isoWeek) }, db);
}

/**
 * The brand's own Vizzy weeks (`vw:`) for these ISO weeks, in the order asked; a week with none is
 * null. One batched read by ids built from the server's tenant id, so another brand's weeks are
 * never read. get_learning reads them (src/lib/loops/agentApi.ts).
 */
export async function readVizzyWeeks(ctx: TenantContext, isoWeeks: readonly string[], db?: FirestoreLike): Promise<Array<LoopDayDoc | null>> {
  return readLoopDays(ctx, isoWeeks.map((w) => loopDayId.vizzyWeek(ctx.tenantId, w)), db);
}

/** What keepLoopDoc did: wrote it new, moved the time to live of the one there, or left it, as it was kept lately. */
export type KeptLoopDoc = "created" | "refreshed" | "fresh";

/**
 * Keep a loop document whose `d` never changes once written (the inputs' `in:` and `ip:`, named by
 * the hash of what they hold): create it with its time to live when it is absent, and when it is
 * there already, move its ttlAt on only when the stored one is more than `refreshMs` older than the
 * new one, so a document used often is written at most once in that time. A create that loses the
 * race to another writer reads as there already (create refuses an id that exists), as stampKeyFor
 * does. Never changes `d`.
 */
export async function keepLoopDoc(
  ctx: TenantContext,
  id: string,
  d: Record<string, unknown>,
  opts: { ttlAt: Date; refreshMs: number },
  db?: FirestoreLike,
): Promise<KeptLoopDoc> {
  const repo = forTenant(ctx, db).loopDays;
  const own = ownId(ctx, id);
  try {
    await repo.create(own, { d, ttlAt: opts.ttlAt });
    return "created";
  } catch (err) {
    if (!(err instanceof TenantIsolationError)) throw err;
  }
  const doc = await repo.getById(own);
  if (!doc) throw new TenantIsolationError(`${LOOP_DAYS}/${own} is not this brand's`);
  const stored = ttlMs(doc.ttlAt);
  if (stored !== null && opts.ttlAt.getTime() - stored < opts.refreshMs) return "fresh";
  await repo.update(own, { ttlAt: opts.ttlAt });
  return "refreshed";
}

/** A stored ttlAt in milliseconds, as a Date or a Firestore Timestamp; null when it isn't one. */
export function ttlMs(ttlAt: LoopDayDoc["ttlAt"] | unknown): number | null {
  if (ttlAt instanceof Date) return ttlAt.getTime();
  if (ttlAt && typeof ttlAt === "object" && typeof (ttlAt as { toDate?: unknown }).toDate === "function") {
    const d = (ttlAt as { toDate(): Date }).toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d.getTime() : null;
  }
  return null;
}

/**
 * Merge fields into a loop document's `d`, in one write with no read: the verdict run keeps a
 * version's check and reads on its `lv:` this way (learning loops step 4, 3.8).
 */
export async function mergeLoopDay(ctx: TenantContext, id: string, d: Record<string, unknown>, db?: FirestoreLike): Promise<void> {
  await regionalDb(ctx, db)
    .collection(LOOP_DAYS)
    .doc(ownId(ctx, id))
    .set({ [TENANT_FIELD]: ctx.tenantId, d }, { merge: true });
}

/** Inside runLoopsTransaction: loop documents by id, each checked to be this brand's; a missing one is null. Reads only. */
export async function readLoopDaysTx(txn: TransactionLike, ctx: TenantContext, ids: readonly string[], db?: FirestoreLike): Promise<Array<LoopDayDoc | null>> {
  const col = regionalDb(ctx, db).collection(LOOP_DAYS);
  const snaps = await Promise.all(ids.map((id) => txn.get(col.doc(ownId(ctx, id)))));
  return snaps.map((snap) => {
    if (!snap.exists) return null;
    const data = snap.data() ?? {};
    if (data[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`${LOOP_DAYS}/${snap.id} is not this brand's`);
    return { id: snap.id, ...data } as LoopDayDoc;
  });
}

/**
 * Inside runLoopsTransaction, after its reads: replace a loop document's `d` (and its time to live,
 * for a week's documents). The fold writes a folded week, a version's totals and the lane's state
 * this way, all in one commit (learning loops step 4).
 */
export function setLoopDayTx(txn: TransactionLike, ctx: TenantContext, id: string, d: Record<string, unknown>, opts: { ttlAt?: Date } = {}, db?: FirestoreLike): void {
  txn.set(regionalDb(ctx, db).collection(LOOP_DAYS).doc(ownId(ctx, id)), { [TENANT_FIELD]: ctx.tenantId, d, ...(opts.ttlAt ? { ttlAt: opts.ttlAt } : {}) });
}

/** The brand's pointers (`lb:`), or none yet. */
export async function readBrandPointers(ctx: TenantContext, db?: FirestoreLike): Promise<BrandPointers> {
  const [doc] = await readLoopDays(ctx, [loopDayId.brand(ctx.tenantId)], db);
  return parsePointers(doc?.d);
}

function parsePointers(d: unknown): BrandPointers {
  const p = BrandPointersSchema.safeParse(d ?? {});
  return p.success ? p.data : BrandPointersSchema.parse({});
}

/** Run a transaction in the brand's regional database, where `lb:` and its version rows live. */
export function runLoopsTransaction<T>(ctx: TenantContext, fn: (txn: TransactionLike) => Promise<T>, db?: FirestoreLike): Promise<T> {
  return regionalDb(ctx, db).runTransaction(fn);
}

function brandRef(ctx: TenantContext, db?: FirestoreLike): DocRefLike {
  return regionalDb(ctx, db).collection(LOOP_DAYS).doc(loopDayId.brand(ctx.tenantId));
}

/** Inside runLoopsTransaction: the brand's pointers as they are now. */
export async function readBrandPointersTx(txn: TransactionLike, ctx: TenantContext, db?: FirestoreLike): Promise<BrandPointers> {
  const snap = await txn.get(brandRef(ctx, db));
  if (!snap.exists) return parsePointers(undefined);
  const data = snap.data() ?? {};
  if (data[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`${LOOP_DAYS}/${snap.id} is not this brand's`);
  return parsePointers(data.d);
}

/** Inside runLoopsTransaction, after its reads: replace the brand's pointers, in the same commit as the version row. */
export function writeBrandPointersTx(txn: TransactionLike, ctx: TenantContext, pointers: BrandPointers, db?: FirestoreLike): void {
  txn.set(brandRef(ctx, db), { [TENANT_FIELD]: ctx.tenantId, d: BrandPointersSchema.parse(pointers) });
}

/**
 * Pause or resume one loop's learning for a brand, by its key in the pointers' pause map, in one
 * transaction: whatever it learned stays in use, and nothing new is learned until it is resumed.
 * Pausing a paused loop keeps the time it was first paused.
 */
export async function setLearningPaused(ctx: TenantContext, loop: keyof NonNullable<BrandPointers["pause"]>, paused: boolean, o: { db?: FirestoreLike; now: Date }): Promise<void> {
  await runLoopsTransaction(
    ctx,
    async (txn) => {
      const pointers = await readBrandPointersTx(txn, ctx, o.db);
      const { [loop]: was, ...rest } = pointers.pause ?? {};
      writeBrandPointersTx(txn, ctx, { ...pointers, pause: paused ? { ...rest, [loop]: was ?? { at: o.now.toISOString() } } : rest }, o.db);
    },
    o.db,
  );
}

/** The lane's own state (`ls:`), or none yet. */
export async function readLaneState(ctx: TenantContext, db?: FirestoreLike): Promise<LaneState> {
  const [doc] = await readLoopDays(ctx, [loopDayId.lane(ctx.tenantId)], db);
  const p = LaneStateSchema.safeParse(doc?.d ?? {});
  return p.success ? p.data : {};
}

/** Merge fields into the lane's own state, in one write with no read. */
export async function mergeLaneState(ctx: TenantContext, patch: LaneState, db?: FirestoreLike): Promise<void> {
  const d = LaneStateSchema.parse(patch);
  await regionalDb(ctx, db)
    .collection(LOOP_DAYS)
    .doc(loopDayId.lane(ctx.tenantId))
    .set({ [TENANT_FIELD]: ctx.tenantId, d }, { merge: true });
}

/**
 * Take the rules learner's turn for the day (Work task 68): in one transaction, `due` reads the
 * state as it is now and `triedAt` moves to `now`, so of two instances visiting the brand at once
 * only one reads its chats and calls the model. The state it found, or null when it isn't due.
 */
export async function takeSessionRulesTurn(ctx: TenantContext, now: Date, due: (state: LaneState["sessionRules"]) => boolean, db?: FirestoreLike): Promise<NonNullable<LaneState["sessionRules"]> | null> {
  const id = loopDayId.lane(ctx.tenantId);
  return runLoopsTransaction(
    ctx,
    async (txn) => {
      const [doc] = await readLoopDaysTx(txn, ctx, [id], db);
      const p = LaneStateSchema.safeParse(doc?.d ?? {});
      const was = (p.success ? p.data.sessionRules : undefined) ?? {};
      if (!due(was)) return null;
      setLoopDayTx(txn, ctx, id, { ...(doc?.d ?? {}), sessionRules: { ...was, triedAt: now.toISOString() } }, {}, db);
      return was;
    },
    db,
  );
}

/**
 * The brand's stamp key (`lk:`): the stored one, or `fresh` stored with create() when there is
 * none. When two mint at once, the second create fails and it reads the first's key instead, so
 * a brand only ever has one. Only src/lib/loops/stamp.ts calls this.
 */
export async function stampKeyFor(ctx: TenantContext, fresh: () => string, db?: FirestoreLike): Promise<string> {
  const repo = forTenant(ctx, db).loopDays;
  const id = loopDayId.key(ctx.tenantId);
  const read = async () => {
    const doc = await repo.getById(id);
    const p = StampKeySchema.safeParse(doc?.d);
    return p.success ? p.data.key : null;
  };
  const stored = await read();
  if (stored) return stored;
  const key = StampKeySchema.parse({ key: fresh() }).key;
  try {
    await repo.create(id, { d: { key } });
    return key;
  } catch (err) {
    // Another mint won the race (create refuses an id that exists): use its key.
    if (!(err instanceof TenantIsolationError)) throw err;
    const theirs = await read();
    if (!theirs) throw err;
    return theirs;
  }
}
