import { FieldValue as Sentinel } from "firebase-admin/firestore";
import { TENANT_FIELD } from "./repository";
import { TenantIsolationError, TenantValidationError } from "./errors";
import { prepareEventsTx, regionalStoreFor, retryOnceOnExists, stageEvent } from "./ontologyEvents";
import { planAgentTransition, readAgentActionTx, stageAgentTransition, type AgentTransition, type AgentTransitionOk } from "./agentActions";
import { LIST_DEFINITIONS, settingsDocId } from "./settingsLog";
import type { DocRefLike, DocSnapLike, FirestoreLike, TenantContext, TransactionLike } from "./types";
import { deterministicListEntryId } from "@/lib/crm/identifiers";
import { countAgentDecision } from "@/lib/loops/decisions";
import { listAddedEvent, listFieldChangedEvent, listRemovedEvent, LIST_STAGE_FIELD, type ListEntryRef } from "@/lib/ontology/eventBuilders";
import { isCanonicalInstant, jsonBytes, type EventActor, type FieldChangeSource } from "@/lib/ontology/events";
import { isContactPersonId } from "@/lib/ontology/person";
import type { AgentAction, AgentActionId } from "@/lib/types/agentAction";
import { isListId, isRecordIdFor, LIST_LIMITS, LISTS_SUBJECT, stageById, type ListDefinition, type ListEntry, type ListHow } from "@/lib/types/list";
import type { StoredEvent } from "@/lib/types/ontologyEvent";
import { checkFieldValue, hasOptions, isFieldId, optionIdsOf, sameFieldValue, type FieldValue, type FieldValues, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";

/**
 * The one writer of list entries (piece E, `list_entries` in the brand's regional database). Every
 * other file reads entries through forTenant(ctx).listEntries (find, getById, count); a source scan
 * in src/lib/tenant/listEntries.test.ts keeps every other writer off the store.
 *
 * Each write runs in ONE transaction that first reads the brand's lists (`list_definitions`, so a
 * stage or field archived at the same moment is seen) and the entries and records it touches, then
 * writes the entries and their events together:
 * - an add is `record.list_added`; a removal `record.list_removed`, keeping the stage and values it
 *   had so Undo can put them back; a move is `record.field_changed` on `sys.list_stage`; a value's
 *   change is `record.field_changed` on the list field's own id;
 * - every row is on the record's own subject (`person:ct_...` with its personId, or
 *   `company:co_...`), with refs {listId, entryId}, so eraseHistory by person or company reaches
 *   them, the person's timeline shows them and the repoint walk moves them.
 *
 * An entry's id is a hash of the brand, the list and the record, so a record is in a list once and
 * a repeated add counts it as already there. Joining a list never adds consent and starts no email.
 * Erase and the repoint job reach entries whatever any switch says.
 */

export const LIST_ENTRIES = "list_entries";

const RECORD_COLLECTIONS = { person: "contacts", company: "companies" } as const satisfies Record<RecordFieldObject, string>;

/** The most an entry may weigh after a change: well under Firestore's 1 MiB. */
export const ENTRY_BYTE_BUDGET = 256 * 1024;
/** A removal keeps the values it had on its row while they fit; the row's properties are capped at 32 KB. */
const REMOVED_VALUES_BYTES = 24 * 1024;

function now(nowIso?: string): string {
  if (nowIso === undefined) return new Date().toISOString();
  if (!isCanonicalInstant(nowIso)) throw new TenantValidationError("nowIso must be canonical (toISOString)");
  return nowIso;
}

function listsRef(store: FirestoreLike, ctx: TenantContext): DocRefLike {
  return store.collection(LIST_DEFINITIONS).doc(settingsDocId(ctx.tenantId, LISTS_SUBJECT));
}

/** The brand's list by id as read in this transaction, or null. Another brand's document throws. */
async function readListTx(txn: TransactionLike, store: FirestoreLike, ctx: TenantContext, listId: string): Promise<ListDefinition | null> {
  const ref = listsRef(store, ctx);
  const snap = await txn.get(ref);
  if (!snap.exists) return null;
  const data = snap.data() ?? {};
  if (data[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`${LIST_DEFINITIONS}/${ref.id} belongs to another tenant`);
  const items = Array.isArray(data.items) ? (data.items as ListDefinition[]) : [];
  return items.find((l) => l?.key === listId) ?? null;
}

function entryRefOf(store: FirestoreLike, ctx: TenantContext, listId: string, recordId: string): DocRefLike {
  return store.collection(LIST_ENTRIES).doc(deterministicListEntryId(ctx.tenantId, listId, recordId));
}

/** An entry as stored, checked to be this brand's. Null when it isn't there. */
function entryOf(snap: DocSnapLike, id: string, ctx: TenantContext): ListEntry | null {
  if (!snap.exists) return null;
  const data = snap.data() ?? {};
  if (data[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`${LIST_ENTRIES}/${id} belongs to another tenant`);
  return { ...(data as unknown as ListEntry), id };
}

const refOf = (e: Pick<ListEntry, "object" | "recordId" | "listId" | "id">): ListEntryRef => ({ object: e.object, recordId: e.recordId, listId: e.listId, entryId: e.id });

// --- Adding ------------------------------------------------------------------------------------

export interface AddEntriesInput {
  listId: string;
  /** The people's or companies' record ids, as the list's object takes them. Repeats count once. */
  recordIds: readonly string[];
  /** The stage they join at: a stage in use. Null: the list's first stage in use. */
  stage?: string | null;
  /** Values every new entry starts with, by the list's field id (New person's, or Vizzy's card). */
  values?: Record<string, unknown>;
  by: EventActor;
  how: ListHow;
  /** The card this add decides (Vizzy's list_entries.add): its move commits with the first page. */
  agentAction?: { id: AgentActionId; transition: AgentTransition };
  /** The team's user ids, for a team member value. */
  members?: ReadonlySet<string>;
  nowIso?: string;
}

export type AddEntriesError = "list_not_found" | "archived_list" | "archived_stage" | "unknown_stage" | "unknown_field" | "archived_field" | "invalid_value" | `agent_action_${string}`;

export type AddEntriesResult =
  | { ok: true; added: number; already: number; missing: number; addedIds: string[]; agentAction: AgentAction | null }
  | { ok: false; error: AddEntriesError; fieldId?: string };

/** Values a new entry starts with, checked against the list as read: unknown, archived or bad ones refuse the add. */
function startValues(list: ListDefinition, raw: Record<string, unknown> | undefined, members?: ReadonlySet<string>): { ok: true; values: FieldValues } | { ok: false; error: AddEntriesError; fieldId: string } {
  const values: FieldValues = {};
  const byId = new Map(list.fields.map((f) => [f.key, f]));
  for (const [fieldId, v] of Object.entries(raw ?? {})) {
    const field = byId.get(fieldId);
    if (!field) return { ok: false, error: "unknown_field", fieldId: fieldId.slice(0, 64) };
    if (field.archivedAt) return { ok: false, error: "archived_field", fieldId };
    const check = checkFieldValue(field, v);
    if (!check.ok) return { ok: false, error: "invalid_value", fieldId };
    if (check.value === null) continue;
    if (field.type === "team_member" && !members?.has(check.value as string)) return { ok: false, error: "invalid_value", fieldId };
    values[fieldId] = check.value;
  }
  return { ok: true, values };
}

/**
 * Add records to a list at a stage, in pages of 200, each page one transaction with its
 * record.list_added rows. Safe to repeat: a record already in the list is left as it is and counted
 * as already; one that isn't a record of this brand is counted as missing and never added.
 */
export async function addListEntries(ctx: TenantContext, input: AddEntriesInput, opts: { db?: FirestoreLike } = {}): Promise<AddEntriesResult> {
  if (!isListId(input.listId)) return { ok: false, error: "list_not_found" };
  const nowIso = now(input.nowIso);
  const store = regionalStoreFor(ctx, opts.db);
  const ids = [...new Set(input.recordIds.filter((id) => typeof id === "string"))];
  const out = { added: 0, already: 0, missing: 0, addedIds: [] as string[] };
  let decided: AgentTransitionOk | null = null;
  let agentAction: AgentAction | null = null;
  const pages = Math.max(1, Math.ceil(ids.length / LIST_LIMITS.writePage));
  for (let p = 0; p < pages; p++) {
    const page = ids.slice(p * LIST_LIMITS.writePage, (p + 1) * LIST_LIMITS.writePage);
    // The card's decision commits with the first page, so a refused card adds nobody.
    const withAction = p === 0 ? input.agentAction : undefined;
    let staged: AgentTransitionOk | null = null;
    const r = await retryOnceOnExists(() =>
      store.runTransaction(async (txn): Promise<{ ok: true; added: string[]; already: number; missing: number } | { ok: false; error: AddEntriesError; fieldId?: string }> => {
        staged = null;
        const list = await readListTx(txn, store, ctx, input.listId);
        if (!list) return { ok: false, error: "list_not_found" };
        const valid = page.filter((id) => isRecordIdFor(list.object, id));
        const entryRefs = valid.map((id) => entryRefOf(store, ctx, list.key, id));
        const recordRefs = valid.map((id) => store.collection(RECORD_COLLECTIONS[list.object]).doc(id));
        const entrySnaps = await Promise.all(entryRefs.map((ref) => txn.get(ref)));
        const recordSnaps = await Promise.all(recordRefs.map((ref) => txn.get(ref)));
        const action = withAction ? await readAgentActionTx(txn, store, ctx, withAction.id) : null;
        if (list.archivedAt) return { ok: false, error: "archived_list" };
        const stage = input.stage ? stageById(list, input.stage) : list.stage.options.find((s) => !s.archivedAt) ?? null;
        if (!stage) return { ok: false, error: input.stage ? "unknown_stage" : "archived_stage" };
        if (stage.archivedAt) return { ok: false, error: "archived_stage" };
        const start = startValues(list, input.values, input.members);
        if (!start.ok) return start;
        let move: AgentTransitionOk | null = null;
        if (withAction) {
          const planned = planAgentTransition(action, withAction.transition);
          if (!planned.ok) return { ok: false, error: `agent_action_${planned.error}` };
          move = planned;
        }
        let missing = page.length - valid.length;
        let already = 0;
        const fresh: Array<{ ref: DocRefLike; recordId: string }> = [];
        valid.forEach((recordId, i) => {
          if (entryOf(entrySnaps[i]!, entryRefs[i]!.id, ctx)) {
            already += 1;
            return;
          }
          const rec = recordSnaps[i]!;
          // Not a record of this brand (gone, or never ours): refused, never added.
          if (!rec.exists || (rec.data() ?? {})[TENANT_FIELD] !== ctx.tenantId) {
            missing += 1;
            return;
          }
          fresh.push({ ref: entryRefs[i]!, recordId });
        });
        const events = fresh.map((f) =>
          listAddedEvent({
            entry: { object: list.object, recordId: f.recordId, listId: list.key, entryId: f.ref.id },
            stage: stage.id,
            how: input.how,
            actor: input.by,
            at: nowIso,
            agentActionId: withAction?.id ?? null,
          }),
        );
        const prepared = events.length ? await prepareEventsTx(txn, store, ctx, events) : { fresh: [] };
        for (const f of fresh) {
          const entry: Omit<ListEntry, "id"> = {
            tenantId: ctx.tenantId,
            listId: list.key,
            object: list.object,
            recordId: f.recordId,
            personId: list.object === "person" ? f.recordId : null,
            companyId: list.object === "company" ? f.recordId : null,
            stage: stage.id,
            stageAt: nowIso,
            values: start.values,
            addedAt: nowIso,
            addedBy: { type: input.by.type, id: input.by.id },
            how: input.how,
            updatedAt: nowIso,
          };
          txn.create(f.ref, { ...entry, [TENANT_FIELD]: ctx.tenantId });
        }
        for (const e of prepared.fresh) stageEvent(txn, store, ctx, e, nowIso);
        if (move) {
          stageAgentTransition(txn, store, ctx, move);
          staged = move;
        }
        return { ok: true, added: fresh.map((f) => f.ref.id), already, missing };
      }),
    );
    if (!r.ok) {
      if (p === 0) return r;
      // A later page refused (the list archived meanwhile): what was added stays added.
      break;
    }
    out.added += r.added.length;
    out.addedIds.push(...r.added);
    out.already += r.already;
    out.missing += r.missing;
    const savedMove = staged as AgentTransitionOk | null;
    if (savedMove) {
      decided = savedMove;
      agentAction = savedMove.next;
    }
  }
  if (decided) await countAgentDecision(ctx, decided.current, decided.next, { db: opts.db });
  return { ok: true, ...out, agentAction };
}

// --- Moving ------------------------------------------------------------------------------------

export interface MoveEntryInput {
  listId: string;
  entryId: string;
  /** The stage to move to: one in use. */
  to: string;
  /** The stage the screen showed: refused with `stale` unless the entry is still there. */
  expect: string | null;
  by: EventActor;
  source?: FieldChangeSource;
  /** A suggestion this move decides (Vizzy's list_entry.suggest): its decision commits with the move. */
  agentAction?: { id: AgentActionId; transition: AgentTransition };
  nowIso?: string;
}

export type EntryWriteError =
  | "list_not_found"
  | "entry_not_found"
  | "archived_list"
  | "archived_stage"
  | "unknown_stage"
  | "unknown_field"
  | "archived_field"
  | "invalid_value"
  | "entry_too_large"
  | "stale"
  | `agent_action_${string}`;

export type MoveEntryResult =
  | { ok: true; outcome: "moved" | "unchanged"; entry: ListEntry; events: StoredEvent[]; agentAction: AgentAction | null }
  | { ok: false; error: EntryWriteError };

/**
 * Move an entry to another stage, from the stage the screen showed (`expect`): a board that changed
 * meanwhile answers `stale` and nothing is written. Only a stage in use may be the target. The move
 * and its record.field_changed row on `sys.list_stage` commit together.
 */
export async function moveListEntry(ctx: TenantContext, input: MoveEntryInput, opts: { db?: FirestoreLike } = {}): Promise<MoveEntryResult> {
  if (!isListId(input.listId)) return { ok: false, error: "list_not_found" };
  const nowIso = now(input.nowIso);
  const store = regionalStoreFor(ctx, opts.db);
  const ref = store.collection(LIST_ENTRIES).doc(input.entryId);
  let decided: AgentTransitionOk | null = null;
  const out = await retryOnceOnExists(() =>
    store.runTransaction(async (txn): Promise<MoveEntryResult> => {
      decided = null;
      const list = await readListTx(txn, store, ctx, input.listId);
      const entry = entryOf(await txn.get(ref), ref.id, ctx);
      const action = input.agentAction ? await readAgentActionTx(txn, store, ctx, input.agentAction.id) : null;
      if (!list) return { ok: false, error: "list_not_found" };
      if (!entry || entry.listId !== list.key) return { ok: false, error: "entry_not_found" };
      if (list.archivedAt) return { ok: false, error: "archived_list" };
      if ((input.expect ?? null) !== entry.stage) return { ok: false, error: "stale" };
      const target = stageById(list, input.to);
      if (!target) return { ok: false, error: "unknown_stage" };
      if (target.archivedAt) return { ok: false, error: "archived_stage" };
      let move: AgentTransitionOk | null = null;
      if (input.agentAction) {
        const planned = planAgentTransition(action, input.agentAction.transition);
        if (!planned.ok) return { ok: false, error: `agent_action_${planned.error}` };
        move = planned;
      }
      if (target.id === entry.stage && !move) return { ok: true, outcome: "unchanged", entry, events: [], agentAction: null };
      const moved = target.id !== entry.stage;
      const event = moved
        ? listFieldChangedEvent({
            entry: refOf(entry),
            fieldId: LIST_STAGE_FIELD,
            before: entry.stage,
            after: target.id,
            source: input.source ?? (input.agentAction ? "agent" : "editor"),
            actor: input.by,
            at: nowIso,
            agentActionId: input.agentAction?.id ?? null,
          })
        : null;
      const prepared = event ? await prepareEventsTx(txn, store, ctx, [event]) : { fresh: [] };
      const next: ListEntry = moved ? { ...entry, stage: target.id, stageAt: nowIso, updatedAt: nowIso } : entry;
      if (moved) txn.update(ref, { stage: target.id, stageAt: nowIso, updatedAt: nowIso });
      const written = prepared.fresh.map((e) => stageEvent(txn, store, ctx, e, nowIso));
      if (move) stageAgentTransition(txn, store, ctx, move);
      decided = move;
      return { ok: true, outcome: moved ? "moved" : "unchanged", entry: next, events: written, agentAction: move ? move.next : null };
    }),
  );
  const saved = decided as AgentTransitionOk | null;
  if (out.ok && saved) await countAgentDecision(ctx, saved.current, saved.next, { db: opts.db });
  return out;
}

// --- Values ------------------------------------------------------------------------------------

export interface SetEntryValuesInput {
  listId: string;
  entryId: string;
  /** Field id to its new value; null clears it. */
  changes: Record<string, unknown>;
  by: EventActor;
  source?: FieldChangeSource;
  members?: ReadonlySet<string>;
  /** Refuse with `stale` unless each field still holds this value (null: none). */
  expect?: Record<string, unknown>;
  nowIso?: string;
}

export type SetEntryValuesResult =
  | { ok: true; outcome: "updated" | "unchanged"; entry: ListEntry; changed: string[]; events: StoredEvent[] }
  | { ok: false; error: EntryWriteError; fieldId?: string };

/**
 * Set some of an entry's own values, each checked against the list's field as read in the
 * transaction (checkFieldValue). An archived field is refused; an option archived since may stay
 * only while the entry already holds it. One record.field_changed row per changed value.
 */
export async function setListEntryValues(ctx: TenantContext, input: SetEntryValuesInput, opts: { db?: FirestoreLike } = {}): Promise<SetEntryValuesResult> {
  if (!isListId(input.listId)) return { ok: false, error: "list_not_found" };
  const changes = Object.entries(input.changes ?? {});
  if (changes.length > LIST_LIMITS.totalFields) return { ok: false, error: "invalid_value" };
  for (const [fieldId] of changes) if (!isFieldId(fieldId)) return { ok: false, error: "unknown_field", fieldId: String(fieldId).slice(0, 64) };
  const nowIso = now(input.nowIso);
  const store = regionalStoreFor(ctx, opts.db);
  const ref = store.collection(LIST_ENTRIES).doc(input.entryId);
  return retryOnceOnExists(() =>
    store.runTransaction(async (txn): Promise<SetEntryValuesResult> => {
      const list = await readListTx(txn, store, ctx, input.listId);
      const entry = entryOf(await txn.get(ref), ref.id, ctx);
      if (!list) return { ok: false, error: "list_not_found" };
      if (!entry || entry.listId !== list.key) return { ok: false, error: "entry_not_found" };
      if (list.archivedAt) return { ok: false, error: "archived_list" };
      const before = (entry.values && typeof entry.values === "object" ? entry.values : {}) as FieldValues;
      for (const [fieldId, want] of Object.entries(input.expect ?? {})) {
        if (!sameFieldValue(before[fieldId] ?? null, (want ?? null) as FieldValue | null)) return { ok: false, error: "stale", fieldId };
      }
      const byId = new Map(list.fields.map((f) => [f.key, f]));
      const values: FieldValues = { ...before };
      const patch: Record<string, unknown> = {};
      const changed: Array<{ field: RecordField; before: FieldValue | null; after: FieldValue | null }> = [];
      for (const [fieldId, raw] of changes) {
        const field = byId.get(fieldId);
        if (!field) return { ok: false, error: "unknown_field", fieldId };
        if (field.archivedAt) return { ok: false, error: "archived_field", fieldId };
        const held = hasOptions(field.type) ? new Set(optionIdsOf(before[fieldId])) : undefined;
        const check = checkFieldValue(field, raw, held);
        if (!check.ok) return { ok: false, error: "invalid_value", fieldId };
        const was = before[fieldId] ?? null;
        if (sameFieldValue(was, check.value)) continue;
        if (field.type === "team_member" && check.value !== null && !input.members?.has(check.value as string)) return { ok: false, error: "invalid_value", fieldId };
        if (check.value === null) {
          delete values[fieldId];
          patch[`values.${fieldId}`] = Sentinel.delete();
        } else {
          values[fieldId] = check.value;
          patch[`values.${fieldId}`] = check.value;
        }
        changed.push({ field, before: was, after: check.value });
      }
      if (!changed.length) return { ok: true, outcome: "unchanged", entry, changed: [], events: [] };
      const next: ListEntry = { ...entry, values, updatedAt: nowIso };
      if (jsonBytes(next) > ENTRY_BYTE_BUDGET) return { ok: false, error: "entry_too_large" };
      const events = changed.map((c) =>
        listFieldChangedEvent({ entry: refOf(entry), fieldId: c.field.key, before: c.before, after: c.after, source: input.source ?? "editor", actor: input.by, at: nowIso }),
      );
      const prepared = await prepareEventsTx(txn, store, ctx, events);
      txn.update(ref, { ...patch, updatedAt: nowIso });
      const written = prepared.fresh.map((e) => stageEvent(txn, store, ctx, e, nowIso));
      return { ok: true, outcome: "updated", entry: next, changed: changed.map((c) => c.field.key), events: written };
    }),
  );
}

// --- Removing and Undo -------------------------------------------------------------------------

export type RemoveEntryResult = { ok: true; removed: ListEntry; event: StoredEvent | null } | { ok: false; error: EntryWriteError };

/**
 * Take a record out of a list (decision 5): the entry is deleted, and its record.list_removed row
 * keeps the stage and values it had (while they fit a row), so Undo can put them back and their
 * history says where they were. Its other rows stay, so their timeline keeps the moves.
 */
export async function removeListEntry(ctx: TenantContext, input: { listId: string; entryId: string; by: EventActor; nowIso?: string }, opts: { db?: FirestoreLike } = {}): Promise<RemoveEntryResult> {
  if (!isListId(input.listId)) return { ok: false, error: "list_not_found" };
  const nowIso = now(input.nowIso);
  const store = regionalStoreFor(ctx, opts.db);
  const ref = store.collection(LIST_ENTRIES).doc(input.entryId);
  return retryOnceOnExists(() =>
    store.runTransaction(async (txn): Promise<RemoveEntryResult> => {
      const list = await readListTx(txn, store, ctx, input.listId);
      const entry = entryOf(await txn.get(ref), ref.id, ctx);
      if (!list) return { ok: false, error: "list_not_found" };
      if (!entry || entry.listId !== list.key) return { ok: false, error: "entry_not_found" };
      const values = entry.values ?? {};
      const kept = jsonBytes(values) <= REMOVED_VALUES_BYTES;
      const event = listRemovedEvent({
        entry: refOf(entry),
        was: { stage: entry.stage, stageAt: entry.stageAt, addedAt: entry.addedAt, values: kept ? values : null, valuesKept: kept },
        actor: input.by,
        at: nowIso,
      });
      const prepared = await prepareEventsTx(txn, store, ctx, [event]);
      txn.delete(ref);
      const written = prepared.fresh.map((e) => stageEvent(txn, store, ctx, e, nowIso));
      return { ok: true, removed: entry, event: written[0] ?? null };
    }),
  );
}

export type UndoRemovalResult = { ok: true; entry: ListEntry } | { ok: false; error: "list_not_found" | "entry_exists" | "record_not_found" | "not_a_removal" };

/**
 * Undo a removal: the entry comes back as the record.list_removed row kept it, at its stage (still
 * on the list, in use or archived) with the values whose fields are still on the list. Written as
 * record.list_added with how `undo`. Refused once the record is in the list again.
 */
export async function undoListEntryRemoval(
  ctx: TenantContext,
  input: { removal: Pick<StoredEvent, "kind" | "refs" | "properties" | "subject" | "tenantId">; by: EventActor; nowIso?: string },
  opts: { db?: FirestoreLike } = {},
): Promise<UndoRemovalResult> {
  const r = input.removal;
  if (r.tenantId !== ctx.tenantId || r.kind !== "record.list_removed" || !r.refs?.listId || !r.refs.entryId) return { ok: false, error: "not_a_removal" };
  const object = r.subject.type === "person" ? "person" : r.subject.type === "company" ? "company" : null;
  if (!object) return { ok: false, error: "not_a_removal" };
  const p = r.properties as { stage?: unknown; stageAt?: unknown; addedAt?: unknown; values?: unknown };
  const nowIso = now(input.nowIso);
  const store = regionalStoreFor(ctx, opts.db);
  const listId = r.refs.listId;
  const recordId = r.subject.id;
  const ref = entryRefOf(store, ctx, listId, recordId);
  if (ref.id !== r.refs.entryId) return { ok: false, error: "not_a_removal" };
  return retryOnceOnExists(() =>
    store.runTransaction(async (txn): Promise<UndoRemovalResult> => {
      const list = await readListTx(txn, store, ctx, listId);
      const existing = entryOf(await txn.get(ref), ref.id, ctx);
      const recRef = store.collection(RECORD_COLLECTIONS[object]).doc(recordId);
      const rec = await txn.get(recRef);
      if (!list || list.object !== object) return { ok: false, error: "list_not_found" };
      if (existing) return { ok: false, error: "entry_exists" };
      if (!rec.exists || (rec.data() ?? {})[TENANT_FIELD] !== ctx.tenantId) return { ok: false, error: "record_not_found" };
      const stage = stageById(list, typeof p.stage === "string" ? p.stage : null) ?? list.stage.options.find((s) => !s.archivedAt) ?? null;
      if (!stage) return { ok: false, error: "list_not_found" };
      const onList = new Set(list.fields.map((f) => f.key));
      const values = Object.fromEntries(Object.entries((p.values && typeof p.values === "object" ? p.values : {}) as FieldValues).filter(([k]) => onList.has(k)));
      const kept = stage.id === p.stage;
      const entry: ListEntry = {
        id: ref.id,
        tenantId: ctx.tenantId,
        listId,
        object,
        recordId,
        personId: object === "person" ? recordId : null,
        companyId: object === "company" ? recordId : null,
        stage: stage.id,
        stageAt: kept && typeof p.stageAt === "string" && isCanonicalInstant(p.stageAt) ? p.stageAt : nowIso,
        values,
        addedAt: typeof p.addedAt === "string" && isCanonicalInstant(p.addedAt) ? p.addedAt : nowIso,
        addedBy: { type: input.by.type, id: input.by.id },
        how: "hand",
        updatedAt: nowIso,
      };
      const event = listAddedEvent({ entry: refOf(entry), stage: stage.id, how: "undo", actor: input.by, at: nowIso });
      const prepared = await prepareEventsTx(txn, store, ctx, [event]);
      const { id: _id, ...doc } = entry;
      txn.create(ref, { ...doc, [TENANT_FIELD]: ctx.tenantId });
      for (const e of prepared.fresh) stageEvent(txn, store, ctx, e, nowIso);
      return { ok: true, entry };
    }),
  );
}

// --- Following a person ------------------------------------------------------------------------

export interface MoveListEntriesResult {
  /** Entries moved to the person they are now. */
  moved: number;
  /** Entries where that person was already in the list: their stage kept, blank values filled. */
  merged: number;
  /** Skipped: the old record is still someone in People, so its entries are its own. */
  skipped: "still_a_person" | null;
}

/** The most entries of one person the repoint step reads. */
const MOVE_READ = 400;

/**
 * A person's list entries follow them to the person they are now (the person_repoint job's values
 * step, after a product user's address changed or a pu: record merged into an address). Each entry
 * moves to `to`; where `to` is already in that list, it keeps its own stage and only its blank
 * values are filled (a blank never overwrites). Only off a record the move left behind: one still
 * in Everyone is still someone in People and keeps its entries. Idempotent: a moved entry is gone
 * from the old person, so running it again moves nothing twice.
 */
export async function moveListEntries(ctx: TenantContext, input: { from: string; to: string; nowIso?: string }, opts: { db?: FirestoreLike } = {}): Promise<MoveListEntriesResult> {
  if (!isContactPersonId(input.from) || !isContactPersonId(input.to)) throw new TenantValidationError("moveListEntries takes two person ids");
  const out: MoveListEntriesResult = { moved: 0, merged: 0, skipped: null };
  if (input.from === input.to) return out;
  const nowIso = now(input.nowIso);
  const store = regionalStoreFor(ctx, opts.db);
  const system: EventActor = { type: "system", id: null };
  const fromSnap = await store.collection("contacts").doc(input.from).get();
  if (fromSnap.exists) {
    const old = fromSnap.data() ?? {};
    if (old[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`contacts/${input.from} belongs to another tenant`);
    if (Array.isArray(old.memberOf) && (old.memberOf as unknown[]).includes("all")) return { ...out, skipped: "still_a_person" };
  }
  const snap = await store.collection(LIST_ENTRIES).where(TENANT_FIELD, "==", ctx.tenantId).where("personId", "==", input.from).limit(MOVE_READ).get();
  for (const doc of snap.docs) {
    const listId = String((doc.data() ?? {}).listId ?? "");
    if (!isListId(listId)) continue;
    const r = await retryOnceOnExists(() =>
      store.runTransaction(async (txn): Promise<"moved" | "merged" | "none"> => {
        const oldRef = store.collection(LIST_ENTRIES).doc(doc.id);
        const newRef = entryRefOf(store, ctx, listId, input.to);
        const oldEntry = entryOf(await txn.get(oldRef), oldRef.id, ctx);
        const newEntry = entryOf(await txn.get(newRef), newRef.id, ctx);
        const toSnap = await txn.get(store.collection("contacts").doc(input.to));
        if (!oldEntry || oldEntry.personId !== input.from) return "none";
        if (!toSnap.exists || (toSnap.data() ?? {})[TENANT_FIELD] !== ctx.tenantId) return "none";
        const was = oldEntry.values ?? {};
        const kept = jsonBytes(was) <= REMOVED_VALUES_BYTES;
        const removed = listRemovedEvent({
          entry: refOf(oldEntry),
          was: { stage: oldEntry.stage, stageAt: oldEntry.stageAt, addedAt: oldEntry.addedAt, values: kept ? was : null, valuesKept: kept },
          actor: system,
          at: nowIso,
          key: `list_removed|${oldEntry.id}|repoint|${nowIso}`,
        });
        if (!newEntry) {
          const entry: ListEntry = { ...oldEntry, id: newRef.id, recordId: input.to, personId: input.to, how: "repoint", updatedAt: nowIso };
          const added = listAddedEvent({ entry: refOf(entry), stage: entry.stage, how: "repoint", actor: system, at: nowIso, key: `list_added|${entry.id}|repoint|${nowIso}` });
          const prepared = await prepareEventsTx(txn, store, ctx, [removed, added]);
          const { id: _id, ...docData } = entry;
          txn.create(newRef, { ...docData, [TENANT_FIELD]: ctx.tenantId });
          txn.delete(oldRef);
          for (const e of prepared.fresh) stageEvent(txn, store, ctx, e, nowIso);
          return "moved";
        }
        // Already in the list as the person they are now: their stage stays, and only blanks are filled.
        const theirs = (newEntry.values ?? {}) as FieldValues;
        const fill: Record<string, unknown> = {};
        const fills: Array<[string, FieldValue]> = [];
        for (const [fieldId, v] of Object.entries(was as FieldValues)) {
          if (!isFieldId(fieldId) || (theirs[fieldId] !== undefined && theirs[fieldId] !== null)) continue;
          fill[`values.${fieldId}`] = v;
          fills.push([fieldId, v]);
        }
        const events = [
          removed,
          ...fills.map(([fieldId, v]) =>
            listFieldChangedEvent({ entry: refOf(newEntry), fieldId, before: null, after: v, source: "sync", actor: system, at: nowIso, key: `list_field|${newEntry.id}|${fieldId}|repoint|${nowIso}` }),
          ),
        ];
        const prepared = await prepareEventsTx(txn, store, ctx, events);
        if (fills.length) txn.update(newRef, { ...fill, updatedAt: nowIso });
        txn.delete(oldRef);
        for (const e of prepared.fresh) stageEvent(txn, store, ctx, e, nowIso);
        return "merged";
      }),
    );
    if (r === "moved") out.moved += 1;
    else if (r === "merged") out.merged += 1;
  }
  return out;
}

// --- Erasing -----------------------------------------------------------------------------------

/**
 * Delete the entries of records that are gone: a board or table read found rows whose person or
 * company isn't there (deleted by a path that didn't take its entries). Each record is read again
 * here, so only one that really isn't there loses its entries; a read error leaves them. Up to 50
 * records a call. A count only.
 */
export async function forgetEntriesOfGoneRecords(ctx: TenantContext, object: "person" | "company", recordIds: readonly string[], opts: { db?: FirestoreLike } = {}): Promise<number> {
  const store = regionalStoreFor(ctx, opts.db);
  let deleted = 0;
  for (const id of [...new Set(recordIds)].slice(0, 50)) {
    if (!isRecordIdFor(object, id)) continue;
    const snap = await (object === "person" ? store.collection("contacts").doc(id) : store.collection("companies").doc(id)).get();
    if (snap.exists) continue;
    deleted += await eraseListEntries(ctx, object === "person" ? { personId: id } : { companyId: id }, opts);
  }
  return deleted;
}

/**
 * Delete every list entry of one person or one company, whatever any switch says: a person's erase
 * (src/lib/crm/eraseWorker.ts), a company's removal, the last person's erase taking their company,
 * and a person who goes with their last product user. Equality only, so no composite index. Their
 * record.list_* rows go with their history (eraseHistory). Safe to repeat. A count only.
 */
export async function eraseListEntries(ctx: TenantContext, by: { personId: string } | { companyId: string }, opts: { db?: FirestoreLike } = {}): Promise<number> {
  const field = "personId" in by ? "personId" : "companyId";
  const value = "personId" in by ? by.personId : by.companyId;
  if (!value) throw new TenantValidationError("eraseListEntries needs an id");
  const store = regionalStoreFor(ctx, opts.db);
  let deleted = 0;
  for (;;) {
    const snap = await store.collection(LIST_ENTRIES).where(TENANT_FIELD, "==", ctx.tenantId).where(field, "==", value).limit(400).get();
    if (!snap.docs.length) return deleted;
    await store.runTransaction(async (txn) => {
      const refs = snap.docs.map((d) => store.collection(LIST_ENTRIES).doc(d.id));
      const snaps = await Promise.all(refs.map((ref) => txn.get(ref)));
      snaps.forEach((s, i) => {
        if (!s.exists) return;
        if ((s.data() ?? {})[TENANT_FIELD] !== ctx.tenantId) throw new TenantIsolationError(`${LIST_ENTRIES}/${refs[i]!.id} belongs to another tenant`);
        txn.delete(refs[i]!);
      });
    });
    deleted += snap.docs.length;
    if (snap.docs.length < 400) return deleted;
  }
}

// --- Counting ----------------------------------------------------------------------------------

/**
 * How many entries have sat in one stage since before `before` (14 days, the stale count): a
 * count() ordered newest in stage first, so it reads the board's own index, (tenantId, listId,
 * stage, stageAt DESC), in its own direction. A read only.
 */
export async function countStaleEntries(ctx: TenantContext, input: { listId: string; stage: string; before: string }, opts: { db?: FirestoreLike } = {}): Promise<number> {
  if (!isListId(input.listId)) return 0;
  const store = regionalStoreFor(ctx, opts.db);
  const snap = await store
    .collection(LIST_ENTRIES)
    .where(TENANT_FIELD, "==", ctx.tenantId)
    .where("listId", "==", input.listId)
    .where("stage", "==", input.stage)
    .where("stageAt", "<", input.before)
    .orderBy("stageAt", "desc")
    .count()
    .get();
  return snap.data().count;
}
