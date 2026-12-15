import { z } from "zod";
import { currentMembers } from "@/lib/audience/fields";
import { deterministicListEntryId } from "@/lib/crm/identifiers";
import { currencyFor } from "@/lib/raise/pipeline/presets";
import { teamMemberNames } from "@/lib/team/names";
import {
  addListEntries,
  forTenant,
  getTenantById,
  isRateLimited,
  moveListEntry,
  removeListEntry,
  setListEntryValues,
  undoListEntryRemoval,
  type RateLimitConfig,
  type TenantContext,
} from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { UsageDeps } from "@/lib/plans/usage";
import type { Tenant } from "@/lib/types/tenant";
import { isListEntryId, isListId, isRecordIdFor, LIST_LIMITS, LIST_TEMPLATE_KEYS, type ListDefinition, type ListEntry } from "@/lib/types/list";
import { FIELD_ID, OPTION_ID, RECORD_FIELD_OBJECTS, type RecordFieldObject } from "@/lib/types/recordField";
import { roomForAList } from "./allowance";
import { archiveList, changeList, createList, LIST_DEFINITION_STATUS, readableList, readableLists, restoreList, type ListSaveResult } from "./definitions";
import { countsForLists, decodeCursor, entriesOfRecord, FIND_READ, findRecords, listCounts, readBoard, readTable, recordLabels, rowsOf, stagePage, type TableQuery } from "./read";

/** People or companies Add's Find shows. */
const FIND_SHOWN = 20;
import { ListSourceSchema, resolveSource } from "./sources";
import { closeListDraft, closeListDraftWithShortlist, dismissListDraft, readListDraft } from "./drafts";
import { SHORTLIST_WORDS } from "@/lib/raise/shortlist/words";
import { addFromCard, decideMove, dismissCard, moveSuggestionsFor, openAddCardsFor, readAddCard } from "./proposals";
import { isAtRateLimit } from "@/lib/tenant/rateLimit";
import { isListsVizzyEnabled } from "./flags";
import { LIST_ERRORS } from "./words";

/**
 * The lists routes' work (piece E, LISTS_ENABLED), after listsAdmin (the switch, same origin, a
 * session). The team reads tables and boards; admins make lists, change settings, and add, move and
 * remove entries (decision 4). Every read and write is for the brand in the session: a list id is
 * looked up among this brand's lists, so another brand's answers 404.
 *
 * Rate limits: reads 30 a minute per member; moves (and value changes and removals) 30 a minute and
 * 600 an hour per member; adds 20 a minute and 200 an hour per member, and 2,000 entries an hour per
 * brand (counted in hundreds); settings saves 30 an hour per brand. The plan's lists allowance is
 * checked before making a list or bringing one back, and nowhere else.
 */

export type ApiResult = { status: number; body: unknown };

export const LIMITS = {
  reads: { prefix: "lists_read_member", burstLimit: 30, hourlyLimit: 1800 },
  moves: { prefix: "lists_move_member", burstLimit: 30, hourlyLimit: 600 },
  adds: { prefix: "lists_add_member", burstLimit: 20, hourlyLimit: 200 },
  /** One unit is 100 entries: 20 an hour is 2,000 entries an hour per brand. */
  addedBrand: { prefix: "lists_add_brand", burstLimit: 20, hourlyLimit: 20 },
  saves: { prefix: "lists_saves_brand", burstLimit: 30, hourlyLimit: 30 },
} as const satisfies Record<string, RateLimitConfig>;

export interface ListsDeps {
  db?: FirestoreLike;
  usage?: UsageDeps;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  now?: () => Date;
}

const memberKey = (ctx: TenantContext) => `user:${ctx.tenantId}:${ctx.userId ?? "anon"}`;
const brandKey = (ctx: TenantContext) => `tenant:${ctx.tenantId}`;
const bad = (error = "invalid_input"): ApiResult => ({ status: 400, body: { error } });
const LIMITED: ApiResult = { status: 429, body: { error: "rate_limited" } };
const NOT_FOUND: ApiResult = { status: 404, body: { error: "not_found" } };
const FORBIDDEN: ApiResult = { status: 403, body: { error: "forbidden" } };
const isAdmin = (ctx: TenantContext) => ctx.role === "admin" && !!ctx.userId && !ctx.userId.includes("@");
const by = (ctx: TenantContext) => ({ type: "member" as const, id: ctx.userId ?? null });

async function limited(checks: Array<[string, RateLimitConfig]>, db?: FirestoreLike): Promise<boolean> {
  for (const [subject, config] of checks) if (await isRateLimited(subject, config, { db })) return true;
  return false;
}

/** The brand's team now, by name, for team member fields: only the brand's own team. */
async function team(ctx: TenantContext, db?: FirestoreLike): Promise<Array<{ id: string; name: string }>> {
  const members = await forTenant(ctx, db).members.find({ limit: 200 }).catch(() => []);
  const names = await teamMemberNames(ctx, members.map((m) => m.userId), { db });
  return Object.entries(names)
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The plan's notice once a save found the brand at its lists in use (a save at the same moment took the room). */
async function atLimit(ctx: TenantContext, deps: ListsDeps): Promise<ApiResult> {
  const room = await roomForAList(ctx, deps.usage).catch(() => null);
  return { status: 409, body: { error: "lists_limit", message: room && !room.ok ? room.message : LIST_ERRORS.lists_limit, used: room?.used ?? null, limit: room?.limit ?? null } };
}

function saved(r: ListSaveResult): ApiResult {
  if (r.ok) return { status: 200, body: { list: r.list, message: r.message } };
  return { status: LIST_DEFINITION_STATUS[r.error], body: { error: r.error === "admins_only" ? "forbidden" : r.error } };
}

// --- The index ---------------------------------------------------------------------------------

/** Lists: each list in use with its counts per stage and stale counts, the archived ones, and the plan's room. */
export async function listIndexRequest(ctx: TenantContext, deps: ListsDeps = {}): Promise<ApiResult> {
  if (await limited([[memberKey(ctx), LIMITS.reads]], deps.db)) return LIMITED;
  const all = await readableLists(ctx, { archived: true }, deps.db);
  const live = all.filter((l) => !l.archivedAt);
  const counts = await countsForLists(ctx, live, { now: deps.now?.(), db: deps.db });
  const room = isAdmin(ctx) ? await roomForAList(ctx, deps.usage).catch(() => null) : null;
  return {
    status: 200,
    body: {
      lists: live.map((l, i) => ({ id: l.key, name: l.label, object: l.object, description: l.description, version: l.version, ...counts[i]! })),
      archived: all.filter((l) => !!l.archivedAt).map((l) => ({ id: l.key, name: l.label, object: l.object, version: l.version })),
      canChange: isAdmin(ctx),
      room: room ? (room.ok ? { ok: true, used: room.used, limit: room.limit } : { ok: false, used: room.used, limit: room.limit, plan: room.plan, message: room.message }) : null,
    },
  };
}

const CreateBody = z
  .object({
    template: z.enum(LIST_TEMPLATE_KEYS),
    name: z.string().max(200).optional(),
    description: z.string().max(1000).nullable().optional(),
    object: z.enum(RECORD_FIELD_OBJECTS).optional(),
    stages: z.array(z.unknown()).max(LIST_LIMITS.totalStages).optional(),
    fields: z.array(z.unknown()).max(LIST_LIMITS.totalFields).optional(),
    /** The Vizzy draft this form came from: closed once the list is made. */
    draftId: z.string().max(64).optional(),
  })
  .strict();

/** Make a list (admins), after the plan's allowance: at its limit, 409 lists_limit with the notice. */
export async function createListRequest(ctx: TenantContext, raw: unknown, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isAdmin(ctx)) return FORBIDDEN;
  const body = CreateBody.safeParse(raw);
  if (!body.success) return bad();
  if (await limited([[brandKey(ctx), LIMITS.saves]], deps.db)) return LIMITED;
  const room = await roomForAList(ctx, deps.usage);
  if (!room.ok) return { status: 409, body: { error: "lists_limit", message: room.message, used: room.used, limit: room.limit } };
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const r = await createList(
    ctx,
    {
      template: body.data.template,
      label: body.data.name,
      description: body.data.description ?? null,
      object: body.data.object ?? null,
      currency: currencyFor(tenant?.timeZone ?? null),
      stages: body.data.stages,
      fields: body.data.fields,
      nowIso: deps.now?.().toISOString(),
      maxInUse: room.limit,
    },
    deps.db,
  );
  if (!r.ok && r.error === "lists_limit") return atLimit(ctx, deps);
  if (r.ok && body.data.draftId) {
    // A shortlist's draft (investors that fit) says whether its card followed, in the save's message,
    // and names the card (`addCard`) so the form opens the new list with its Add box.
    const closed = await closeListDraftWithShortlist(ctx, body.data.draftId, r.list.key, { db: deps.db }).catch(() => ({ closed: false, notice: SHORTLIST_WORDS.notAdded, cardId: null }));
    // No card (nobody left at those firms, or the Raise kit went): `notice` alone, for the form to show before it opens the list.
    if (closed.notice) return { status: 200, body: { list: r.list, message: `${r.message} ${closed.notice}`, ...(closed.cardId ? { addCard: closed.cardId } : { notice: closed.notice }) } };
  }
  return saved(r);
}

// --- One list ----------------------------------------------------------------------------------

/**
 * One list: its definition, its counts and the team (for team member fields). Another brand's list
 * is 404. For admins, with LISTS_VIZZY_ENABLED, `waiting` is Vizzy's open add cards for this list
 * (counts and the stage only), so the list itself offers them without a trip to Review.
 */
export async function getListRequest(ctx: TenantContext, listId: string, deps: ListsDeps = {}): Promise<ApiResult> {
  if (await limited([[memberKey(ctx), LIMITS.reads]], deps.db)) return LIMITED;
  const list = await readableList(ctx, listId, deps.db);
  if (!list) return NOT_FOUND;
  const vizzy = isAdmin(ctx) && isListsVizzyEnabled() && !list.archivedAt;
  const nowMs = deps.now?.().getTime();
  const [counts, people, waiting] = await Promise.all([
    listCounts(ctx, list, { now: deps.now?.(), db: deps.db }),
    team(ctx, deps.db),
    vizzy ? openAddCardsFor(ctx, list, { db: deps.db, nowMs }).catch(() => []) : Promise.resolve(null),
  ]);
  return { status: 200, body: { list, counts, team: people, canChange: isAdmin(ctx), ...(waiting ? { waiting } : {}) } };
}

const ChangeBody = z
  .object({
    version: z.number().int().min(1),
    name: z.string().max(200).optional(),
    description: z.string().max(1000).nullable().optional(),
    stages: z.array(z.unknown()).max(LIST_LIMITS.totalStages).optional(),
    fields: z.array(z.unknown()).max(LIST_LIMITS.totalFields).optional(),
    archived: z.boolean().optional(),
    object: z.unknown().optional(),
    draftId: z.string().max(64).optional(),
  })
  .strict();

/**
 * Change a list's settings from the version it was opened at (admins): name, purpose, stages and
 * fields; `archived: true` archives it, `archived: false` brings it back (after the plan's allowance).
 */
export async function changeListRequest(ctx: TenantContext, listId: string, raw: unknown, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isAdmin(ctx)) return FORBIDDEN;
  if (!isListId(listId)) return NOT_FOUND;
  const body = ChangeBody.safeParse(raw);
  if (!body.success) return bad();
  if (await limited([[brandKey(ctx), LIMITS.saves]], deps.db)) return LIMITED;
  const nowIso = deps.now?.().toISOString();
  const d = body.data;
  if (d.archived === true) return saved(await archiveList(ctx, listId, { version: d.version, nowIso }, deps.db));
  if (d.archived === false) {
    const list = await readableList(ctx, listId, deps.db);
    if (!list) return NOT_FOUND;
    let maxInUse: number | null = null;
    if (list.archivedAt) {
      const room = await roomForAList(ctx, deps.usage);
      if (!room.ok) return { status: 409, body: { error: "lists_limit", message: room.message, used: room.used, limit: room.limit } };
      maxInUse = room.limit;
    }
    const r = await restoreList(ctx, listId, { nowIso, maxInUse }, deps.db);
    return !r.ok && r.error === "lists_limit" ? atLimit(ctx, deps) : saved(r);
  }
  if (d.object !== undefined) return { status: 400, body: { error: "object_fixed" } };
  const r = await changeList(ctx, listId, { version: d.version, label: d.name, description: d.description, stages: d.stages, fields: d.fields, nowIso }, deps.db);
  if (r.ok && d.draftId) await closeListDraft(ctx, d.draftId, r.list.key, { db: deps.db }).catch(() => false);
  return saved(r);
}

// --- The board and the table ---------------------------------------------------------------

/** The board: a column per stage with its count and 50 newest in stage; with `stage` and `cursor`, that column's next page. */
export async function boardRequest(ctx: TenantContext, listId: string, query: { stage?: string | null; cursor?: string | null }, deps: ListsDeps = {}): Promise<ApiResult> {
  if (await limited([[memberKey(ctx), LIMITS.reads]], deps.db)) return LIMITED;
  const list = await readableList(ctx, listId, deps.db);
  if (!list) return NOT_FOUND;
  if (query.stage) {
    if (!OPTION_ID.test(query.stage)) return bad();
    const cursor = decodeCursor(query.cursor);
    if (query.cursor && !cursor) return bad("invalid_cursor");
    return { status: 200, body: await stagePage(ctx, list, query.stage, cursor, deps.db) };
  }
  const board = await readBoard(ctx, list, { now: deps.now?.(), db: deps.db });
  return { status: 200, body: { list, ...board, canMove: isAdmin(ctx), today: (deps.now?.() ?? new Date()).toISOString().slice(0, 10) } };
}

const SortSchema = z.union([z.enum(["stage", "in_stage", "added"]), z.string().regex(FIELD_ID)]);

/** A page of the table, as readTable reads it. */
export async function tableRequest(
  ctx: TenantContext,
  listId: string,
  query: { stage?: string | null; sort?: string | null; dir?: string | null; field?: string | null; value?: string | null; q?: string | null; cursor?: string | null },
  deps: ListsDeps = {},
): Promise<ApiResult> {
  if (await limited([[memberKey(ctx), LIMITS.reads]], deps.db)) return LIMITED;
  const list = await readableList(ctx, listId, deps.db);
  if (!list) return NOT_FOUND;
  if (query.stage && !OPTION_ID.test(query.stage)) return bad();
  let sort: TableQuery["sort"] = null;
  if (query.sort) {
    const s = SortSchema.safeParse(query.sort);
    if (!s.success) return bad();
    sort = s.data.startsWith("fld_") ? { by: "field", fieldId: s.data } : { by: s.data as "stage" | "in_stage" | "added" };
  }
  const filter = query.field && query.value && FIELD_ID.test(query.field) && OPTION_ID.test(query.value) ? { fieldId: query.field, value: query.value } : null;
  if (query.cursor && !decodeCursor(query.cursor)) return bad("invalid_cursor");
  const page = await readTable(ctx, list, { stage: query.stage ?? null, sort, dir: query.dir === "asc" ? "asc" : "desc", filter, q: query.q ? query.q.slice(0, 200) : null, cursor: query.cursor ?? null }, deps.db);
  return { status: 200, body: page };
}

// --- Adding ------------------------------------------------------------------------------------

const AddBody = z
  .object({
    recordIds: z.array(z.string().max(80)).min(1).max(LIST_LIMITS.addIds).optional(),
    source: ListSourceSchema.optional(),
    stage: z.string().regex(OPTION_ID).nullable().optional(),
  })
  .strict()
  .refine((b) => (b.recordIds ? 1 : 0) + (b.source ? 1 : 0) === 1, { message: "record_ids_or_source" });

/** Whether the brand has used its 2,000 entries this hour, without spending any. */
async function brandEntriesFull(ctx: TenantContext, db?: FirestoreLike): Promise<boolean> {
  return isAtRateLimit(brandKey(ctx), LIMITS.addedBrand, { db });
}

/**
 * Spend the brand's hourly entries on what an add really added, one unit a 100 rounded up: never on
 * a refused add, someone already in the list, or an id that isn't a record of this brand.
 */
async function spendBrandEntries(ctx: TenantContext, added: number, db?: FirestoreLike): Promise<void> {
  for (let i = 0; i < Math.ceil(added / 100); i++) await isRateLimited(brandKey(ctx), LIMITS.addedBrand, { db });
}

/**
 * Add to a list (admins): up to 50 records by id, or a source resolved on the server (a team view,
 * a group, an idea's sign-ups or another list's stage) of up to 2,000. Joining a list never adds
 * consent and starts no email. Never checks the plan's allowance: adds never stop at a limit.
 */
export async function addEntriesRequest(ctx: TenantContext, listId: string, raw: unknown, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isAdmin(ctx)) return FORBIDDEN;
  const body = AddBody.safeParse(raw);
  if (!body.success) return bad();
  if (await limited([[memberKey(ctx), LIMITS.adds]], deps.db)) return LIMITED;
  const list = await readableList(ctx, listId, deps.db);
  if (!list) return NOT_FOUND;
  if (list.archivedAt) return { status: 409, body: { error: "archived_list" } };
  let ids: string[];
  let how: ListEntry["how"] = "hand";
  let capped = false;
  if (body.data.source) {
    const r = await resolveSource(ctx, list, body.data.source, deps.db);
    if (!r.ok) return { status: r.error === "views_busy" ? 429 : r.error === "wrong_object" ? 400 : 404, body: { error: r.error } };
    ids = r.ids;
    capped = r.capped;
    how = "view";
  } else ids = body.data.recordIds!.filter((id) => isRecordIdFor(list.object, id));
  if (!ids.length) return { status: 200, body: { added: 0, already: 0, missing: (body.data.recordIds ?? []).length, capped } };
  if (await brandEntriesFull(ctx, deps.db)) return LIMITED;
  const r = await addListEntries(ctx, { listId: list.key, recordIds: ids, stage: body.data.stage ?? null, by: by(ctx), how, nowIso: deps.now?.().toISOString() }, { db: deps.db });
  if (!r.ok) return { status: r.error === "list_not_found" ? 404 : r.error === "archived_list" ? 409 : 400, body: { error: r.error } };
  await spendBrandEntries(ctx, r.added, deps.db);
  return { status: 200, body: { added: r.added, already: r.already, missing: r.missing + ((body.data.recordIds ?? []).length - ids.length), capped } };
}

/** Find people or companies by name to add: up to 20, each saying whether they are already in this list. */
export async function findCandidatesRequest(ctx: TenantContext, listId: string, q: string, deps: ListsDeps = {}): Promise<ApiResult> {
  if (await limited([[memberKey(ctx), LIMITS.reads]], deps.db)) return LIMITED;
  const list = await readableList(ctx, listId, deps.db);
  if (!list) return NOT_FOUND;
  const found = await findRecords(ctx, list.object, q, FIND_READ, deps.db);
  if (!found) return { status: 200, body: { candidates: [] } };
  const repo = forTenant(ctx, deps.db);
  const ids = found.slice(0, FIND_SHOWN).map((m) => m.id);
  const [labels, inList] = await Promise.all([
    recordLabels(ctx, list.object, ids, deps.db),
    Promise.all(ids.map((id) => repo.listEntries.getById(deterministicListEntryId(ctx.tenantId, list.key, id)))),
  ]);
  return {
    status: 200,
    body: { candidates: ids.flatMap((id, i) => (labels.get(id) ? [{ recordId: id, ...labels.get(id)!, alreadyIn: !!inList[i] }] : [])) },
  };
}

// --- One entry ---------------------------------------------------------------------------------

const EntryBody = z.union([
  z.object({ stage: z.string().regex(OPTION_ID), expect: z.string().regex(OPTION_ID).nullable() }).strict(),
  z.object({ values: z.record(z.string().regex(FIELD_ID), z.unknown()), expect: z.record(z.string().regex(FIELD_ID), z.unknown()).optional() }).strict(),
]);

const ENTRY_STATUS: Record<string, number> = {
  list_not_found: 404,
  entry_not_found: 404,
  archived_list: 409,
  archived_stage: 409,
  unknown_stage: 400,
  unknown_field: 400,
  archived_field: 409,
  invalid_value: 400,
  entry_too_large: 400,
  stale: 409,
};

/** Move an entry from the stage the screen showed (a stale one answers 409 and nothing is written), or set its values (admins). */
export async function changeEntryRequest(ctx: TenantContext, listId: string, entryId: string, raw: unknown, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isAdmin(ctx)) return FORBIDDEN;
  if (!isListEntryId(entryId)) return NOT_FOUND;
  const body = EntryBody.safeParse(raw);
  if (!body.success) return bad();
  if (await limited([[memberKey(ctx), LIMITS.moves]], deps.db)) return LIMITED;
  const list = await readableList(ctx, listId, deps.db);
  if (!list) return NOT_FOUND;
  const nowIso = deps.now?.().toISOString();
  if ("stage" in body.data) {
    const r = await moveListEntry(ctx, { listId: list.key, entryId, to: body.data.stage, expect: body.data.expect, by: by(ctx), nowIso }, { db: deps.db });
    if (!r.ok) return { status: ENTRY_STATUS[r.error] ?? 409, body: { error: r.error } };
    return { status: 200, body: { entry: (await rowsOf(ctx, list, [r.entry], deps.db))[0], outcome: r.outcome } };
  }
  const candidates = Object.values(body.data.values).filter((v): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v));
  const members = candidates.length ? await currentMembers(ctx, candidates, deps.db) : new Set<string>();
  const r = await setListEntryValues(ctx, { listId: list.key, entryId, changes: body.data.values, expect: body.data.expect, by: by(ctx), members, nowIso }, { db: deps.db });
  if (!r.ok) return { status: ENTRY_STATUS[r.error] ?? 409, body: { error: r.error, ...(r.fieldId ? { fieldId: r.fieldId } : {}) } };
  return { status: 200, body: { entry: (await rowsOf(ctx, list, [r.entry], deps.db))[0], changed: r.changed } };
}

/** Take an entry out of the list (admins): it can be put back with Undo, by the removal's id. */
export async function removeEntryRequest(ctx: TenantContext, listId: string, entryId: string, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isAdmin(ctx)) return FORBIDDEN;
  if (!isListEntryId(entryId)) return NOT_FOUND;
  if (await limited([[memberKey(ctx), LIMITS.moves]], deps.db)) return LIMITED;
  const list = await readableList(ctx, listId, deps.db);
  if (!list) return NOT_FOUND;
  const r = await removeListEntry(ctx, { listId: list.key, entryId, by: by(ctx), nowIso: deps.now?.().toISOString() }, { db: deps.db });
  if (!r.ok) return { status: ENTRY_STATUS[r.error] ?? 409, body: { error: r.error } };
  return { status: 200, body: { removed: true, undo: r.event?.id ?? null } };
}

const UndoBody = z.object({ undo: z.string().regex(/^ev_[0-9a-f]{40}$/) }).strict();

/** Undo a removal (admins), by its record.list_removed row: the entry comes back as it was. */
export async function undoRemovalRequest(ctx: TenantContext, listId: string, entryId: string, raw: unknown, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isAdmin(ctx)) return FORBIDDEN;
  if (!isListEntryId(entryId)) return NOT_FOUND;
  const body = UndoBody.safeParse(raw);
  if (!body.success) return bad();
  if (await limited([[memberKey(ctx), LIMITS.moves]], deps.db)) return LIMITED;
  const list = await readableList(ctx, listId, deps.db);
  if (!list) return NOT_FOUND;
  const removal = await forTenant(ctx, deps.db).ontologyEvents.getById(body.data.undo);
  if (!removal || removal.refs?.listId !== list.key || removal.refs?.entryId !== entryId) return NOT_FOUND;
  const r = await undoListEntryRemoval(ctx, { removal, by: by(ctx), nowIso: deps.now?.().toISOString() }, { db: deps.db });
  if (!r.ok) return { status: r.error === "entry_exists" ? 409 : 404, body: { error: r.error } };
  return { status: 200, body: { entry: (await rowsOf(ctx, list, [r.entry], deps.db))[0] } };
}

/** The most events one entry's history reads from its record's history. */
const HISTORY_READ = 300;

/** An entry's moves and changes in this list, newest first, from its record's own history. */
export async function entryHistoryRequest(ctx: TenantContext, listId: string, entryId: string, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isListEntryId(entryId)) return NOT_FOUND;
  if (await limited([[memberKey(ctx), LIMITS.reads]], deps.db)) return LIMITED;
  const list = await readableList(ctx, listId, deps.db);
  if (!list) return NOT_FOUND;
  const entry = await forTenant(ctx, deps.db).listEntries.getById(entryId);
  if (!entry || entry.listId !== list.key) return NOT_FOUND;
  const rows = await entryEvents(ctx, list, entry, deps.db);
  const names = await teamMemberNames(ctx, rows.flatMap((e) => (e.actor.type === "member" && e.actor.id ? [e.actor.id] : [])), { db: deps.db });
  return {
    status: 200,
    body: {
      events: rows.map((e) => ({
        at: e.at,
        kind: e.kind,
        fieldId: e.fieldId,
        before: (e.properties as { before?: unknown }).before ?? null,
        after: (e.properties as { after?: unknown; stage?: unknown }).after ?? (e.properties as { stage?: unknown }).stage ?? null,
        by: e.actor.type === "member" ? (e.actor.id ? (names[e.actor.id] ?? "Former team member") : null) : e.actor.type === "agent" ? "Vizzy" : null,
      })),
    },
  };
}

/** One entry's rows in this list: its record's history by subject, newest first, kept to this list and entry. */
export async function entryEvents(ctx: TenantContext, list: ListDefinition, entry: Pick<ListEntry, "id" | "recordId" | "object">, db?: FirestoreLike) {
  const rows = await forTenant(ctx, db).ontologyEvents.find({
    where: [["subjectKey", "==", `${entry.object}:${entry.recordId}`]],
    orderBy: [["at", "desc"]],
    limit: HISTORY_READ,
  });
  return rows.filter((e) => e.refs?.listId === list.key && e.refs?.entryId === entry.id);
}

// --- A record's lists --------------------------------------------------------------------------

/** In lists on a person's page or a company's: each list with its stage, when it entered it, and its values. */
export async function recordListsRequest(ctx: TenantContext, object: RecordFieldObject, recordId: string, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isRecordIdFor(object, recordId)) return NOT_FOUND;
  if (await limited([[memberKey(ctx), LIMITS.reads]], deps.db)) return LIMITED;
  // Archived lists too: they are still in them, shown marked archived and read only.
  const all = await readableLists(ctx, { archived: true }, deps.db);
  const lists = all.filter((l) => !l.archivedAt);
  const rows = await entriesOfRecord(ctx, object === "person" ? { personId: recordId } : { companyId: recordId }, all, deps.db, { archived: true });
  const [people, suggestions] = await Promise.all([
    team(ctx, deps.db),
    // Vizzy's suggested moves for this person (LISTS_VIZZY_ENABLED): open ones, and confirmed ones to undo.
    object === "person" && isListsVizzyEnabled() ? moveSuggestionsFor(ctx, recordId, { db: deps.db, nowMs: deps.now?.().getTime() }) : Promise.resolve([]),
  ]);
  return {
    status: 200,
    body: {
      suggestions,
      entries: rows.map(({ entry, list }) => ({
        entryId: entry.id,
        list: { id: list.key, name: list.label, version: list.version, stages: list.stage.options, fields: list.fields },
        stage: entry.stage,
        stageAt: entry.stageAt,
        addedAt: entry.addedAt,
        values: entry.values ?? {},
        archived: !!list.archivedAt,
      })),
      // The lists of this kind it could join, for Add to a list.
      lists: lists.filter((l) => l.object === object && !rows.some((r) => r.list.key === l.key)).map((l) => ({ id: l.key, name: l.label, stages: l.stage.options.filter((s) => !s.archivedAt) })),
      team: people,
      canChange: isAdmin(ctx),
    },
  };
}

// --- Vizzy's drafts, cards and suggestions (LISTS_VIZZY_ENABLED) ---------------------------------

const VIZZY_OFF: ApiResult = { status: 404, body: { error: "not_found" } };

/** A list draft Vizzy filled in, as New list or List settings opens it (admins). */
export async function readDraftRequest(ctx: TenantContext, id: string, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isListsVizzyEnabled()) return VIZZY_OFF;
  if (!isAdmin(ctx)) return FORBIDDEN;
  const draft = await readListDraft(ctx, id, { db: deps.db, nowMs: deps.now?.().getTime() });
  return draft ? { status: 200, body: { draft } } : { status: 404, body: { error: "draft_gone" } };
}

/** Dismiss a list draft (admins): nothing is made, and what it held is cleared. */
export async function dismissDraftRequest(ctx: TenantContext, id: string, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isListsVizzyEnabled()) return VIZZY_OFF;
  if (!isAdmin(ctx)) return FORBIDDEN;
  return (await dismissListDraft(ctx, id, { db: deps.db, nowMs: deps.now?.().getTime() })) ? { status: 200, body: { dismissed: true } } : { status: 404, body: { error: "draft_gone" } };
}

/** An add card waiting in Review (admins): the list, the stage, how many, and where they are from. */
export async function readCardRequest(ctx: TenantContext, id: string, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isListsVizzyEnabled()) return VIZZY_OFF;
  if (!isAdmin(ctx)) return FORBIDDEN;
  // The admin who opens it sees who a card about one person adds, read now.
  const card = await readAddCard(ctx, id, { db: deps.db, nowMs: deps.now?.().getTime(), named: true });
  return card ? { status: 200, body: { card: card.view } } : { status: 404, body: { error: "card_gone" } };
}

const CardBody = z.object({ action: z.enum(["add", "dismiss"]), rev: z.number().int().min(1) }).strict();

/**
 * What a card's refusal answers: gone 404; changed meanwhile, its stage no longer in use or a list of
 * the other kind 409; team views busy 429; a list, view or group it named that isn't there 404.
 */
export function cardErrorStatus(error: string): number {
  if (error === "views_busy") return 429;
  if (error === "changed" || error === "stage_gone" || error === "wrong_object" || error === "nothing_to_add") return 409;
  return 404;
}

/** Add a card's people now, found again from its reference, or dismiss it (admins). Never adds consent. */
export async function decideCardRequest(ctx: TenantContext, id: string, raw: unknown, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isListsVizzyEnabled()) return VIZZY_OFF;
  if (!isAdmin(ctx)) return FORBIDDEN;
  const body = CardBody.safeParse(raw);
  if (!body.success) return bad();
  if (await limited([[memberKey(ctx), LIMITS.adds]], deps.db)) return LIMITED;
  const opts = { db: deps.db, nowMs: deps.now?.().getTime() };
  if (body.data.action === "dismiss") {
    const r = await dismissCard(ctx, id, body.data.rev, opts);
    return r.ok ? { status: 200, body: r } : { status: cardErrorStatus(r.error), body: { error: r.error } };
  }
  if (await brandEntriesFull(ctx, deps.db)) return LIMITED;
  const r = await addFromCard(ctx, id, body.data.rev, opts);
  if (r.ok && "added" in r) await spendBrandEntries(ctx, r.added, deps.db);
  return r.ok ? { status: 200, body: r } : { status: cardErrorStatus(r.error), body: { error: r.error } };
}

const MoveBody = z.object({ decision: z.enum(["confirm", "dismiss", "undo"]), rev: z.number().int().min(1) }).strict();

/** Confirm, dismiss or undo a move Vizzy suggested on a person's page (admins). */
export async function decideMoveRequest(ctx: TenantContext, id: string, raw: unknown, deps: ListsDeps = {}): Promise<ApiResult> {
  if (!isListsVizzyEnabled()) return VIZZY_OFF;
  if (!isAdmin(ctx)) return FORBIDDEN;
  const body = MoveBody.safeParse(raw);
  if (!body.success) return bad();
  if (await limited([[memberKey(ctx), LIMITS.moves]], deps.db)) return LIMITED;
  const r = await decideMove(ctx, id, body.data.decision, body.data.rev, { db: deps.db, nowMs: deps.now?.().getTime() });
  return r.ok ? { status: 200, body: { ok: true } } : { status: r.error === "card_gone" ? 404 : 409, body: { error: r.error } };
}
