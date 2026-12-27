import { TenantValidationError } from "./errors";
import { getDb } from "./firestore";
import type { DocRefLike, FirestoreLike, TransactionLike } from "./types";
import { LaneDocSchema, LaneMarkSchema, type LaneDoc, type LaneMark } from "@/lib/types/loopLane";
import { RETRO_DOC_ID, RetroLaneDocSchema, type RetroHomeLost, type RetroLaneDoc } from "@/lib/loops/retro/types";
import { ShipLaneDocSchema, type ShipLaneDoc } from "@/lib/work/shipPath/types";
import type { Region } from "@/lib/types/tenant";

/**
 * The loops lane's control plane bookkeeping (`loop_lane`, learning loops steps 4 to 6). It is
 * the copy's own, not any brand's, so it lives in the control plane `(default)` database for every
 * region and is written only by the lane (src/lib/loops/tick.ts), for the retro document by an
 * operator's Settings › Loops, and for the ship path document by its own daily run:
 *
 * - the `lane` document (step 4): the lane's cursor through the brands, the brand count its page
 *   size follows, and the learner calls made today across the copy;
 * - one mark per organisation (step 5): `o:<organisationId>`, or `o:t:<tenantId>` for a brand with
 *   no organisation, so an organisation with several brands counts once in each cell across brands
 *   (`fleet_cells`, ./fleetCells.ts). A mark holds its newest week only. Nothing on screen reads it;
 * - the `retro` document (step 6, LOOPS_RETRO_ENABLED, RetroLaneDocSchema in
 *   src/lib/loops/retro/types.ts): where the weekly retro writes (the home organisation and brand,
 *   and the user id of the owner who runs the copy and picked it), the branch an operator picked,
 *   the last week written, the picks of a run in flight and its tries. Settings › Loops reads it,
 *   for the people who run the copy only. No addresses, no words and no counts. Setting, changing
 *   or losing the home clears the picks, the last week and the tries, so nothing carries from one
 *   home to the next;
 * - the `ship_path` document (WORK_SHIP_PATH_ENABLED, src/lib/work/shipPath/run.ts): the last day of
 *   the Log each region's paths hold (./workShipPaths.ts). Days only.
 *
 * Every mark id is built here from the brand's own record as the lane read it from the registry,
 * never from a request. A mark is erased with its organisation, and a brand's own mark with its
 * brand, once a path deletes either (the ontology names the gap).
 */
export const LOOP_LANE = "loop_lane" as const;

/** The one document the lane keeps for itself. */
export const LANE_DOC_ID = "lane" as const;

const controlDb = (db?: FirestoreLike): FirestoreLike => db ?? (getDb() as unknown as FirestoreLike);

/** The lane's document, or a fresh one (cursor at the start) when there is none or it can't be read. */
export async function readLoopLane(db?: FirestoreLike): Promise<LaneDoc> {
  const snap = await controlDb(db).collection(LOOP_LANE).doc(LANE_DOC_ID).get();
  const p = LaneDocSchema.safeParse((snap.exists ? snap.data()?.d : undefined) ?? {});
  return p.success ? p.data : LaneDocSchema.parse({});
}

/** Replace the lane's document: one write a run. */
export async function writeLoopLane(doc: LaneDoc, db?: FirestoreLike): Promise<void> {
  await controlDb(db).collection(LOOP_LANE).doc(LANE_DOC_ID).set({ d: LaneDocSchema.parse(doc) });
}

// --- One mark per organisation (step 5) ----------------------------------------------------

/** The ids a mark may hold: no colon or slash, so its parts stay apart and it stays one document. */
const MARK_ID_PART = /^[A-Za-z0-9_-]{1,160}$/;

function markPart(what: string, id: string): string {
  if (!MARK_ID_PART.test(id)) throw new TenantValidationError(`loop_lane needs ${what} of letters, digits, underscores and hyphens only`);
  return id;
}

/** The mark an organisation counts under: its organisation's, or the brand's own when it has none. */
export function laneMarkId(brand: { tenantId: string; organisationId?: string | null }): string {
  return brand.organisationId ? `o:${markPart("an organisation id", brand.organisationId)}` : `o:t:${markPart("a tenant id", brand.tenantId)}`;
}

const MARK_ID = /^o:(?:t:)?[A-Za-z0-9_-]{1,160}$/;

function markRef(markId: string, db?: FirestoreLike): DocRefLike {
  if (!MARK_ID.test(markId)) throw new TenantValidationError("loop_lane marks are o:<organisationId> or o:t:<tenantId>, built by laneMarkId");
  return controlDb(db).collection(LOOP_LANE).doc(markId);
}

/** Run a transaction in the control plane, where the marks live: the heartbeat moves one mark per transaction. */
export function runLaneTransaction<T>(fn: (txn: TransactionLike) => Promise<T>, db?: FirestoreLike): Promise<T> {
  return controlDb(db).runTransaction(fn);
}

/**
 * Inside runLaneTransaction: an organisation's mark as it is now, or null when it has none or what
 * is stored can't be read (the heartbeat then starts its week afresh, which can only undercount).
 */
export async function readLaneMarkTx(txn: TransactionLike, markId: string, db?: FirestoreLike): Promise<LaneMark | null> {
  const snap = await txn.get(markRef(markId, db));
  if (!snap.exists) return null;
  const p = LaneMarkSchema.safeParse(snap.data()?.d);
  return p.success ? p.data : null;
}

/** Inside runLaneTransaction, after its reads: replace an organisation's mark with its newest week. */
export function writeLaneMarkTx(txn: TransactionLike, markId: string, mark: LaneMark, db?: FirestoreLike): void {
  txn.set(markRef(markId, db), { d: LaneMarkSchema.parse(mark) });
}

// --- The weekly retro's document (step 6) ------------------------------------------------------

/** A retro document as kept: undefined fields left out, since Firestore keeps no undefined. */
function storedRetroDoc(doc: RetroLaneDoc): Record<string, unknown> {
  const parsed = RetroLaneDocSchema.parse(doc);
  return Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined));
}

const freshRetroDoc = (): RetroLaneDoc => RetroLaneDocSchema.parse({});

function retroRef(db?: FirestoreLike): DocRefLike {
  return controlDb(db).collection(LOOP_LANE).doc(RETRO_DOC_ID);
}

const retroDocOf = (data: Record<string, unknown> | undefined): RetroLaneDoc => {
  const p = RetroLaneDocSchema.safeParse(data?.d ?? {});
  return p.success ? p.data : freshRetroDoc();
};

/**
 * The weekly retro's document (LOOPS_RETRO_ENABLED), or a fresh one with no home when there is
 * none or what is stored can't be read: the retro then writes nothing until an operator picks the
 * home again. One read, which the loops lane makes each run.
 */
export async function readRetroLane(db?: FirestoreLike): Promise<RetroLaneDoc> {
  const snap = await retroRef(db).get();
  return retroDocOf(snap.exists ? snap.data() : undefined);
}

/**
 * Change the retro's document in one transaction on its freshest copy: `change` gets it as kept
 * and gives the new one, or null to leave it as it is. Answers the document as it now is.
 */
export async function updateRetroLane(change: (doc: RetroLaneDoc) => RetroLaneDoc | null, db?: FirestoreLike): Promise<RetroLaneDoc> {
  const ref = retroRef(db);
  return runLaneTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const current = retroDocOf(snap.exists ? snap.data() : undefined);
    const next = change(current);
    if (!next) return current;
    const stored = storedRetroDoc(next);
    txn.set(ref, { d: stored });
    return RetroLaneDocSchema.parse(stored);
  }, db);
}

/** What a new, changed or lost home clears, so nothing carries from one home to the next. */
function withoutRun(doc: RetroLaneDoc): RetroLaneDoc {
  const { pending: _pending, lastWeek: _lastWeek, lastRunAt: _lastRunAt, due: _due, tries: _tries, lastFailure: _lastFailure, ...rest } = doc;
  return { ...rest, failedDays: 0 };
}

/**
 * Set where the retro writes: the home organisation and brand, and the user id of the owner who
 * runs the copy and picked it (the caller has checked both). Setting or changing the home clears
 * the picks in flight, the last week written, a Run it now and the tries, and forgets why an
 * earlier home was lost. A move to another brand of the same organisation keeps the last week
 * written: the entry's id is the organisation's and the week's, so that week is written once.
 * The branch and the commit statuses reading stay: they are the copy's repo's.
 */
export async function setRetroHome(home: NonNullable<RetroLaneDoc["home"]>, db?: FirestoreLike): Promise<RetroLaneDoc> {
  return updateRetroLane((doc) => {
    const sameOrganisation = doc.home?.organisationId === home.organisationId;
    const { homeLost: _lost, ...rest } = withoutRun(doc);
    return { ...rest, ...(sameOrganisation && doc.lastWeek ? { lastWeek: doc.lastWeek } : {}), ...(sameOrganisation && doc.lastRunAt ? { lastRunAt: doc.lastRunAt } : {}), home };
  }, db);
}

/**
 * Lose the home: clear it with everything a home carries (picks, last week, Run it now, tries)
 * and keep why, with the organisation it was and who had picked it (ids only), so Settings › Loops
 * can ask an operator to pick it again and say whose home it was. With `onlyIf`, only when
 * the home is still that one (its organisation, or the very pick by its time), so a home picked
 * meanwhile stays. Answers whether it cleared one.
 */
export async function clearRetroHome(reason: RetroHomeLost, at: string, db?: FirestoreLike, onlyIf?: { organisationId?: string; setAt?: string }): Promise<boolean> {
  let cleared = false;
  await updateRetroLane((doc) => {
    const home = doc.home;
    if (!home) return null;
    if (onlyIf?.organisationId !== undefined && home.organisationId !== onlyIf.organisationId) return null;
    if (onlyIf?.setAt !== undefined && home.setAt !== onlyIf.setAt) return null;
    cleared = true;
    const { home: _home, ...rest } = withoutRun(doc);
    return { ...rest, homeLost: { reason, at, organisationId: home.organisationId, setBy: home.setBy } };
  }, db);
  return cleared;
}

// --- How you ship: the daily run's bookmark (WORK_SHIP_PATH_ENABLED) ---------------------------

/** The one document the daily run keeps for itself. */
export const SHIP_LANE_DOC_ID = "ship_path" as const;

const shipLaneOf = (data: Record<string, unknown> | undefined): ShipLaneDoc => {
  const p = ShipLaneDocSchema.safeParse(data?.d ?? {});
  return p.success ? p.data : ShipLaneDocSchema.parse({});
};

/** The last day each region's paths hold, or none for one never run or when it can't be read: the run then starts with the last month, which reading twice changes nothing in. */
export async function readShipLane(db?: FirestoreLike): Promise<ShipLaneDoc> {
  const snap = await controlDb(db).collection(LOOP_LANE).doc(SHIP_LANE_DOC_ID).get();
  return shipLaneOf(snap.exists ? snap.data() : undefined);
}

/** Say a region's paths hold the Log up to this day. Never moves a day back, so two runs at once keep the later one. */
export async function moveShipLane(region: Region, day: string, db?: FirestoreLike): Promise<void> {
  const ref = controlDb(db).collection(LOOP_LANE).doc(SHIP_LANE_DOC_ID);
  await runLaneTransaction(async (txn) => {
    const snap = await txn.get(ref);
    const current = shipLaneOf(snap.exists ? snap.data() : undefined);
    if ((current.days[region] ?? "") >= day) return;
    txn.set(ref, { d: ShipLaneDocSchema.parse({ days: { ...current.days, [region]: day } }) });
  }, db);
}
