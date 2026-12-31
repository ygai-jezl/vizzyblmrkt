import { createHash, randomBytes } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { isAlreadyExists, isNotFound } from "./firestore";
import { TenantIsolationError, TenantValidationError } from "./errors";
import { ifRegionIsHere, provisionedRegions, regionStore, type OrganisationStores } from "./organisationConnections";
import { allocateWorkRefs, deleteWorkRefs } from "./workRefs";
import { organisationIdFor, organisationMembership } from "./organisations";
import { countAgentDecision } from "@/lib/loops/decisions";
import { planAgentTransition, readAgentActionTx, stageAgentTransition, type AgentTransitionOk, type TransitionError } from "./agentActions";
import { retryOnceOnExists } from "./ontologyEvents";
import { changeWorkSession, eraseWorkSessionsIn, repointBrandSessions, unlinkTaskSessions, WORK_SESSION_NOTES, WORK_SESSIONS, type DroppedStream } from "./workSessions";
import { WORK_SHIP_PATHS } from "./workShipPaths";
import { deleteSessionTranscript, transcriptStoreOf, type TranscriptStores } from "./workTranscripts";
import type { CollectionLike, DocRefLike, FirestoreLike, QueryLike, TenantContext, TransactionLike } from "./types";
import { isCanonicalInstant, type EventActor } from "@/lib/ontology/events";
import type { AgentAction, AgentActionId } from "@/lib/types/agentAction";
import type { Region } from "@/lib/types/tenant";
import type { WorkSession } from "@/lib/work/sessions/types";
import { STREAM_NOTES, streamRow } from "@/lib/work/sessions/link";
import { ShipRowSchema, type ShipRepo, type ShipRow } from "@/lib/work/shipPath/types";
import {
  DELIVERY_TOOLS,
  DeliverySchema,
  isClosedStatus,
  PLAN_STEPS,
  SET_BY_MEASURE,
  typedLinkKey,
  WORK_CHANGE_FIELDS,
  WORK_LIMITS,
  WORK_LOG_ID,
  WORK_PLAN_ID,
  WORK_SESSION_ID,
  WORK_TASK_ID,
  WorkLogRowSchema,
  WorkPlanSchema,
  WorkTaskSchema,
  workTaskOpen,
  type PlanLink,
  type PlanStep,
  type TypedLink,
  type DeliveryDetail,
  type DeliveryMoment,
  type WorkChangeField,
  type WorkCheck,
  type WorkCheckRow,
  type WorkDelivery,
  type WorkKeyApp,
  type WorkLogRow,
  type WorkLogRowOf,
  type WorkPlan,
  type WorkRecent,
  type WorkSource,
  type WorkTask,
  type WorkWho,
} from "@/lib/work/types";

/**
 * Work's only writer and reader (ADR-0020): `work_tasks`, `work_log` and the plan versions kept
 * in Work (`work_plans`, K's Work slice), in regional databases.
 *
 * Where things are kept (the Connectors 3 pattern, src/lib/tenant/organisationConnections.ts):
 * - A task lives in the regional database of the brand it names, or for a whole business task of
 *   the brand it was added from, and never moves database. Its log rows are kept beside it. An
 *   organisation has no region, so every read by organisation reads every provisioned region.
 * - A read by organisation names the regions that didn't answer (`unanswered`) instead of failing
 *   or taking silence for "none", so the list can say which region's tasks are hidden. Erasing
 *   is the exception: a region that fails throws, after the others are done.
 *
 * Every change to a task writes its log rows in the same transaction: one change row per field
 * changed, with the value before and after, or a check row for a check marked, moved or read. The
 * task keeps its last 20 changes in `recent`. Log rows are append only and have no time to live;
 * the one change ever made to one is when its brand moves (repointBrandWork): its organisation, and
 * the task numbers a Start's row lists (`shown`) go, as they are the old organisation's.
 * The store works `open` and `hasCheck` out itself, never from the caller.
 *
 * Queries: (organisationId, open, closedAt desc) for the list across brands, (organisationId, at
 * desc) for the Log; every other read is by id or by equality alone (in document id order), so it
 * needs no composite index. Refs come from src/lib/tenant/workRefs.ts, in the control plane.
 *
 * The delivery line (ADR-0038) adds two system reads across organisations in one region, for the
 * delivery lane only: the due list (deliveryNextAt <= now, in deliveryNextAt then document id
 * order, which the automatic single field index serves) and the seed pass (every task, in document
 * id order). `delivery` and `deliveryNextAt` are written only by recordWorkDelivery and the lane's
 * blind defer, never by a person's change, and the task writers set deliveryNextAt only when their
 * caller watches delivery (the switch is on).
 */

export const WORK_TASKS = "work_tasks";
export const WORK_LOG = "work_log";
export const WORK_PLANS = "work_plans";
const ORG_FIELD = "organisationId";
/** One page of an equality read; reads take every page. */
const PAGE = 300;
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** Each region's database (tests pass a fake per region), and the control plane's for refs. */
export interface WorkStores extends OrganisationStores, TranscriptStores {
  controlDb?: FirestoreLike;
}

/** `wt_` and 20 random base32 characters. */
export function newWorkTaskId(): string {
  const bytes = randomBytes(20);
  let out = "wt_";
  for (let i = 0; i < 20; i++) out += BASE32[bytes[i]! & 31];
  return out;
}

/** `wl_` and 24 random hex. */
export function newWorkLogId(): string {
  return `wl_${randomBytes(12).toString("hex")}`;
}

/** `wi_` and 16 random hex: one import, shared by every task it made. */
export function newWorkImportId(): string {
  return `wi_${randomBytes(8).toString("hex")}`;
}

function invalid(message: string): never {
  throw new TenantValidationError(`bad_work:${message}`);
}

function firstIssue(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.map(String).join(".")}:${issue.message}` : "invalid";
}

// --- Writes ------------------------------------------------------------------------------------

/** What a write says about itself: who, with which tool, when, and the day in the brand's time zone. */
export interface WorkWrite {
  source: WorkSource;
  at: string;
  /** YYYY-MM-DD in the time zone of the brand it is written from. */
  day: string;
  /**
   * The Work key the key path checked, on a coding agent's write. A coding agent's source is
   * refused without it, or with another key's id, and on every write a key never makes.
   */
  viaKey?: string;
}

/** A new task: the store works out open, hasCheck and recent, and stamps createdAt and updatedAt. The delivery fields are the lane's. */
export type NewWorkTask = Omit<WorkTask, "open" | "hasCheck" | "recent" | "createdAt" | "updatedAt" | "delivery" | "deliveryNextAt">;

/** What a change may set: never the identity fields or the delivery line's, which are stripped whatever a plan returns. */
export type WorkTaskPatch = Partial<
  Omit<WorkTask, "id" | "organisationId" | "region" | "addedFrom" | "ref" | "origin" | "recent" | "open" | "hasCheck" | "createdAt" | "updatedAt" | "delivery" | "deliveryNextAt">
>;

/**
 * What a task writer's caller says: watchDelivery (WORK_DELIVERY_ENABLED is on) marks the task for
 * the delivery lane when it gains a pull request link, or when a task with one gains, loses or
 * changes a switch link.
 */
export interface WorkWriteOpts {
  watchDelivery?: boolean;
}

export interface WorkChangePlan {
  patch: WorkTaskPatch;
  /** A check marked, moved on or read: written as a check row, so the check field itself writes no change row. */
  checkRow?: WorkCheckRow;
  /** The tasks Ready to start listed, by number, when this change is its Start: kept on the status row. */
  shown?: readonly number[];
}

export type WorkChangeResult =
  | { ok: true; task: WorkTask; rows: WorkLogRow[] }
  | { ok: false; why: "not_found" }
  | { ok: false; why: "unchanged"; task: WorkTask };

const FIXED = ["id", ORG_FIELD, "region", "addedFrom", "ref", "origin", "recent", "open", "hasCheck", "createdAt", "updatedAt", "delivery", "deliveryNextAt"] as const;
/** Fields that change with another and write no row of their own (closedAt goes with status). */
const QUIET = new Set<string>(["closedAt"]);
/** The task's own fields a change may set: "sessions" names coding sessions linked to it, which the task doesn't hold. */
const CHANGE_FIELDS = new Set<string>(WORK_CHANGE_FIELDS.filter((f) => f !== "added" && f !== "deleted" && f !== "sessions"));

/**
 * A coding agent writes to Work only through its person's Work key (K's Work slice): on a write
 * the key path marks with that key's id, and only the writes a key makes (log entries, a typed
 * link change, a plan version). Adding, deleting and saving a draft stay with people.
 */
function checkSource(s: WorkSource, viaKey?: string): void {
  if (s.who.kind !== "coding_agent") return;
  if (!viaKey || s.who.id !== viaKey) invalid("source:a coding agent writes to Work only through its Work key");
}

/** JSON with sorted keys, so two values read from different places compare equal. */
function stable(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
    .join(",")}}`;
}

/** A value short enough to keep on the task's recent list, or undefined (lists, maps, long text). */
function shortOf(v: unknown): string | number | boolean | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") return v.length <= WORK_LIMITS.recentValue ? v : `${v.slice(0, WORK_LIMITS.recentValue - 1)}…`;
  return undefined;
}

/**
 * The tools whose rows stay out of a task's recent list (its History): Work keeping the count on
 * a due measure's check is no change anyone made, as the Log leaves it out of Tasks that moved.
 */
const NOT_HISTORY = new Set(["work_count"]);

function recentOf(row: WorkLogRow): WorkRecent | null {
  const who = row.source.who;
  if (NOT_HISTORY.has(row.source.tool)) return null;
  if (row.kind === "change") {
    const before = row.field === "added" ? undefined : shortOf(row.before);
    const after = row.field === "added" ? undefined : shortOf(row.after);
    return { at: row.at, field: row.field, who, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) };
  }
  if (row.kind === "check") return { at: row.at, field: "check", who, after: row.check.read ?? row.check.action };
  return null;
}

function withRecent(current: readonly WorkRecent[], rows: readonly WorkLogRow[]): WorkRecent[] {
  const added = rows.map(recentOf).filter((r): r is WorkRecent => r !== null);
  return [...added.reverse(), ...current].slice(0, WORK_LIMITS.recent);
}

/** A log row checked against its schema, ready to store (without its id). */
function parsedRow(row: Record<string, unknown>): WorkLogRow {
  const parsed = WorkLogRowSchema.safeParse(row);
  if (!parsed.success) invalid(`log:${firstIssue(parsed.error)}`);
  return parsed.data;
}

function stageRow(txn: TransactionLike, store: FirestoreLike, row: WorkLogRow): void {
  const { id, ...doc } = row;
  txn.create(store.collection(WORK_LOG).doc(id), doc as unknown as Record<string, unknown>);
}

function changeRow(task: Pick<WorkTask, "id" | "organisationId" | "brandId" | "region">, write: WorkWrite, field: WorkChangeField, before: unknown, after: unknown, shown?: readonly number[]): WorkLogRow {
  return parsedRow({
    id: newWorkLogId(),
    organisationId: task.organisationId,
    brandId: task.brandId,
    region: task.region,
    day: write.day,
    at: write.at,
    source: write.source,
    kind: "change",
    taskId: task.id,
    field,
    before: before ?? null,
    after: after ?? null,
    ...(shown?.length ? { shown } : {}),
  });
}

/** The stored task, parsed; null when missing or another organisation's. Throws on one that doesn't parse. */
function parseStored(organisationId: string | null, id: string, data: Record<string, unknown> | undefined): WorkTask | null {
  if (!data) return null;
  if (organisationId !== null && data[ORG_FIELD] !== organisationId) return null;
  const parsed = WorkTaskSchema.safeParse({ ...data, id });
  if (!parsed.success) throw new TenantValidationError(`bad_work:stored:${firstIssue(parsed.error)}`);
  return parsed.data;
}

const taskRef = (store: FirestoreLike, id: string): DocRefLike => store.collection(WORK_TASKS).doc(id);

const prKeysOf = (links: readonly TypedLink[]): Set<string> => new Set(links.filter((l) => l.kind === "pull_request").map(typedLinkKey));
const switchKeysOf = (links: readonly TypedLink[]): string => links.filter((l) => l.kind === "switch").map(typedLinkKey).sort().join("\n");

/**
 * Whether a change of typed links wakes the delivery line: the links gain a pull request, or, on a
 * task with a pull request, a switch link is added or removed or its "none" reason changes.
 */
export function wakesDelivery(before: readonly TypedLink[], after: readonly TypedLink[]): boolean {
  const had = prKeysOf(before);
  const has = prKeysOf(after);
  for (const k of has) if (!had.has(k)) return true;
  return has.size > 0 && switchKeysOf(before) !== switchKeysOf(after);
}

/** A new task's input without the delivery fields, which only the lane writes. */
function withoutDelivery(input: NewWorkTask): NewWorkTask {
  const { delivery: _delivery, deliveryNextAt: _next, ...rest } = input as NewWorkTask & Partial<Pick<WorkTask, "delivery" | "deliveryNextAt">>;
  return rest;
}

/** The "added" row's after: what the loops count a task by when it is added. */
function addedSnapshot(t: WorkTask): Record<string, unknown> {
  return { ref: t.ref, title: t.title, origin: t.origin.kind, status: t.status, stage: t.stage, brandId: t.brandId, mustHave: t.mustHave, measure: t.measure?.kind ?? null };
}

/**
 * Make a task and its "added" row in one transaction in its region. The id and the ref are the
 * caller's (newWorkTaskId, allocateWorkRefs); an id that exists already is refused
 * (TenantIsolationError), never overwritten. A coding agent's origin waits for piece K.
 */
export async function createWorkTask(input: NewWorkTask, write: WorkWrite, stores: WorkStores = {}, opts: WorkWriteOpts = {}): Promise<{ task: WorkTask; rows: WorkLogRow[] }> {
  if (!WORK_TASK_ID.test(input.id)) invalid("id");
  if (input.origin?.kind === "coding_agent") invalid("origin:coding agents add tasks after piece K");
  checkSource(write.source);
  input = withoutDelivery(input);
  const candidate = {
    ...input,
    open: workTaskOpen(input),
    hasCheck: input.check != null,
    recent: [] as WorkRecent[],
    createdAt: write.at,
    updatedAt: write.at,
    ...(opts.watchDelivery && wakesDelivery([], input.typedLinks ?? []) ? { deliveryNextAt: write.at } : {}),
  };
  const first = WorkTaskSchema.safeParse(candidate);
  if (!first.success) invalid(firstIssue(first.error));
  const added = changeRow(first.data, write, "added", null, addedSnapshot(first.data));
  const task: WorkTask = { ...first.data, recent: withRecent([], [added]) };
  const store = regionStore(task.region, stores);
  const { id, ...doc } = task;
  try {
    await store.runTransaction(async (txn) => {
      txn.create(taskRef(store, id), doc as unknown as Record<string, unknown>);
      stageRow(txn, store, added);
    });
  } catch (err) {
    if (isAlreadyExists(err)) throw new TenantIsolationError(`${WORK_TASKS}/${id} already exists; refusing to overwrite`);
    throw err;
  }
  return { task, rows: [added] };
}

/** How a person's Add to Work or Edit then add moves the suggestion, written with the task. */
export interface SuggestionAccept {
  id: AgentActionId;
  by: EventActor;
  /** Refuse with "changed" unless the suggestion is still at this rev. */
  expectRev: number;
  /** The action's result, from the task as it is stored: `{ task, edited }`, never under `fields`. */
  result: (task: WorkTask) => Record<string, unknown>;
}

export type SuggestedTaskResult =
  | { ok: true; task: WorkTask; rows: WorkLogRow[]; action: AgentAction }
  | { ok: false; error: TransitionError | "exists" | "other_region" };

/**
 * Add a task from a Vizzy suggestion (Review's Add to Work, or Edit then add): the task, its
 * "added" row and the suggestion's move to acted with its result, in ONE transaction. That holds
 * only where the task and the suggestion share a database, so the task must be kept in the region
 * of the brand whose chat made the suggestion (other_region otherwise); Firestore runs no
 * transaction across databases (ADR-0002). The task takes the suggestion's target id, so a second
 * accept finds it (exists) or finds the suggestion decided (wrong_state), and nothing is written
 * twice. Reads first: the suggestion, then the task's id. Once it is saved, the move counts once
 * against the suggestion's stamp (learning loops step 5): kept for Add to Work, edited when Edit
 * then add changed a field (src/lib/loops/decisions.ts).
 */
export async function createSuggestedWorkTask(
  ctx: TenantContext,
  input: NewWorkTask,
  write: WorkWrite,
  accept: SuggestionAccept,
  stores: WorkStores = {},
  opts: WorkWriteOpts = {},
): Promise<SuggestedTaskResult> {
  if (!WORK_TASK_ID.test(input.id)) invalid("id");
  if (input.origin?.kind !== "suggestion" || input.origin.agentActionId !== accept.id) invalid("origin:a suggested task's origin names its suggestion");
  checkSource(write.source);
  if (input.region !== ctx.region) return { ok: false, error: "other_region" };
  input = withoutDelivery(input);
  const candidate = {
    ...input,
    open: workTaskOpen(input),
    hasCheck: input.check != null,
    recent: [] as WorkRecent[],
    createdAt: write.at,
    updatedAt: write.at,
    ...(opts.watchDelivery && wakesDelivery([], input.typedLinks ?? []) ? { deliveryNextAt: write.at } : {}),
  };
  const first = WorkTaskSchema.safeParse(candidate);
  if (!first.success) invalid(firstIssue(first.error));
  const added = changeRow(first.data, write, "added", null, addedSnapshot(first.data));
  const task: WorkTask = { ...first.data, recent: withRecent([], [added]) };
  const store = regionStore(task.region, stores);
  const { id, ...doc } = task;
  // The move the saved attempt planned: a transaction that runs again plans it again.
  let moved: AgentTransitionOk | null = null;
  const out = await retryOnceOnExists(() =>
    store.runTransaction(async (txn): Promise<SuggestedTaskResult> => {
      moved = null;
      const action = await readAgentActionTx(txn, store, ctx, accept.id);
      const existing = await txn.get(taskRef(store, id));
      if (!action || action.target.type !== "work_task" || action.target.id !== id) return { ok: false, error: "not_found" };
      if (existing.exists) return { ok: false, error: "exists" };
      const plan = planAgentTransition(action, { to: "acted", by: accept.by, at: write.at, expectRev: accept.expectRev, result: accept.result(task), clearDetails: false });
      if (!plan.ok) return { ok: false, error: plan.error };
      txn.create(taskRef(store, id), doc as unknown as Record<string, unknown>);
      stageRow(txn, store, added);
      stageAgentTransition(txn, store, ctx, plan);
      moved = plan;
      return { ok: true, task, rows: [added], action: plan.next };
    }),
  );
  await countSavedMove(ctx, out.ok ? moved : null, stores);
  return out;
}

/** Count a suggestion's or a draft's saved move against its stamp, in the brand's own region (src/lib/loops/decisions.ts). Never throws. */
async function countSavedMove(ctx: TenantContext, moved: AgentTransitionOk | null, stores: WorkStores): Promise<void> {
  if (!moved) return;
  const db = stores.regionDb?.(ctx.region);
  await countAgentDecision(ctx, moved.current, moved.next, db ? { db } : {});
}

/**
 * Change a task with the rows that record it, in one transaction in its region. `plan` sees the
 * freshest task and returns the fields to set (and a check row, for a check marked, moved or
 * read); the store writes one change row per field whose value changed, with its value before and
 * after. A plan that changes nothing writes nothing. Another organisation's task reads as not found.
 * With opts.watchDelivery, a change of typed links that wakes the delivery line (wakesDelivery)
 * also sets deliveryNextAt to now, so the lane reads the task on its next run.
 */
export async function changeWorkTask(
  organisationId: string,
  id: string,
  region: Region,
  plan: (current: WorkTask) => WorkChangePlan | null,
  write: WorkWrite,
  stores: WorkStores = {},
  opts: WorkWriteOpts = {},
): Promise<WorkChangeResult> {
  if (!WORK_TASK_ID.test(id) || !organisationId) return { ok: false, why: "not_found" };
  checkSource(write.source, write.viaKey);
  const store = regionStore(region, stores);
  return store.runTransaction(async (txn): Promise<WorkChangeResult> => {
    const snap = await txn.get(taskRef(store, id));
    const current = snap.exists ? parseStored(organisationId, id, snap.data()) : null;
    if (!current) return { ok: false, why: "not_found" };
    const planned = plan(current);
    if (!planned) return { ok: false, why: "unchanged", task: current };
    const patch: Record<string, unknown> = { ...planned.patch };
    for (const k of FIXED) delete patch[k];
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete patch[k];
    for (const k of Object.keys(patch)) if (!QUIET.has(k) && !CHANGE_FIELDS.has(k)) invalid(`patch:${k}`);
    const merged = { ...current, ...patch } as WorkTask;
    const read = WorkTaskSchema.safeParse({ ...merged, open: workTaskOpen(merged), hasCheck: merged.check !== null, updatedAt: write.at });
    if (!read.success) invalid(firstIssue(read.error));
    // What is stored, and what the rows say it became, is what the schema read: a key it doesn't
    // know never reaches the record.
    const parsed = read.data as unknown as Record<string, unknown>;
    const rows: WorkLogRow[] = [];
    for (const k of Object.keys(patch)) {
      if (QUIET.has(k) || (k === "check" && planned.checkRow)) continue;
      const before = (current as Record<string, unknown>)[k];
      const after = parsed[k] ?? null;
      // The row follows the task: a change of brand is filed under the brand it names now.
      if (stable(before) !== stable(after)) rows.push(changeRow({ ...current, brandId: read.data.brandId }, write, k as WorkChangeField, before, after, k === "status" ? planned.shown : undefined));
    }
    if (planned.checkRow) {
      rows.push(
        parsedRow({ id: newWorkLogId(), organisationId, brandId: read.data.brandId, region: current.region, day: write.day, at: write.at, source: write.source, kind: "check", taskId: id, check: planned.checkRow }),
      );
    }
    if (rows.length === 0) return { ok: false, why: "unchanged", task: current };
    const next: WorkTask = { ...read.data, recent: withRecent(current.recent, rows) };
    const update: Record<string, unknown> = Object.fromEntries(Object.keys(patch).map((k) => [k, parsed[k] ?? null]));
    Object.assign(update, { open: next.open, hasCheck: next.hasCheck, recent: next.recent, updatedAt: write.at });
    if (opts.watchDelivery && "typedLinks" in patch && wakesDelivery(current.typedLinks, read.data.typedLinks)) {
      next.deliveryNextAt = write.at;
      update.deliveryNextAt = write.at;
    }
    txn.update(taskRef(store, id), update);
    for (const r of rows) stageRow(txn, store, r);
    return { ok: true, task: next, rows };
  });
}

/**
 * Delete a task (admins and owners), leaving its "deleted" row and every earlier row in the log.
 * Its plan versions kept in Work go in the same transaction: each is found by its id (at most 20
 * a step), so a version saved at the same moment is never left behind. Not found for another
 * organisation's task.
 *
 * Then its coding sessions (K's Work slice, decision S14), after its own transaction, because a
 * session lives in its key's brand's region: a session linked only to it is removed, transcript
 * parts first, then notes and record, and one linked to other tasks loses its link. A session
 * whose parts can't be deleted now is kept, unlinked, so its record never goes while its parts
 * stay. Each open workstream it had on the Log gets a Done row ("The task was deleted"), so
 * nothing is left in flight. A region that fails leaves its sessions' links, which name a task
 * that is gone and read as no task.
 */
export async function deleteWorkTask(
  organisationId: string,
  id: string,
  region: Region,
  write: WorkWrite,
  stores: WorkStores = {},
): Promise<{ ok: true; row: WorkLogRow; plans: number; sessions: { removed: number; unlinked: number } } | { ok: false; why: "not_found" }> {
  if (!WORK_TASK_ID.test(id) || !organisationId) return { ok: false, why: "not_found" };
  checkSource(write.source);
  const store = regionStore(region, stores);
  const r = await store.runTransaction(async (txn) => {
    const snap = await txn.get(taskRef(store, id));
    const current = snap.exists ? parseStored(organisationId, id, snap.data()) : null;
    if (!current) return { ok: false as const, why: "not_found" as const };
    const plans: DocRefLike[] = [];
    for (const step of PLAN_STEPS) plans.push(...(await keptVersions(txn, store, id, step)).map((v) => v.ref));
    const row = changeRow(current, write, "deleted", addedSnapshot(current), null);
    txn.delete(taskRef(store, id));
    for (const ref of plans) txn.delete(ref);
    stageRow(txn, store, row);
    return { ok: true as const, row, plans: plans.length };
  });
  if (!r.ok) return r;
  const sessions = { removed: 0, unlinked: 0 };
  try {
    // A removed session's transcript parts go first (a failure is logged, and keeps the session).
    const done = await unlinkTaskSessions(organisationId, id, stores, { parts: (s) => deleteSessionTranscript(s.region, s.id, stores) });
    sessions.removed = done.removed.length;
    sessions.unlinked = done.unlinked.length;
    // Once more after, as Remove does, for a part that landed in between.
    for (const s of done.removed) await deleteSessionTranscript(s.region, s.id, stores);
    const ended = [
      ...done.removed.flatMap((s) => (s.state === "closed" ? [] : s.streams.filter((x) => x.taskId === id).map((stream) => ({ session: s, stream })))),
      ...done.unlinked.filter((u) => u.session.state !== "closed"),
    ];
    if (ended.length) {
      await appendWorkLog(
        ended.map(({ session, stream }) => streamRow({ organisationId, sessionId: session.id, stream, state: "done", note: STREAM_NOTES.taskDeleted, day: write.day, at: write.at, source: write.source })),
        stores,
      );
    }
  } catch (err) {
    console.warn(`[work] the coding sessions of a deleted task in ${organisationId} weren't all unlinked:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  }
  return { ...r, sessions };
}

/**
 * A coding session linked to, unlinked from or removed from a task (K's Work slice, decision S4):
 * one change row on the task (field `sessions`, with the session's id only before and after, never
 * a word of it), and the task's recent list, in one transaction in the task's region. A coding
 * agent's link goes through its Work key (`viaKey`), as its other writes do.
 */
export async function noteWorkTaskSessions(
  organisationId: string,
  taskId: string,
  region: Region,
  change: { sessionId: string; what: "linked" | "unlinked" | "removed" },
  write: WorkWrite,
  stores: WorkStores = {},
): Promise<{ ok: true; task: WorkTask; row: WorkLogRow } | { ok: false; why: "not_found" }> {
  if (!WORK_TASK_ID.test(taskId) || !organisationId) return { ok: false, why: "not_found" };
  if (!WORK_SESSION_ID.test(change.sessionId)) invalid("sessions:id");
  checkSource(write.source, write.viaKey);
  const store = regionStore(region, stores);
  return store.runTransaction(async (txn) => {
    const snap = await txn.get(taskRef(store, taskId));
    const task = snap.exists ? parseStored(organisationId, taskId, snap.data()) : null;
    if (!task) return { ok: false as const, why: "not_found" as const };
    const id = { session: change.sessionId };
    const [before, after] = change.what === "linked" ? [null, id] : change.what === "unlinked" ? [id, null] : [id, { ...id, removed: true }];
    const row = changeRow(task, write, "sessions", before, after);
    const next: WorkTask = { ...task, updatedAt: write.at, recent: withRecent(task.recent, [row]) };
    txn.update(taskRef(store, taskId), { recent: next.recent, updatedAt: write.at });
    stageRow(txn, store, row);
    return { ok: true as const, task: next, row };
  });
}

/** A log entry or a decision, as a caller writes it: the id is minted unless given. */
export type NewWorkLogRow = Omit<WorkLogRowOf<"entry">, "id"> | Omit<WorkLogRowOf<"decision">, "id">;

/**
 * Append log entries and decisions, create only, each in its region. A decision's task must be in
 * that region and the organisation's; changes and checks are written only with their task
 * (changeWorkTask). An id given that exists already is refused (TenantIsolationError). A coding
 * agent appends only entries, through its Work key (`viaKey`): decisions are people's.
 */
export async function appendWorkLog(rows: ReadonlyArray<NewWorkLogRow & { id?: string }>, stores: WorkStores = {}, opts: { viaKey?: string } = {}): Promise<WorkLogRow[]> {
  const parsed = rows.map((r) => {
    if ((r as { kind: string }).kind !== "entry" && (r as { kind: string }).kind !== "decision") invalid("log:only entries and decisions are appended; changes go with their task");
    if (r.id !== undefined && !WORK_LOG_ID.test(r.id)) invalid("log:id");
    checkSource(r.source, r.kind === "entry" ? opts.viaKey : undefined);
    return parsedRow({ ...r, id: r.id ?? newWorkLogId() });
  });
  const byRegion = new Map<Region, WorkLogRow[]>();
  for (const r of parsed) byRegion.set(r.region, [...(byRegion.get(r.region) ?? []), r]);
  for (const [region, list] of byRegion) {
    const store = regionStore(region, stores);
    try {
      await store.runTransaction(async (txn) => {
        const tasks = [...new Set(list.filter((r) => r.kind === "decision").map((r) => r.taskId!))];
        for (const taskId of tasks) {
          const snap = await txn.get(taskRef(store, taskId));
          const orgs = new Set(list.filter((r) => "taskId" in r && r.taskId === taskId).map((r) => r.organisationId));
          if (!snap.exists || orgs.size !== 1 || snap.data()?.[ORG_FIELD] !== [...orgs][0]) invalid("log:a decision's task is in its region and organisation");
        }
        for (const r of list) stageRow(txn, store, r);
      });
    } catch (err) {
      if (isAlreadyExists(err)) throw new TenantIsolationError(`${WORK_LOG} row already exists; refusing to overwrite`);
      throw err;
    }
  }
  return parsed;
}

/**
 * Append entries under ids the caller worked out from what each entry is (Carry over on Today: the
 * organisation and the entry it carries), writing each only if no row has its id yet. One
 * transaction per region reads every id first, then creates the ones not kept, so a second run,
 * or two at once, writes each entry once. A kept id that is another organisation's is refused
 * (TenantIsolationError). Answers the rows it wrote.
 */
export async function appendWorkLogOnce(rows: ReadonlyArray<Omit<WorkLogRowOf<"entry">, "id"> & { id: string }>, stores: WorkStores = {}): Promise<WorkLogRow[]> {
  const parsed = rows.map((r) => {
    if ((r as { kind: string }).kind !== "entry") invalid("log:only entries are appended once");
    if (!WORK_LOG_ID.test(r.id)) invalid("log:id");
    checkSource(r.source);
    return parsedRow({ ...r });
  });
  if (new Set(parsed.map((r) => r.id)).size !== parsed.length) invalid("log:each id once");
  const byRegion = new Map<Region, WorkLogRow[]>();
  for (const r of parsed) byRegion.set(r.region, [...(byRegion.get(r.region) ?? []), r]);
  const written: WorkLogRow[] = [];
  for (const [region, list] of byRegion) {
    const store = regionStore(region, stores);
    const wrote = await retryOnceOnExists(() =>
      store.runTransaction(async (txn) => {
        const kept = await Promise.all(list.map((r) => txn.get(store.collection(WORK_LOG).doc(r.id))));
        const fresh: WorkLogRow[] = [];
        list.forEach((r, i) => {
          const snap = kept[i]!;
          if (!snap.exists) return void fresh.push(r);
          if (snap.data()?.[ORG_FIELD] !== r.organisationId) throw new TenantIsolationError(`${WORK_LOG}/${r.id} belongs to another organisation`);
        });
        for (const r of fresh) stageRow(txn, store, r);
        return fresh;
      }),
    );
    written.push(...wrote);
  }
  return written;
}

/** The tool the weekly retro's entries are written with. */
export const RETRO_LOG_TOOL = "loops_retro";

/**
 * The weekly retro's entry id for an organisation and ISO week (learning loops step 6): `wl_` and
 * 24 hex of a hash of the two, as Carry over builds its ids, so a week has one entry whoever writes
 * it and however often, and last week's is read by its id, never through a stored row id.
 */
export function retroRowId(organisationId: string, week: string): string {
  return `wl_${createHash("sha256").update(`${RETRO_LOG_TOOL}\n${organisationId}\n${week}`).digest("hex").slice(0, 24)}`;
}

/**
 * Append the weekly retro's entry (LOOPS_RETRO_ENABLED), the only writer of a `retro` row: once per
 * organisation and week, by its id (retroRowId), created only if no row has that id yet, in the home
 * brand's region. The system writes it, about no brand and no task. A kept id that is another
 * organisation's is refused (TenantIsolationError). Answers whether it wrote the row, or found it
 * written already (a run cut off after writing it, or two at once).
 */
export async function appendRetroRow(row: WorkLogRowOf<"retro">, stores: WorkStores = {}): Promise<{ written: boolean; row: WorkLogRow }> {
  if (row.kind !== "retro" || !row.retro) invalid("log:a retro row holds its entry");
  if (row.brandId !== null) invalid("log:a retro row is about no brand");
  if (row.source.who.kind !== "system" || row.source.who.id !== null || row.source.tool !== RETRO_LOG_TOOL) invalid("log:the system writes the retro's entry");
  if (row.id !== retroRowId(row.organisationId, row.retro.week)) invalid("log:a retro row's id is its organisation's and week's");
  const parsed = parsedRow({ ...row });
  const store = regionStore(parsed.region, stores);
  return retryOnceOnExists(() =>
    store.runTransaction(async (txn) => {
      const ref = store.collection(WORK_LOG).doc(parsed.id);
      const kept = await txn.get(ref);
      if (kept.exists) {
        if (kept.data()?.[ORG_FIELD] !== parsed.organisationId) throw new TenantIsolationError(`${WORK_LOG}/${parsed.id} belongs to another organisation`);
        return { written: false, row: parsed };
      }
      stageRow(txn, store, parsed);
      return { written: true, row: parsed };
    }),
  );
}

/** How a person's save of a note or decision Vizzy drafted moves the draft, written with the row. */
export interface DraftAccept {
  id: AgentActionId;
  by: EventActor;
  /** Refuse with "changed" unless the draft is still at this rev. */
  expectRev: number;
  /** The draft's result, from the row as it is stored: `{ logId, ... }`, never under `fields`. */
  result: (row: WorkLogRow) => Record<string, unknown>;
}

export type DraftedRowResult = { ok: true; row: WorkLogRow; action: AgentAction } | { ok: false; error: TransitionError };

/**
 * Save a log entry or a decision a person made from a draft of Vizzy's (draft_work_log,
 * draft_work_decision): the row, under the id the draft named as its target, and the draft's move
 * to acted with its result.
 *
 * - Where the row is kept in the region of the brand whose chat made the draft, both go in ONE
 *   transaction, reads first: the draft, the row's id, and a decision's task.
 * - Elsewhere (a decision on a task kept in another region) Firestore runs no transaction across
 *   databases (ADR-0002), so the draft is checked, the row is written, then the draft moves. Only
 *   this draft names the row's id, so a retry finds the row it wrote and only moves the draft.
 *
 * A draft decided already answers wrong_state, one that moved since it was read answers changed,
 * and nothing is written twice. Once the draft's move is saved, it counts once against the draft's
 * stamp (learning loops step 5): kept, or edited when the person changed a field of the note or
 * chose another option than the one a decision recommended.
 */
export async function saveDraftedWorkLog(ctx: TenantContext, input: NewWorkLogRow & { id: string }, accept: DraftAccept, stores: WorkStores = {}): Promise<DraftedRowResult> {
  if ((input as { kind: string }).kind !== "entry" && (input as { kind: string }).kind !== "decision") invalid("log:a draft saves an entry or a decision");
  if (!WORK_LOG_ID.test(input.id)) invalid("log:id");
  checkSource(input.source);
  const row = parsedRow({ ...input });
  const actionStore = regionStore(ctx.region, stores);
  const rowStore = regionStore(row.region, stores);
  const ref = rowStore.collection(WORK_LOG).doc(row.id);

  const planFor = async (txn: TransactionLike, kept: WorkLogRow) => {
    const action = await readAgentActionTx(txn, actionStore, ctx, accept.id);
    if (!action || action.target.type !== "work_log" || action.target.id !== kept.id) return { ok: false as const, error: "not_found" as const };
    return planAgentTransition(action, { to: "acted", by: accept.by, at: kept.at, expectRev: accept.expectRev, result: accept.result(kept), clearDetails: false });
  };
  const checkTask = async (txn: TransactionLike): Promise<void> => {
    if (row.kind !== "decision") return;
    const snap = await txn.get(taskRef(rowStore, row.taskId));
    if (!snap.exists || snap.data()?.[ORG_FIELD] !== row.organisationId) invalid("log:a decision's task is in its region and organisation");
  };
  const storedRow = (snap: { exists: boolean; data(): Record<string, unknown> | undefined }): WorkLogRow => {
    const data = snap.data() ?? {};
    if (data[ORG_FIELD] !== row.organisationId) throw new TenantIsolationError(`${WORK_LOG}/${row.id} belongs to another organisation`);
    return parsedRow({ ...data, id: row.id });
  };

  // The draft's move the saved attempt planned: a transaction that runs again plans it again.
  let moved: AgentTransitionOk | null = null;
  if (row.region === ctx.region) {
    const out = await retryOnceOnExists(() =>
      rowStore.runTransaction(async (txn): Promise<DraftedRowResult> => {
        moved = null;
        const plan = await planFor(txn, row);
        const existing = await txn.get(ref);
        await checkTask(txn);
        if (!plan.ok) return { ok: false, error: plan.error };
        if (existing.exists) return { ok: false, error: "wrong_state" };
        stageRow(txn, rowStore, row);
        stageAgentTransition(txn, actionStore, ctx, plan);
        moved = plan;
        return { ok: true, row, action: plan.next };
      }),
    );
    await countSavedMove(ctx, out.ok ? moved : null, stores);
    return out;
  }

  // Another region: the draft must still be open, at its rev, before the row is written.
  const first = await actionStore.runTransaction(async (txn) => planFor(txn, row));
  if (!first.ok) return { ok: false, error: first.error };
  const kept = await rowStore.runTransaction(async (txn): Promise<WorkLogRow> => {
    const existing = await txn.get(ref);
    await checkTask(txn);
    if (existing.exists) return storedRow(existing);
    stageRow(txn, rowStore, row);
    return row;
  });
  const out = await retryOnceOnExists(() =>
    actionStore.runTransaction(async (txn): Promise<DraftedRowResult> => {
      moved = null;
      const plan = await planFor(txn, kept);
      if (!plan.ok) return { ok: false, error: plan.error };
      stageAgentTransition(txn, actionStore, ctx, plan);
      moved = plan;
      return { ok: true, row: kept, action: plan.next };
    }),
  );
  await countSavedMove(ctx, out.ok ? moved : null, stores);
  return out;
}

// --- Reads -------------------------------------------------------------------------------------

/**
 * Rows read across regions: the regions that didn't answer, how many stored rows didn't parse, and
 * the regions that gave as many rows as the read takes (`full`), so more may be kept there.
 */
export interface WorkRead<T> {
  rows: T[];
  unanswered: Region[];
  unreadable: number;
  full: Region[];
}

/** What one region's read gave: its rows, how many didn't parse, and whether it reached the read's limit. */
interface RegionRead<T> {
  rows: T[];
  unreadable: number;
  full?: boolean;
}

/** Every page of an equality read in one region, in document id order. */
async function allPages(build: () => QueryLike, limit: number = WORK_LIMITS.tasks): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const out: Array<{ id: string; data: Record<string, unknown> }> = [];
  let after: string | null = null;
  for (;;) {
    let q = build().orderBy("__name__", "asc");
    if (after) q = q.startAfter(after);
    const snap = await q.limit(Math.min(PAGE, limit - out.length)).get();
    for (const d of snap.docs) out.push({ id: d.id, data: d.data() });
    if (snap.docs.length < PAGE || out.length >= limit) break;
    after = snap.docs[snap.docs.length - 1]!.id;
  }
  return out;
}

/** Every row of an equality read in one region, however many there are, with only these fields of each. */
function everyRow(query: QueryLike, ...fields: string[]): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  return allPages(() => (fields.length && query.select ? query.select(...fields) : query), Number.MAX_SAFE_INTEGER);
}

/** Read every provisioned region, or only `regions`, naming the ones that didn't answer and the ones that gave all a read takes. */
async function acrossRegions<T>(read: (region: Region) => Promise<RegionRead<T>>, regions: readonly Region[] = provisionedRegions()): Promise<WorkRead<T>> {
  const settled = await Promise.allSettled(regions.map((r) => read(r)));
  const out: WorkRead<T> = { rows: [], unanswered: [], unreadable: 0, full: [] };
  settled.forEach((s, i) => {
    if (s.status === "fulfilled") {
      out.rows.push(...s.value.rows);
      out.unreadable += s.value.unreadable;
      if (s.value.full) out.full.push(regions[i]!);
    } else {
      console.warn(`[work] reading ${regions[i]} failed:`, s.reason instanceof Error ? s.reason.message.slice(0, 200) : "unknown");
      out.unanswered.push(regions[i]!);
    }
  });
  return out;
}

/** Read one row by its id: every region at once, or first `near`, the region it is most likely in, and the others only when it isn't there. */
async function wherever<T>(read: (region: Region) => Promise<RegionRead<T>>, near?: Region): Promise<WorkRead<T>> {
  const regions = provisionedRegions();
  if (!near || !regions.includes(near)) return acrossRegions(read, regions);
  const here = await acrossRegions(read, [near]);
  if (here.rows.length) return here;
  const others = await acrossRegions(
    read,
    regions.filter((r) => r !== near),
  );
  return { ...others, unanswered: [...here.unanswered, ...others.unanswered] };
}

function tasksOf(organisationId: string, docs: ReadonlyArray<{ id: string; data: Record<string, unknown> }>): { rows: WorkTask[]; unreadable: number } {
  const rows: WorkTask[] = [];
  let unreadable = 0;
  for (const d of docs) {
    try {
      const t = parseStored(organisationId, d.id, d.data);
      if (t) rows.push(t);
    } catch {
      // A row this build can't read (a newer build's, after a rollback) is counted, never decided on.
      unreadable += 1;
    }
  }
  return { rows, unreadable };
}

function logRowsOf(organisationId: string, docs: ReadonlyArray<{ id: string; data: Record<string, unknown> }>): { rows: WorkLogRow[]; unreadable: number } {
  const rows: WorkLogRow[] = [];
  let unreadable = 0;
  for (const d of docs) {
    if (d.data[ORG_FIELD] !== organisationId) continue;
    const parsed = WorkLogRowSchema.safeParse({ ...d.data, id: d.id });
    if (parsed.success) rows.push(parsed.data);
    else unreadable += 1;
  }
  return { rows, unreadable };
}

/** A task by id in one region; null when missing or another organisation's. */
export async function getWorkTask(organisationId: string, id: string, region: Region, stores: WorkStores = {}): Promise<WorkTask | null> {
  if (!WORK_TASK_ID.test(id) || !organisationId) return null;
  const snap = await taskRef(regionStore(region, stores), id).get();
  return snap.exists ? parseStored(organisationId, id, snap.data()) : null;
}

/**
 * A task by id wherever it is kept, with the regions that couldn't be read. One this build can't read
 * counts as its region not answering, so nobody takes it for gone, and `unreadable` says that is why.
 * With `near`, that region is read first, and the others only when the task isn't there.
 */
export async function findWorkTask(organisationId: string, id: string, stores: WorkStores = {}, near?: Region): Promise<{ task: WorkTask | null; unanswered: Region[]; unreadable: boolean }> {
  if (!WORK_TASK_ID.test(id) || !organisationId) return { task: null, unanswered: [], unreadable: false };
  let unreadable = false;
  const found = await wherever(async (region) => {
    try {
      const t = await getWorkTask(organisationId, id, region, stores);
      return { rows: t ? [t] : [], unreadable: 0 };
    } catch (err) {
      if (err instanceof TenantValidationError) unreadable = true;
      throw err;
    }
  }, near);
  return { task: found.rows[0] ?? null, unanswered: found.unanswered, unreadable };
}

/** A log row by id wherever it is kept (the evidence Vizzy names on a suggestion), `near` first as findWorkTask reads it; null when missing, another organisation's or unreadable. */
export async function findWorkLogRow(organisationId: string, id: string, stores: WorkStores = {}, near?: Region): Promise<{ row: WorkLogRow | null; unanswered: Region[] }> {
  if (!WORK_LOG_ID.test(id) || !organisationId) return { row: null, unanswered: [] };
  const found = await wherever(async (region) => {
    const snap = await regionStore(region, stores).collection(WORK_LOG).doc(id).get();
    return snap.exists ? logRowsOf(organisationId, [{ id, data: snap.data() ?? {} }]) : { rows: [], unreadable: 0 };
  }, near);
  return { row: found.rows[0] ?? null, unanswered: found.unanswered };
}

/**
 * A log row by id in one region, whole: the weekly retro's entry with its body, which the Log's
 * lean reads leave out. Null when missing, another organisation's or unreadable.
 */
export async function getWorkLogRow(organisationId: string, id: string, region: Region, stores: WorkStores = {}): Promise<WorkLogRow | null> {
  if (!WORK_LOG_ID.test(id) || !organisationId) return null;
  const snap = await regionStore(region, stores).collection(WORK_LOG).doc(id).get();
  return snap.exists ? (logRowsOf(organisationId, [{ id, data: snap.data() ?? {} }]).rows[0] ?? null) : null;
}

/** A task by its ref (equality on organisationId and ref, in every region), with the regions that couldn't be read. */
export async function findWorkTaskByRef(organisationId: string, ref: number, stores: WorkStores = {}): Promise<{ task: WorkTask | null; unanswered: Region[] }> {
  if (!organisationId || !Number.isInteger(ref) || ref < 1) return { task: null, unanswered: [] };
  const found = await acrossRegions(async (region) => {
    const snap = await regionStore(region, stores).collection(WORK_TASKS).where(ORG_FIELD, "==", organisationId).where("ref", "==", ref).limit(5).get();
    return tasksOf(
      organisationId,
      snap.docs.map((d) => ({ id: d.id, data: d.data() })),
    );
  });
  // Two with one ref can only follow a failed write: the first made is the one.
  const task = found.rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null;
  return { task, unanswered: found.unanswered };
}

/**
 * The organisation's tasks, open or not, in every region, with the regions that didn't answer and
 * those that gave `limit` tasks (`full`: a brand moved in can take an organisation past 5,000).
 * - With no brand: (organisationId, open, closedAt desc), the list across brands, up to `limit`
 *   in each region, newest closed first.
 * - With a brand id, or null for whole business tasks: equality alone (organisationId, brandId,
 *   open), every page up to `limit`; the caller sorts.
 */
export async function listWorkTasks(
  organisationId: string,
  opts: { open: boolean; brandId?: string | null; limit?: number },
  stores: WorkStores = {},
): Promise<WorkRead<WorkTask>> {
  if (!organisationId) return { rows: [], unanswered: [], unreadable: 0, full: [] };
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? WORK_LIMITS.tasks)), WORK_LIMITS.tasks);
  return acrossRegions(async (region) => {
    const col = () => regionStore(region, stores).collection(WORK_TASKS).where(ORG_FIELD, "==", organisationId);
    if (opts.brandId === undefined) {
      const snap = await col().where("open", "==", opts.open).orderBy("closedAt", "desc").limit(limit).get();
      return {
        ...tasksOf(
          organisationId,
          snap.docs.map((d) => ({ id: d.id, data: d.data() })),
        ),
        full: snap.docs.length >= limit,
      };
    }
    const docs = await allPages(() => col().where("brandId", "==", opts.brandId).where("open", "==", opts.open), limit);
    return { ...tasksOf(organisationId, docs), full: docs.length >= limit };
  });
}

/** The organisation's tasks with a check (equality on hasCheck, and on brandId when given), up to 5,000 in each region; the caller decides which are due. */
export async function listWorkChecks(organisationId: string, opts: { brandId?: string | null } = {}, stores: WorkStores = {}): Promise<WorkRead<WorkTask>> {
  if (!organisationId) return { rows: [], unanswered: [], unreadable: 0, full: [] };
  return acrossRegions(async (region) => {
    const docs = await allPages(() => {
      let q: QueryLike = regionStore(region, stores).collection(WORK_TASKS).where(ORG_FIELD, "==", organisationId).where("hasCheck", "==", true);
      if (opts.brandId !== undefined) q = q.where("brandId", "==", opts.brandId);
      return q;
    });
    return { ...tasksOf(organisationId, docs), full: docs.length >= WORK_LIMITS.tasks };
  });
}

/** How many tasks the organisation has, in every region (the 5,000 cap), with the regions that didn't answer. */
export async function countWorkTasks(organisationId: string, stores: WorkStores = {}): Promise<{ count: number; unanswered: Region[] }> {
  const r = await acrossRegions(async (region) => {
    const snap = await regionStore(region, stores).collection(WORK_TASKS).where(ORG_FIELD, "==", organisationId).count().get();
    return { rows: [snap.data().count], unreadable: 0 };
  });
  return { count: r.rows.reduce((a, b) => a + b, 0), unanswered: r.unanswered };
}

/** Whether the organisation has tasks for its whole business, open or done, in any region. Null: not seen, and a region didn't answer. */
export async function hasWholeBusinessTasks(organisationId: string, stores: WorkStores = {}): Promise<boolean | null> {
  const found = await acrossRegions(async (region) => {
    const snap = await regionStore(region, stores).collection(WORK_TASKS).where(ORG_FIELD, "==", organisationId).where("brandId", "==", null).limit(1).get();
    return { rows: snap.docs.map((d) => d.id), unreadable: 0 };
  });
  if (found.rows.length > 0) return true;
  return found.unanswered.length > 0 ? null : false;
}

/**
 * The fields listWorkLog reads from a row: every field a log row has but the weekly retro's entry
 * body (`retro`, learning loops step 6), which a year of the Log's reads would otherwise load once
 * a week each. A retro row comes back as its base fields and kind, and parses as one with no body;
 * only a read by id loads it. src/lib/tenant/work.test.ts fails when a row field other than `retro`
 * is missing here, so a new field is never left out of the Log.
 */
export const WORK_LOG_LEAN_FIELDS = [
  ORG_FIELD,
  "brandId",
  "region",
  "day",
  "at",
  "source",
  "kind",
  "taskId",
  "workstream",
  "state",
  "note",
  "links",
  "sessionId",
  "ship",
  "field",
  "before",
  "after",
  "check",
  "decision",
  "moment",
  "detail",
  "shown",
] as const;

/**
 * The organisation's log between two times, newest first, in every region (organisationId, at
 * desc), up to `limit` in each, with the regions that didn't answer and those that gave `limit`
 * rows (`full`: older rows there weren't read). Brand view filters by brand in memory. Lean: the
 * rows come back with WORK_LOG_LEAN_FIELDS only, so a retro row has no body.
 */
export async function listWorkLog(organisationId: string, opts: { from: string; to: string; limit?: number }, stores: WorkStores = {}): Promise<WorkRead<WorkLogRow>> {
  if (!organisationId) return { rows: [], unanswered: [], unreadable: 0, full: [] };
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 2000)), 5000);
  const r = await acrossRegions(async (region) => {
    let q: QueryLike = regionStore(region, stores)
      .collection(WORK_LOG)
      .where(ORG_FIELD, "==", organisationId)
      .where("at", ">=", opts.from)
      .where("at", "<", opts.to)
      .orderBy("at", "desc")
      .limit(limit);
    if (q.select) q = q.select(...WORK_LOG_LEAN_FIELDS);
    const snap = await q.get();
    return {
      ...logRowsOf(
        organisationId,
        snap.docs.map((d) => ({ id: d.id, data: d.data() })),
      ),
      full: snap.docs.length >= limit,
    };
  });
  r.rows.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  return r;
}

/** What pageWorkLogSteps loads of a row: which task moved, how and when, never a note, a link or a person. */
export const WORK_LOG_STEP_FIELDS = [ORG_FIELD, "taskId", "at", "kind", "ship", "moment", "detail"] as const;

/**
 * One page of a day's Log rows of one kind in a region, across organisations, in document id order
 * (How you ship's daily run, WORK_SHIP_PATH_ENABLED): equality alone, so it needs no composite
 * index. Lean: a row comes back as its task, its time and its step (ShipRowSchema). An entry that
 * says no step or names no task is left out; a row that should have parsed is counted. `read` is how
 * many rows the page took, and `last` carries on after it.
 */
export async function pageWorkLogSteps(
  region: Region,
  opts: { day: string; kind: "entry" | "delivery"; after?: string | null; limit?: number },
  stores: WorkStores = {},
): Promise<{ rows: ShipRow[]; unreadable: number; read: number; last: string | null; full: boolean }> {
  const n = Math.min(Math.max(1, Math.floor(opts.limit ?? PAGE)), PAGE);
  let q: QueryLike = regionStore(region, stores).collection(WORK_LOG).where("day", "==", opts.day).where("kind", "==", opts.kind).orderBy("__name__", "asc");
  if (opts.after) q = q.startAfter(opts.after);
  q = q.limit(n);
  if (q.select) q = q.select(...WORK_LOG_STEP_FIELDS);
  const snap = await q.get();
  const rows: ShipRow[] = [];
  let unreadable = 0;
  for (const d of snap.docs) {
    const data = d.data();
    if (opts.kind === "entry" && (data.ship === undefined || data.taskId === null || data.taskId === undefined)) continue;
    const parsed = ShipRowSchema.safeParse({ ...data, id: d.id });
    if (parsed.success) rows.push(parsed.data);
    else unreadable += 1;
  }
  return { rows, unreadable, read: snap.docs.length, last: snap.docs.length ? snap.docs[snap.docs.length - 1]!.id : null, full: snap.docs.length >= n };
}

/** One task's log rows in its region, of one kind when given (equality alone), oldest first. */
export async function listTaskLog(organisationId: string, region: Region, taskId: string, opts: { kind?: WorkLogRow["kind"] } = {}, stores: WorkStores = {}): Promise<{ rows: WorkLogRow[]; unreadable: number }> {
  if (!organisationId || !WORK_TASK_ID.test(taskId)) return { rows: [], unreadable: 0 };
  const docs = await allPages(() => {
    let q: QueryLike = regionStore(region, stores).collection(WORK_LOG).where(ORG_FIELD, "==", organisationId).where("taskId", "==", taskId);
    if (opts.kind) q = q.where("kind", "==", opts.kind);
    return q;
  }, 20_000);
  const out = logRowsOf(organisationId, docs);
  out.rows.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  return out;
}

/** A task's decisions (the 50 cap), oldest first. */
export async function listTaskDecisions(organisationId: string, region: Region, taskId: string, stores: WorkStores = {}): Promise<WorkLogRowOf<"decision">[]> {
  const { rows } = await listTaskLog(organisationId, region, taskId, { kind: "decision" }, stores);
  return rows.filter((r): r is WorkLogRowOf<"decision"> => r.kind === "decision");
}

/**
 * How many rows of one kind the organisation wrote on one day, in every region, by one kind of
 * writer when given (`who`: people's 500 entries a day, coding agents' 200). Equality alone.
 */
export async function countWorkLog(
  organisationId: string,
  opts: { day: string; kind: WorkLogRow["kind"]; who?: WorkWho["kind"] },
  stores: WorkStores = {},
): Promise<{ count: number; unanswered: Region[] }> {
  const r = await acrossRegions(async (region) => {
    let q: QueryLike = regionStore(region, stores).collection(WORK_LOG).where(ORG_FIELD, "==", organisationId).where("day", "==", opts.day).where("kind", "==", opts.kind);
    if (opts.who) q = q.where("source.who.kind", "==", opts.who);
    const snap = await q.count().get();
    return { rows: [snap.data().count], unreadable: 0 };
  });
  return { count: r.rows.reduce((a, b) => a + b, 0), unanswered: r.unanswered };
}

// --- The delivery line (ADR-0038) --------------------------------------------------------------

/** A delivery row as the lane plans it: the store adds its id, who wrote it, when, the task and the day. */
export interface NewDeliveryRow {
  moment: DeliveryMoment;
  before: string | null;
  after: string;
  detail: DeliveryDetail;
}

/** What the lane writes for one task, planned on the freshest task. */
export interface DeliveryPlan {
  delivery: WorkDelivery | null;
  /** When the lane reads the task next; null stops it. */
  nextAt: string | null;
  rows?: NewDeliveryRow[];
  /**
   * A measure's check that isn't due yet, moved to look from On for users: written with its change
   * row and only beside an on_for_users row, the one delivery write that moves updatedAt.
   */
  check?: WorkCheck;
}

export type DeliveryRecorded = { ok: true; task: WorkTask; rows: WorkLogRow[] } | { ok: false; why: "not_found" } | { ok: false; why: "unchanged"; task: WorkTask };

const isDeliveryTool = (tool: string): boolean => (DELIVERY_TOOLS as readonly string[]).includes(tool);

/** The line kept only for the links still on the task: a pull request or switch taken off is dropped from it. */
function deliveryForLinks(delivery: WorkDelivery, links: readonly TypedLink[]): WorkDelivery {
  const prs = prKeysOf(links);
  const switches = new Set(links.flatMap((l) => (l.kind === "switch" && l.name ? [l.name] : [])));
  return { ...delivery, prs: delivery.prs.filter((p) => prs.has(p.key)), switches: delivery.switches.filter((s) => switches.has(s.name)) };
}

/**
 * Write a task's delivery line, in one transaction in its region: `delivery`, `deliveryNextAt` and
 * the delivery rows `plan` returns, by the system (tool delivery_lane or check_now). The task's
 * updatedAt and recent stay as they are, so a person's open edit is never refused for it, unless
 * the plan moves a measure's check that isn't due yet: that writes the check with an ordinary change
 * row on `check`, and only beside an on_for_users row. Entries for links no longer on the task are
 * dropped. A plan that changes nothing writes nothing; another organisation's task reads as not found.
 */
export async function recordWorkDelivery(
  organisationId: string,
  id: string,
  region: Region,
  plan: (current: WorkTask) => DeliveryPlan | null,
  write: WorkWrite,
  stores: WorkStores = {},
): Promise<DeliveryRecorded> {
  if (!WORK_TASK_ID.test(id) || !organisationId) return { ok: false, why: "not_found" };
  if (write.source.who.kind !== "system" || !isDeliveryTool(write.source.tool)) invalid("source:the delivery line is written by the system, as delivery_lane or check_now");
  const store = regionStore(region, stores);
  return store.runTransaction(async (txn): Promise<DeliveryRecorded> => {
    const snap = await txn.get(taskRef(store, id));
    const current = snap.exists ? parseStored(organisationId, id, snap.data()) : null;
    if (!current) return { ok: false, why: "not_found" };
    const planned = plan(current);
    if (!planned) return { ok: false, why: "unchanged", task: current };
    let delivery: WorkDelivery | null = null;
    if (planned.delivery) {
      const read = DeliverySchema.safeParse(deliveryForLinks(planned.delivery, current.typedLinks));
      if (!read.success) invalid(`delivery:${firstIssue(read.error)}`);
      delivery = read.data;
    }
    if (planned.nextAt !== null && !isCanonicalInstant(planned.nextAt)) invalid("deliveryNextAt");
    const rows: WorkLogRow[] = (planned.rows ?? []).map((r) =>
      parsedRow({
        id: newWorkLogId(),
        organisationId,
        brandId: current.brandId,
        region: current.region,
        day: write.day,
        at: write.at,
        source: write.source,
        kind: "delivery",
        taskId: id,
        moment: r.moment,
        before: r.before,
        after: r.after,
        detail: r.detail,
      }),
    );
    let next: WorkTask = { ...current, delivery, deliveryNextAt: planned.nextAt };
    const update: Record<string, unknown> = { delivery, deliveryNextAt: planned.nextAt };
    if (planned.check && stable(planned.check) !== stable(current.check)) {
      const was = current.check;
      if (was?.setBy !== SET_BY_MEASURE || planned.check.setBy !== SET_BY_MEASURE || planned.check.which !== was.which) invalid("check:the delivery line moves only a measure's own check");
      if (was.at === null || was.at <= write.at) invalid("check:a check that is due stays where it is");
      if (!rows.some((r) => r.kind === "delivery" && r.moment === "on_for_users")) invalid("check:a check moves only with On for users");
      const read = WorkTaskSchema.safeParse({ ...next, check: planned.check, open: workTaskOpen({ ...next, check: planned.check }), hasCheck: true, updatedAt: write.at });
      if (!read.success) invalid(firstIssue(read.error));
      const change = changeRow(current, write, "check", was, read.data.check);
      rows.push(change);
      next = { ...read.data, delivery, deliveryNextAt: planned.nextAt, recent: withRecent(current.recent, [change]) };
      Object.assign(update, { check: read.data.check, open: next.open, hasCheck: next.hasCheck, recent: next.recent, updatedAt: write.at });
    }
    if (rows.length === 0 && stable(delivery) === stable(current.delivery ?? null) && planned.nextAt === (current.deliveryNextAt ?? null)) {
      return { ok: false, why: "unchanged", task: current };
    }
    txn.update(taskRef(store, id), update);
    for (const r of rows) stageRow(txn, store, r);
    return { ok: true, task: next, rows };
  });
}

/** Where a page of the due list stopped: the last task's deliveryNextAt and id. */
export interface DueCursor {
  at: string;
  id: string;
}

/**
 * The tasks whose delivery line is due in one region, across organisations (the delivery lane's
 * system read): deliveryNextAt <= now, oldest first, up to `limit`. A stored task that doesn't
 * parse is returned by id as unreadable, never thrown, so the lane can defer it and it never holds
 * the front of the queue. `next` carries on after this page.
 */
export async function listDueWorkDeliveries(
  region: Region,
  now: Date,
  opts: { limit?: number; after?: DueCursor | null } = {},
  stores: WorkStores = {},
): Promise<{ tasks: WorkTask[]; unreadable: string[]; next: DueCursor | null; full: boolean }> {
  const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 100)), PAGE);
  let q: QueryLike = regionStore(region, stores).collection(WORK_TASKS).where("deliveryNextAt", "<=", now.toISOString()).orderBy("deliveryNextAt", "asc").orderBy("__name__", "asc");
  if (opts.after) q = q.startAfter(opts.after.at, opts.after.id);
  const snap = await q.limit(limit).get();
  const tasks: WorkTask[] = [];
  const unreadable: string[] = [];
  for (const d of snap.docs) {
    try {
      const t = parseStored(null, d.id, d.data());
      if (t) tasks.push(t);
    } catch {
      unreadable.push(d.id);
    }
  }
  const last = snap.docs[snap.docs.length - 1];
  const lastAt = last?.data().deliveryNextAt;
  return { tasks, unreadable, next: last && typeof lastAt === "string" ? { at: lastAt, id: last.id } : null, full: snap.docs.length >= limit };
}

/**
 * Move tasks' deliveryNextAt, and nothing else, without reading them: the lane's turn for tasks it
 * left for a later run, and for due tasks that don't parse. A task that is gone is passed over.
 * Returns how many it moved.
 */
export async function deferWorkDeliveries(region: Region, ids: readonly string[], nextAt: string | null, stores: WorkStores = {}): Promise<number> {
  if (nextAt !== null && !isCanonicalInstant(nextAt)) invalid("deliveryNextAt");
  const store = regionStore(region, stores);
  const wanted = [...new Set(ids)].filter((id) => WORK_TASK_ID.test(id));
  let moved = 0;
  for (let i = 0; i < wanted.length; i += AT_ONCE) {
    const done = await Promise.all(
      wanted.slice(i, i + AT_ONCE).map(async (id) => {
        try {
          await taskRef(store, id).update({ deliveryNextAt: nextAt });
          return true;
        } catch (err) {
          if (isNotFound(err)) return false;
          throw err;
        }
      }),
    );
    moved += done.filter(Boolean).length;
  }
  return moved;
}

/**
 * One page of every task in a region, across organisations, in document id order (the delivery
 * lane's seed pass, which marks tasks linked to a pull request before the switch was on). Tasks
 * that don't parse are returned by id as unreadable.
 */
export async function pageWorkTasksForDeliverySeed(
  region: Region,
  after: string | null,
  limit: number = PAGE,
  stores: WorkStores = {},
): Promise<{ tasks: WorkTask[]; unreadable: string[]; last: string | null; full: boolean }> {
  const n = Math.min(Math.max(1, Math.floor(limit)), PAGE);
  let q: QueryLike = regionStore(region, stores).collection(WORK_TASKS).orderBy("__name__", "asc");
  if (after) q = q.startAfter(after);
  const snap = await q.limit(n).get();
  const tasks: WorkTask[] = [];
  const unreadable: string[] = [];
  for (const d of snap.docs) {
    try {
      const t = parseStored(null, d.id, d.data());
      if (t) tasks.push(t);
    } catch {
      unreadable.push(d.id);
    }
  }
  return { tasks, unreadable, last: snap.docs.length ? snap.docs[snap.docs.length - 1]!.id : null, full: snap.docs.length >= n };
}

// --- Plan versions -----------------------------------------------------------------------------

/**
 * A plan version's id: `wp_` and 20 base32 characters of SHA-256 of its task, step and number.
 * One number in a step is one document, so two saves at once can't both take it (the second
 * transaction finds it and takes the next), and a task's versions are found by id.
 */
export function workPlanId(taskId: string, step: PlanStep, n: number): string {
  const digest = createHash("sha256").update(`${taskId}:${step}:${n}`).digest();
  let out = "wp_";
  for (let i = 0; i < 20; i++) out += BASE32[digest[i]! & 31];
  return out;
}

const planRef = (store: FirestoreLike, id: string): DocRefLike => store.collection(WORK_PLANS).doc(id);

/** The step's versions kept for a task, read by id inside a transaction, oldest first: numbers run from 1 with no gap. */
async function keptVersions(txn: TransactionLike, store: FirestoreLike, taskId: string, step: PlanStep): Promise<Array<{ ref: DocRefLike; n: number }>> {
  const out: Array<{ ref: DocRefLike; n: number }> = [];
  for (let n = 1; n <= WORK_LIMITS.planVersions; n++) {
    const ref = planRef(store, workPlanId(taskId, step, n));
    if (!(await txn.get(ref)).exists) break;
    out.push({ ref, n });
  }
  return out;
}

function parsePlan(organisationId: string | null, id: string, data: Record<string, unknown> | undefined): WorkPlan | null {
  if (!data) return null;
  if (organisationId !== null && data[ORG_FIELD] !== organisationId) return null;
  const parsed = WorkPlanSchema.safeParse({ ...data, id });
  if (!parsed.success) throw new TenantValidationError(`bad_work:stored_plan:${firstIssue(parsed.error)}`);
  return parsed.data;
}

/** A new plan version as its writer gives it: the store numbers it, links it and hashes it. */
export interface NewWorkPlanVersion {
  step: PlanStep;
  title: string;
  /** Markdown, 1 to 100,000 characters and at most 200 KB. */
  text: string;
  /** For a coding agent, the app its key was made for. */
  app: WorkKeyApp | null;
}

export type WorkPlanSaved =
  | { ok: true; plan: WorkPlan; task: WorkTask; rows: WorkLogRow[] }
  /** closed: Done or Dropped; full: 20 versions in the step; links_full: no room under Connected to. */
  | { ok: false; why: "not_found" | "closed" | "full" | "links_full" };

/** The task's typed links with the step's link replaced by this one, where it was, or added last. */
export function withStepLink(links: readonly TypedLink[], link: PlanLink): TypedLink[] {
  const at = links.findIndex((l) => l.kind === "plan" && l.step !== undefined && l.step === link.step);
  if (at < 0) return [...links, link];
  return [...links.slice(0, at), link, ...links.filter((l, i) => i > at && !(l.kind === "plan" && l.step === link.step))];
}

/**
 * Keep a plan version in Work: the version, the task's link for its step (replaced by this
 * version's, which names it by id), and the typedLinks change row, in ONE transaction in the
 * task's region. Its number is the next free one in the step, read by id in the transaction. A
 * Done or Dropped task takes none, and a step keeps at most 20. Reads first: the task, then the
 * step's versions.
 */
export async function saveWorkPlanVersion(
  organisationId: string,
  taskId: string,
  region: Region,
  input: NewWorkPlanVersion,
  write: WorkWrite,
  stores: WorkStores = {},
): Promise<WorkPlanSaved> {
  if (!WORK_TASK_ID.test(taskId) || !organisationId) return { ok: false, why: "not_found" };
  checkSource(write.source, write.viaKey);
  const store = regionStore(region, stores);
  const hash = createHash("sha256").update(input.text).digest("hex");
  return store.runTransaction(async (txn): Promise<WorkPlanSaved> => {
    const snap = await txn.get(taskRef(store, taskId));
    const current = snap.exists ? parseStored(organisationId, taskId, snap.data()) : null;
    if (!current) return { ok: false, why: "not_found" };
    if (isClosedStatus(current.status)) return { ok: false, why: "closed" };
    const kept = await keptVersions(txn, store, taskId, input.step);
    if (kept.length >= WORK_LIMITS.planVersions) return { ok: false, why: "full" };
    const n = kept.length + 1;
    const id = workPlanId(taskId, input.step, n);
    const plan = WorkPlanSchema.safeParse({
      id,
      organisationId,
      brandId: current.brandId,
      region: current.region,
      taskId,
      step: input.step,
      n,
      title: input.title,
      text: input.text,
      hash,
      lines: input.text.split("\n").length,
      by: write.source.who,
      app: input.app,
      session: write.source.session,
      replaces: n > 1 ? workPlanId(taskId, input.step, n - 1) : null,
      at: write.at,
      removed: null,
    });
    if (!plan.success) invalid(`plan:${firstIssue(plan.error)}`);
    const link: PlanLink = { kind: "plan", planId: id, title: plan.data.title, version: String(n), step: input.step, by: write.source.who, at: write.at };
    const links = withStepLink(current.typedLinks, link);
    if (links.length > WORK_LIMITS.typedLinks) return { ok: false, why: "links_full" };
    const read = WorkTaskSchema.safeParse({ ...current, typedLinks: links, updatedAt: write.at });
    if (!read.success) invalid(firstIssue(read.error));
    const rows = [changeRow(current, write, "typedLinks", current.typedLinks, read.data.typedLinks)];
    const next: WorkTask = { ...read.data, recent: withRecent(current.recent, rows) };
    const { id: _id, ...doc } = plan.data;
    txn.create(planRef(store, id), doc as unknown as Record<string, unknown>);
    txn.update(taskRef(store, taskId), { typedLinks: next.typedLinks, recent: next.recent, updatedAt: write.at });
    for (const r of rows) stageRow(txn, store, r);
    return { ok: true, plan: plan.data, task: next, rows };
  });
}

/** A plan version by id in one region; null when missing or another organisation's. */
export async function getWorkPlan(organisationId: string, id: string, region: Region, stores: WorkStores = {}): Promise<WorkPlan | null> {
  if (!WORK_PLAN_ID.test(id) || !organisationId) return null;
  const snap = await planRef(regionStore(region, stores), id).get();
  return snap.exists ? parsePlan(organisationId, id, snap.data()) : null;
}

/**
 * A task's plan versions, of one step when given: equality on organisationId, taskId and step,
 * sorted in memory (at most 20 a step), by step and then number. Rows that don't parse are counted.
 */
export async function listWorkPlans(organisationId: string, region: Region, taskId: string, opts: { step?: PlanStep } = {}, stores: WorkStores = {}): Promise<{ rows: WorkPlan[]; unreadable: number }> {
  if (!organisationId || !WORK_TASK_ID.test(taskId)) return { rows: [], unreadable: 0 };
  const docs = await allPages(() => {
    let q: QueryLike = regionStore(region, stores).collection(WORK_PLANS).where(ORG_FIELD, "==", organisationId).where("taskId", "==", taskId);
    if (opts.step) q = q.where("step", "==", opts.step);
    return q;
  }, 100);
  const rows: WorkPlan[] = [];
  let unreadable = 0;
  for (const d of docs) {
    try {
      const p = parsePlan(organisationId, d.id, d.data);
      if (p) rows.push(p);
    } catch {
      unreadable += 1;
    }
  }
  rows.sort((a, b) => PLAN_STEPS.indexOf(a.step) - PLAN_STEPS.indexOf(b.step) || a.n - b.n);
  return { rows, unreadable };
}

export type WorkPlanTextRemoved = { ok: true; plan: WorkPlan; task: WorkTask; rows: WorkLogRow[] } | { ok: false; why: "not_found" } | { ok: false; why: "removed"; plan: WorkPlan };

/**
 * Remove a plan version's text (a key, a password or someone's personal details in it): the text
 * is blanked and everything else kept, its id, hash, step, number, who wrote it and its decisions
 * among them, with `removed` naming who and when. Its change row (planText) names the version,
 * never its words. People only. One transaction in the task's region; a version removed already
 * is left as it is.
 */
export async function removeWorkPlanText(organisationId: string, id: string, region: Region, write: WorkWrite, stores: WorkStores = {}): Promise<WorkPlanTextRemoved> {
  if (!WORK_PLAN_ID.test(id) || !organisationId) return { ok: false, why: "not_found" };
  checkSource(write.source);
  if (write.source.who.kind !== "person" || !write.source.who.id) invalid("source:a person removes a plan version's text");
  const by = write.source.who.id;
  const store = regionStore(region, stores);
  return store.runTransaction(async (txn): Promise<WorkPlanTextRemoved> => {
    const snap = await txn.get(planRef(store, id));
    const plan = snap.exists ? parsePlan(organisationId, id, snap.data()) : null;
    if (!plan) return { ok: false, why: "not_found" };
    const taskSnap = await txn.get(taskRef(store, plan.taskId));
    const task = taskSnap.exists ? parseStored(organisationId, plan.taskId, taskSnap.data()) : null;
    if (!task) return { ok: false, why: "not_found" };
    if (plan.removed) return { ok: false, why: "removed", plan };
    const removed = { by, at: write.at };
    const version = { planId: plan.id, step: plan.step, version: String(plan.n) };
    const rows = [changeRow(task, write, "planText", version, { ...version, removed: true })];
    const next: WorkTask = { ...task, updatedAt: write.at, recent: withRecent(task.recent, rows) };
    txn.update(planRef(store, id), { text: "", removed });
    txn.update(taskRef(store, task.id), { recent: next.recent, updatedAt: write.at });
    for (const r of rows) stageRow(txn, store, r);
    return { ok: true, plan: { ...plan, text: "", removed }, task: next, rows };
  });
}

// --- Erase and moves ---------------------------------------------------------------------------

export interface WorkEraseCounts {
  tasks: number;
  rows: number;
  plans: number;
  /** Coding sessions and their notes (K's Work slice). */
  sessions: number;
  sessionNotes: number;
  /** How its repos ship, as learned (./workShipPaths.ts). */
  shipPaths: number;
  /** The organisation's task counter was there and is gone. */
  refs: boolean;
}

/** Throws once the organisation's id isn't the caller's to clear any more. Asked before each page that goes. */
export type StillMine = () => Promise<void>;

/**
 * Delete every document of one organisation in one collection, a page at a time. One by one, not in a
 * transaction: Firestore takes 10 MiB in one at most, and a page of long plans is more.
 */
async function deleteAllWhere(col: () => CollectionLike, organisationId: string, still: StillMine): Promise<number> {
  let n = 0;
  for (;;) {
    await still();
    const page = await col().where(ORG_FIELD, "==", organisationId).limit(PAGE).get();
    if (page.empty) break;
    await Promise.all(page.docs.map((d) => col().doc(d.id).delete()));
    n += page.docs.length;
  }
  return n;
}

/**
 * Erase an organisation's Work: every task, log row, kept plan version, coding session, session
 * note, transcript part and learned ship path under its id in every provisioned region, then its
 * task counter. Run when an empty organisation id is taken up again (Connectors 3's take up: a new
 * brand, the backfill, move-brand --to new and Move out), so the new owners start with no Work,
 * whatever WORK_ENABLED says. Every region is tried; one that fails throws at the end, so a take up
 * never goes ahead on silence. One this copy has no database in keeps nothing (ifRegionIsHere).
 * `still` throws when somebody else has taken the id meanwhile: what is there by now is theirs.
 */
export async function eraseOrganisationWork(organisationId: string, by: string, stores: WorkStores = {}, still: StillMine = async () => {}): Promise<WorkEraseCounts> {
  if (!organisationId || !organisationId.startsWith("org_")) invalid("organisationId");
  const out: WorkEraseCounts = { tasks: 0, rows: 0, plans: 0, sessions: 0, sessionNotes: 0, shipPaths: 0, refs: false };
  const failed: Region[] = [];
  for (const region of provisionedRegions()) {
    try {
      await ifRegionIsHere(undefined, async () => {
        const store = regionStore(region, stores);
        out.tasks += await deleteAllWhere(() => store.collection(WORK_TASKS), organisationId, still);
        out.rows += await deleteAllWhere(() => store.collection(WORK_LOG), organisationId, still);
        out.plans += await deleteAllWhere(() => store.collection(WORK_PLANS), organisationId, still);
        const parts = transcriptStoreOf(stores);
        const sessions = await eraseWorkSessionsIn(store, organisationId, (sessionId) => parts.deleteSession(region, sessionId), still);
        out.sessions += sessions.sessions;
        out.sessionNotes += sessions.notes;
        out.shipPaths += await deleteAllWhere(() => store.collection(WORK_SHIP_PATHS), organisationId, still);
      });
    } catch (err) {
      console.warn(`[work] erasing ${organisationId} in ${region} failed:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
      failed.push(region);
    }
  }
  if (failed.length) throw new Error(`work_erase_failed:${failed.join(",")}`);
  await still();
  out.refs = await deleteWorkRefs(organisationId, stores.controlDb);
  if (out.tasks || out.rows || out.plans || out.sessions || out.sessionNotes || out.shipPaths) {
    console.log(`[work] erased ${out.tasks} tasks, ${out.rows} log rows, ${out.plans} plan versions, ${out.sessions} coding sessions with ${out.sessionNotes} notes and ${out.shipPaths} ship paths of ${organisationId} (by ${by.slice(0, 80)})`);
  }
  return out;
}

/** Who a move is by: a member's user id, or an operator's label (script:<label>). */
function moveWho(by: string): WorkWho {
  const id = by.slice(0, 128).replace(/[^A-Za-z0-9_.:-]/g, "_") || "system";
  return by.startsWith("script:") || by === "system" ? { kind: "system", id } : { kind: "person", id };
}

/** How many reads or writes go at once. */
const AT_ONCE = 8;
/** How many tasks one query asks about: the most values Firestore's `in` takes. */
const TASKS_A_QUERY = 30;
/** How many numbers a move takes at once for the tasks it brings. */
const NUMBERS_AT_ONCE = 50;

/** The task a Log row or a plan is about, if any. */
const aboutOf = (row: { data: Record<string, unknown> }): string | null => (typeof row.data.taskId === "string" ? row.data.taskId : null);

/** These tasks as they are now, in whatever organisation: one that was deleted isn't among them. */
async function tasksNow(store: FirestoreLike, ids: Iterable<string | null>): Promise<Map<string, { organisationId: unknown; brandId: unknown }>> {
  const out = new Map<string, { organisationId: unknown; brandId: unknown }>();
  const all = [...new Set(ids)].filter((id): id is string => id !== null);
  for (let i = 0; i < all.length; i += AT_ONCE) {
    for (const snap of await Promise.all(all.slice(i, i + AT_ONCE).map((id) => taskRef(store, id).get()))) {
      const data = snap.exists ? snap.data() : undefined;
      if (data) out.set(snap.id, { organisationId: data[ORG_FIELD], brandId: data.brandId ?? null });
    }
  }
  return out;
}

/** A move of a brand's Work was told to stop before it was done. What it moved stays moved, and running it again carries on. */
export class WorkMoveCutShortError extends Error {
  constructor() {
    super("work_move_cut_short");
    this.name = "WorkMoveCutShortError";
  }
}

/** Whether a move has had its time: asked before each piece of it. */
type Enough = () => boolean;
const carryOn = (enough: Enough | undefined): void => {
  if (enough?.()) throw new WorkMoveCutShortError();
};

/** Do this for each, a few at once. When one fails, those that had started are waited for and no more start. */
async function forEachFew<T>(items: readonly T[], enough: Enough | undefined, work: (item: T, i: number) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += AT_ONCE) {
    carryOn(enough);
    const done = await Promise.allSettled(items.slice(i, i + AT_ONCE).map((item, j) => work(item, i + j)));
    const failed = done.find((d) => d.status === "rejected");
    if (failed) throw failed.reason;
  }
}

/** Put Log rows under another organisation, a page at a time. The numbers one listed were the other organisation's. */
async function moveRows(store: FirestoreLike, ids: readonly string[], organisationId: string, enough?: Enough): Promise<void> {
  for (let i = 0; i < ids.length; i += PAGE) {
    carryOn(enough);
    const page = ids.slice(i, i + PAGE);
    await store.runTransaction(async (txn) => {
      for (const id of page) txn.update(store.collection(WORK_LOG).doc(id), { [ORG_FIELD]: organisationId, shown: FieldValue.delete() });
    });
  }
}

/** Put plan versions under another organisation, one by one: a page of long ones is more than a transaction takes (10 MiB). */
async function movePlans(store: FirestoreLike, ids: readonly string[], organisationId: string, enough?: Enough): Promise<void> {
  await forEachFew(ids, enough, async (id) => void (await store.collection(WORK_PLANS).doc(id).update({ [ORG_FIELD]: organisationId })));
}

/** How many Log rows and plan versions were moved. */
interface AboutTasks {
  rows: number;
  plans: number;
}

/**
 * Take what is kept about these tasks, their plans and their Log rows, to the organisation the tasks are in,
 * from wherever a move that stopped part way left it. A few hundred tasks at a time, each lot moved as soon as
 * it is found: a run that is told to stop has got somewhere, however many tasks the brand has. Plans go first,
 * so while anything about a task is left behind, some of its rows are, and by those it is found again.
 */
async function bringAfterTasks(store: FirestoreLike, taskIds: readonly string[], organisationId: string, enough?: Enough): Promise<AboutTasks> {
  const out: AboutTasks = { rows: 0, plans: 0 };
  const lots: string[][] = [];
  for (let i = 0; i < taskIds.length; i += TASKS_A_QUERY) lots.push(taskIds.slice(i, i + TASKS_A_QUERY));
  const strayed = async (kept: CollectionLike, some: readonly string[][]) => {
    const found = await Promise.all(some.map((ids) => everyRow(kept.where("taskId", "in", ids), ORG_FIELD)));
    return found.flat().flatMap((d) => (d.data[ORG_FIELD] === organisationId ? [] : [d.id]));
  };
  for (let i = 0; i < lots.length; i += AT_ONCE) {
    carryOn(enough);
    const some = lots.slice(i, i + AT_ONCE);
    const [plans, rows] = await Promise.all([strayed(store.collection(WORK_PLANS), some), strayed(store.collection(WORK_LOG), some)]);
    await movePlans(store, plans, organisationId, enough);
    await moveRows(store, rows, organisationId, enough);
    out.plans += plans.length;
    out.rows += rows.length;
  }
  return out;
}

/**
 * After a brand moved from one organisation to another (move-brand, Bring in, Move out): its
 * tasks, the log rows of its tasks and its entries, its tasks' plan versions, and the coding
 * sessions made with a key in it, move with it, in the brand's own region (a
 * move never changes a brand's region). Each task takes a new ref from the organisation it joins,
 * so two never share one, with change rows for its organisation and ref. Whole business tasks stay
 * with the organisation, and so do their rows, even those filed under the brand before a change of
 * brand. Equality reads only, each to its end. Whatever WORK_ENABLED says.
 *
 * What is about a task is kept where the task is, whoever's it is by now: a task somebody gave to
 * another brand after it had moved has its history sent after it.
 *
 * Safe to run again after it stopped partway (a transaction refused, a passing error, or `enough`
 * saying its time is up, which throws WorkMoveCutShortError): each step reads what is still under
 * the organisation it left. Tasks moved by an earlier run are found in the organisation it joined,
 * by brand, and what is kept about them anywhere else, here or in one it left before, moves then.
 * Everything found is moved before more is looked for, so a run that stops always leaves less for
 * the next one. A second run with nothing left to move moves nothing. The move's note on the
 * brand's record has the scheduled run do that (./workMoves.ts).
 *
 * Coding sessions never keep a workstream in flight that no one can reach: a session that stays
 * (made with another brand's key) loses its links to the tasks that moved, and a session that
 * moves loses its links to the tasks that stayed. Each such open workstream gets a Done row
 * ("Unlinked from this task") under the organisation its open row is in, before anything moves.
 */
export async function repointBrandWork(
  brand: { tenantId: string; region: Region },
  fromOrganisationId: string,
  toOrganisationId: string,
  by: string,
  stores: WorkStores = {},
  now: Date = new Date(),
  enough?: Enough,
): Promise<{ tasks: number; rows: number; plans: number; sessions: number }> {
  if (!fromOrganisationId || !toOrganisationId || fromOrganisationId === toOrganisationId) return { tasks: 0, rows: 0, plans: 0, sessions: 0 };
  if (!toOrganisationId.startsWith("org_")) invalid("toOrganisationId");
  const store = regionStore(brand.region, stores);
  const at = now.toISOString();
  const write: WorkWrite = { source: { who: moveWho(by), tool: "brand_move", session: null }, at, day: at.slice(0, 10) };
  const docs = await everyRow(store.collection(WORK_TASKS).where(ORG_FIELD, "==", fromOrganisationId).where("brandId", "==", brand.tenantId));
  const { rows: tasks } = tasksOf(fromOrganisationId, docs);
  tasks.sort((a, b) => a.ref - b.ref);
  let moved = 0;
  // A new number each, a few at a time: a run that stops leaves a small gap in them.
  for (let from = 0; from < tasks.length; from += NUMBERS_AT_ONCE) {
    carryOn(enough);
    const some = tasks.slice(from, from + NUMBERS_AT_ONCE);
    const first = await allocateWorkRefs(toOrganisationId, some.length, stores.controlDb, now);
    await forEachFew(some, enough, async (t, i) => {
      const ref = first + i;
      const done = await store.runTransaction(async (txn) => {
        const snap = await txn.get(taskRef(store, t.id));
        const current = snap.exists ? parseStored(fromOrganisationId, t.id, snap.data()) : null;
        if (!current || current.brandId !== brand.tenantId) return false;
        const moveRows = [
          changeRow({ ...current, organisationId: toOrganisationId }, write, "organisationId", fromOrganisationId, toOrganisationId),
          changeRow({ ...current, organisationId: toOrganisationId }, write, "ref", current.ref, ref),
        ];
        txn.update(taskRef(store, t.id), { [ORG_FIELD]: toOrganisationId, ref, recent: withRecent(current.recent, moveRows), updatedAt: at });
        for (const r of moveRows) stageRow(txn, store, r);
        return true;
      });
      if (done) moved += 1;
    });
  }
  // The tasks that stay: every task still in the organisation in this region (whole business, or
  // tagged with another brand). Rows about them stay too, even those filed under this brand from
  // before a change of brand, so their history and decisions never leave the organisation.
  const staying = new Set((await everyRow(store.collection(WORK_TASKS).where(ORG_FIELD, "==", fromOrganisationId), "brandId")).map((d) => d.id));
  // The brand's tasks in the organisation it joined: those moved now, and those an earlier run
  // moved before it stopped, whose rows may still be under the organisation it left.
  const arrived = new Set([
    ...tasks.map((t) => t.id).filter((id) => !staying.has(id)),
    ...(await everyRow(store.collection(WORK_TASKS).where(ORG_FIELD, "==", toOrganisationId).where("brandId", "==", brand.tenantId), "brandId")).map((d) => d.id),
  ]);
  // Sessions that stay with the organisation (another brand's key) lose their links to the tasks
  // that moved. Their open rows end here, before the task's rows are read, so they move with it.
  await unlinkStayingSessions(brand.tenantId, fromOrganisationId, arrived, write, stores, enough);
  // All that is about them: their plans, and their rows, those written before they named the brand too.
  const about = await bringAfterTasks(store, [...arrived], toOrganisationId, enough);
  // What the Log still has there for the brand. About a task that stays, it stays. About one that is
  // somewhere else, it goes there, and so does the rest about that task. The rest is the brand's own.
  const its = (await everyRow(store.collection(WORK_LOG).where(ORG_FIELD, "==", fromOrganisationId).where("brandId", "==", brand.tenantId), "taskId")).filter((d) => !staying.has(aboutOf(d) ?? ""));
  for (let i = 0; i < its.length; i += PAGE) {
    const page = its.slice(i, i + PAGE);
    carryOn(enough);
    const now = await tasksNow(store, page.map(aboutOf));
    const own = page.filter((d) => !now.has(aboutOf(d) ?? "")).map((d) => d.id);
    await moveRows(store, own, toOrganisationId, enough);
    about.rows += own.length;
    const there = new Map<string, string[]>();
    for (const [id, task] of now) {
      if (typeof task.organisationId !== "string" || task.organisationId === fromOrganisationId) continue;
      there.set(task.organisationId, [...(there.get(task.organisationId) ?? []), id]);
    }
    for (const [organisationId, ids] of there) {
      const sent = await bringAfterTasks(store, ids, organisationId, enough);
      about.rows += sent.rows;
      about.plans += sent.plans;
    }
  }
  // The coding sessions made with a key in the brand, and their notes, keeping links only to the
  // tasks that moved. Their open workstreams on tasks that stayed end in the organisation they leave.
  const sessions = await repointBrandSessions(store, brand.tenantId, fromOrganisationId, toOrganisationId, arrived, (dropped) => endStreams(fromOrganisationId, dropped, write, stores), () => carryOn(enough));
  return { tasks: moved, ...about, sessions: sessions.sessions };
}

/** The repos an organisation's tasks have pull requests in, in one region: where it learns how they ship from (./workShipPaths.ts). */
export async function reposOfWork(organisationId: string, region: Region, stores: WorkStores = {}): Promise<ShipRepo[]> {
  const tasks = await everyRow(regionStore(region, stores).collection(WORK_TASKS).where(ORG_FIELD, "==", organisationId), "typedLinks");
  const links = tasks.flatMap((t) => (Array.isArray(t.data.typedLinks) ? (t.data.typedLinks as TypedLink[]) : []));
  return links.flatMap((link) => (link?.kind === "pull_request" ? [{ provider: link.provider, repo: link.repo }] : []));
}

/** What is kept under an organisation in one region: its tasks, and its Log rows and plans, each with the task it is about as that is now. */
async function keptUnder(store: FirestoreLike, organisationId: string) {
  const under = (kept: CollectionLike, ...fields: string[]) => everyRow(kept.where(ORG_FIELD, "==", organisationId), ...fields);
  const tasks = new Map((await under(store.collection(WORK_TASKS), "brandId")).map((d) => [d.id, { organisationId: organisationId as unknown, brandId: d.data.brandId ?? null }]));
  const [rows, plans] = [await under(store.collection(WORK_LOG), "brandId", "taskId"), await under(store.collection(WORK_PLANS), "taskId")];
  const elsewhere = await tasksNow(store, [...rows, ...plans].map(aboutOf).filter((id) => id !== null && !tasks.has(id)));
  const withTask = (d: { id: string; data: Record<string, unknown> }) => ({ id: d.id, brandId: d.data.brandId, task: tasks.get(aboutOf(d) ?? "") ?? elsewhere.get(aboutOf(d) ?? "") ?? null });
  return { tasks: [...tasks.values()], rows: rows.map(withTask), plans: plans.map(withTask), sessions: await under(store.collection(WORK_SESSIONS), "brandId"), notes: await under(store.collection(WORK_SESSION_NOTES), "brandId") };
}

/** Whose the Work kept under an organisation is. */
export interface WorkKept {
  /** By brand: its tasks, its coding sessions and their notes, what is kept about its tasks, and what the Log says for it about no task. */
  brands: Map<string, number>;
  /** By organisation: what is kept here about whole business tasks that are in that one. */
  organisations: Map<string, number>;
}

/**
 * Whose the Work kept under an organisation is, in every region. A move that stopped part way leaves
 * some behind (repointBrandWork takes it along when it is run again), and of any kind: tasks go first
 * and notes last. What is about a task is whoever's the task is, wherever that is now and whichever
 * brand the row names. What is about a whole business task of the organisation's own isn't counted.
 */
export async function whoseWorkIn(organisationId: string, stores: WorkStores = {}): Promise<WorkKept> {
  const out: WorkKept = { brands: new Map(), organisations: new Map() };
  const count = (to: Map<string, number>, id: unknown) => {
    if (typeof id === "string" && id) to.set(id, (to.get(id) ?? 0) + 1);
  };
  for (const region of provisionedRegions()) {
    await ifRegionIsHere(undefined, async () => {
      const { tasks, rows, plans, sessions, notes } = await keptUnder(regionStore(region, stores), organisationId);
      for (const { brandId } of tasks) count(out.brands, brandId);
      for (const { data } of [...sessions, ...notes]) count(out.brands, data.brandId);
      for (const { brandId, task } of [...rows, ...plans]) {
        if (!task || task.brandId) count(out.brands, task ? task.brandId : brandId);
        else if (task.organisationId !== organisationId) count(out.organisations, task.organisationId);
      }
    });
  }
  return out;
}

/** Take the Log rows and plans kept under an organisation to where the tasks they are about are now, in every region, until `enough`. Says how many. */
export async function sendAfterTasks(organisationId: string, stores: WorkStores = {}, enough?: Enough): Promise<number> {
  let sent = 0;
  for (const region of provisionedRegions()) {
    const store = regionStore(region, stores);
    const kept = await ifRegionIsHere(null, () => keptUnder(store, organisationId));
    const to = new Map<string, { rows: string[]; plans: string[] }>();
    for (const kind of ["rows", "plans"] as const) {
      for (const { id, task } of kept?.[kind] ?? []) {
        if (typeof task?.organisationId !== "string" || task.organisationId === organisationId) continue;
        if (!to.has(task.organisationId)) to.set(task.organisationId, { rows: [], plans: [] });
        to.get(task.organisationId)![kind].push(id);
        sent += 1;
      }
    }
    for (const [there, strayed] of to) {
      await movePlans(store, strayed.plans, there, enough);
      await moveRows(store, strayed.rows, there, enough);
    }
  }
  return sent;
}

/** A Done row ("Unlinked from this task") for each open workstream a brand move took off a session. */
async function endStreams(organisationId: string, dropped: readonly DroppedStream[], write: WorkWrite, stores: WorkStores): Promise<void> {
  if (!dropped.length) return;
  await appendWorkLog(
    dropped.map(({ sessionId, stream }) => streamRow({ organisationId, sessionId, stream, state: "done", note: STREAM_NOTES.unlinked, day: write.day, at: write.at, source: write.source })),
    stores,
  );
}

/**
 * The sessions a brand move leaves in the organisation (made with another brand's key) that are
 * linked to tasks that moved: each loses those links, and its open workstream on each ends. One read
 * of the organisation's sessions in each region, however many tasks moved. A region that can't be
 * read, and a session that this version can't, keep their links, which name tasks the organisation no
 * longer has and read as no task.
 */
async function unlinkStayingSessions(brandId: string, organisationId: string, arrived: ReadonlySet<string>, write: WorkWrite, stores: WorkStores, enough?: Enough): Promise<void> {
  if (!arrived.size) return;
  const regions = provisionedRegions();
  const under = (region: Region) => regionStore(region, stores).collection(WORK_SESSIONS).where(ORG_FIELD, "==", organisationId);
  const reads = await Promise.allSettled(regions.map((region) => ifRegionIsHere([], () => everyRow(under(region), "brandId", "taskIds"))));
  const kept = (region: Region, what: string, err: unknown) => console.warn(`[work] ${what} in ${region} keeps its links to tasks that left ${organisationId}:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
  for (const [i, read] of reads.entries()) {
    const region = regions[i]!;
    if (read.status === "rejected") {
      kept(region, "every session", read.reason);
      continue;
    }
    // The brand's own sessions move with it and keep the link (repointBrandSessions).
    const linked = read.value.filter(({ data }) => data.brandId !== brandId && Array.isArray(data.taskIds) && data.taskIds.some((id) => arrived.has(id as string)));
    await forEachFew(linked, enough, async ({ id }) => {
      const unlink = (cur: WorkSession | null): WorkSession | null => {
        if (!cur || !cur.taskIds.some((x) => arrived.has(x))) return null;
        const taskIds = cur.taskIds.filter((x) => !arrived.has(x));
        return { ...cur, taskIds, streams: cur.streams.filter((x) => !arrived.has(x.taskId)), linkedAny: taskIds.length > 0 || cur.noTask !== null, updatedAt: write.at };
      };
      const r = await changeWorkSession(organisationId, id, region, unlink, stores).catch((err: unknown) => {
        if (!(err instanceof TenantValidationError)) throw err;
        kept(region, id, err);
        return null;
      });
      if (!r?.ok || r.session.state === "closed") return;
      const ended = (r.before?.streams ?? []).filter((x) => arrived.has(x.taskId));
      await endStreams(organisationId, ended.map((stream) => ({ sessionId: id, stream })), write, stores);
    });
  }
}

/**
 * The organisation id a brand's Work is kept under: its organisation's, or for a brand on its own
 * with no organisation, org_<tenantId> while no record has that id (src/lib/work/scope.ts). Null
 * when Work can't be kept for it: a record holds org_<tenantId>, whether or not it reads as an
 * organisation, since taking that id up erases what is kept under it. move-brand reads it, so
 * attaching a brand on its own takes its tasks along.
 */
export async function brandWorkHome(brand: { id: string; organisationId?: string | null }, controlDb?: FirestoreLike): Promise<string | null> {
  if (brand.organisationId) return brand.organisationId;
  const own = organisationIdFor(brand.id);
  return (await organisationMembership(own, controlDb)).exists ? null : own;
}

/** How many of a brand's tasks in an organisation this version of the code can't read, so that no move can take them. */
export async function countUnreadBrandWork(brand: { tenantId: string; region: Region }, organisationId: string, stores: WorkStores = {}): Promise<number> {
  const docs = await everyRow(regionStore(brand.region, stores).collection(WORK_TASKS).where(ORG_FIELD, "==", organisationId).where("brandId", "==", brand.tenantId));
  return tasksOf(organisationId, docs).unreadable;
}

/** How many of a brand's tasks a move would take along (move-brand's dry run). */
export async function countBrandWork(brand: { tenantId: string; region: Region }, organisationId: string, stores: WorkStores = {}): Promise<number> {
  const snap = await regionStore(brand.region, stores).collection(WORK_TASKS).where(ORG_FIELD, "==", organisationId).where("brandId", "==", brand.tenantId).count().get();
  return snap.data().count;
}
