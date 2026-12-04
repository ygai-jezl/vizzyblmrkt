import { countStaleEntries, forgetEntriesOfGoneRecords, forTenant, type TenantContext, type WhereClause } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { deterministicListEntryId } from "@/lib/crm/identifiers";
import { matchesSearch, searchPlan } from "@/lib/crm/searchTokens";
import { isFieldId, sameFieldValue, type FieldValue, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";
import { LIST_LIMITS, liveStages, type ListDefinition, type ListEntry, type ListStage } from "@/lib/types/list";
import { STALE_DAYS, staysOpen, type StageRole } from "./stages";

/**
 * Reading lists for the screens, Vizzy and API v2 (piece E). Every read goes through
 * forTenant(ctx).listEntries and an index firestore.indexes.json has (src/lib/lists/indexes.test.ts):
 *
 * - counts: a `count()` per list, per stage and per stage's stale entries (stageAt before 14 days
 *   ago). The first two are equality only; the stale count is a range on stageAt after the
 *   equalities, ordered newest in stage first, (tenantId, listId, stage, stageAt DESC)
 *   (countStaleEntries in src/lib/tenant/listEntries.ts).
 * - a board column and its next page: (tenantId, listId, stage, stageAt DESC);
 * - the table's pages and Add all from another list's stage: (tenantId, listId, addedAt DESC);
 * - a sorted or filtered table: the 2,000 newest entries by addedAt, sorted in memory (decision 13).
 *
 * Names are read by id when shown and never copied onto entries.
 */

const DAY_MS = 86_400_000;

/** At most this many counts run at once. */
const COUNTS_AT_ONCE = 8;

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next;
        next += 1;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

/** The moment before which an entry has sat in its stage 14 days or more. */
export function staleBefore(now: Date): string {
  return new Date(now.getTime() - STALE_DAYS * DAY_MS).toISOString();
}

export interface StageCount {
  id: string;
  label: string;
  role: StageRole;
  count: number;
  /** Entries in it for 14 days or more; null for a stage where cards end (won or out). */
  stale: number | null;
}

export interface ListCounts {
  total: number;
  stages: StageCount[];
  /** Entries in a stage no longer in use (archived since). */
  archivedStages: number;
  /** Stale entries across the stages still in play. */
  stale: number;
}

/** One list's counts: its total, each stage in use and its stale count, and those in archived stages. */
export async function listCounts(ctx: TenantContext, list: ListDefinition, opts: { now?: Date; db?: FirestoreLike } = {}): Promise<ListCounts> {
  const entries = forTenant(ctx, opts.db).listEntries;
  const ofList: WhereClause = ["listId", "==", list.key];
  const before = staleBefore(opts.now ?? new Date());
  const stages = liveStages(list);
  const [total, ...perStage] = await mapLimit<"total" | ListStage, { count: number; stale: number | null }>(["total", ...stages], COUNTS_AT_ONCE, async (s) => {
    if (s === "total") return { count: await entries.count([ofList]), stale: null };
    const inStage: WhereClause[] = [ofList, ["stage", "==", s.id]];
    const [count, stale] = await Promise.all([
      entries.count(inStage),
      staysOpen(s.role) ? countStaleEntries(ctx, { listId: list.key, stage: s.id, before }, { db: opts.db }) : Promise.resolve(null),
    ]);
    return { count, stale };
  });
  const rows = stages.map((s, i) => ({ id: s.id, label: s.label, role: s.role, count: perStage[i]!.count, stale: perStage[i]!.stale }));
  const inLive = rows.reduce((n, r) => n + r.count, 0);
  return { total: total!.count, stages: rows, archivedStages: Math.max(0, total!.count - inLive), stale: rows.reduce((n, r) => n + (r.stale ?? 0), 0) };
}

/** Every list's counts, a few at a time. */
export async function countsForLists(ctx: TenantContext, lists: readonly ListDefinition[], opts: { now?: Date; db?: FirestoreLike } = {}): Promise<ListCounts[]> {
  return mapLimit(lists, 3, (l) => listCounts(ctx, l, opts));
}

// --- Names -----------------------------------------------------------------------------------

/** What a row or card shows of its record: a name and a second line, read by id when shown. */
export interface RecordLabel {
  name: string | null;
  /** A person's address (or phone, or LinkedIn profile for someone kept by LinkedIn only) or a company's web address. */
  sub: string | null;
}

/** Records by id, read when shown, a few at a time; an id from another brand reads as nobody. */
export async function recordLabels(ctx: TenantContext, object: RecordFieldObject, ids: readonly string[], db?: FirestoreLike): Promise<Map<string, RecordLabel | null>> {
  const repo = forTenant(ctx, db);
  const unique = [...new Set(ids)];
  const rows = await mapLimit(unique, 20, async (id) => {
    if (object === "person") {
      const c = await repo.contacts.getById(id).catch(() => null);
      if (!c) return [id, null] as const;
      const name = [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || null;
      return [id, { name, sub: c.email ?? c.phone ?? c.linkedin?.replace(/^https:\/\/www\./, "") ?? null }] as const;
    }
    const co = await repo.companies.getById(id).catch(() => null);
    return [id, co ? { name: co.name ?? null, sub: co.domain ?? null } : null] as const;
  });
  return new Map(rows);
}

// --- Rows ------------------------------------------------------------------------------------

/** One entry as a row or a card: its record's name and its own stage and values. */
export interface EntryRow {
  entryId: string;
  recordId: string;
  name: string | null;
  sub: string | null;
  /** The record is gone (deleted since): a board or table leaves the row out and deletes its entry. */
  gone: boolean;
  stage: string;
  stageAt: string;
  addedAt: string;
  how: ListEntry["how"];
  values: Record<string, FieldValue>;
}

/**
 * Entries as rows, with their records' names, in the order given. For a board or a table
 * (`shown`), rows whose record is gone are left out, and their entries are deleted once the record
 * is read again and really isn't there, so they don't linger.
 */
export async function rowsOf(ctx: TenantContext, list: ListDefinition, entries: readonly ListEntry[], db?: FirestoreLike, opts: { shown?: boolean } = {}): Promise<EntryRow[]> {
  const labels = await recordLabels(ctx, list.object, entries.map((e) => e.recordId), db);
  const rows = entries.map((e) => {
    const label = labels.get(e.recordId) ?? null;
    return {
      entryId: e.id,
      recordId: e.recordId,
      name: label?.name ?? null,
      sub: label?.sub ?? null,
      gone: !label,
      stage: e.stage,
      stageAt: e.stageAt,
      addedAt: e.addedAt,
      how: e.how,
      values: (e.values ?? {}) as Record<string, FieldValue>,
    };
  });
  if (!opts.shown) return rows;
  const gone = rows.filter((r) => r.gone).map((r) => r.recordId);
  if (gone.length) await forgetEntriesOfGoneRecords(ctx, list.object, gone, { db }).catch(() => 0);
  return rows.filter((r) => !r.gone);
}

// --- The board -------------------------------------------------------------------------------

export interface BoardColumnRead {
  /** A stage's id, or "archived" for the stages no longer in use. */
  id: string;
  label: string;
  role: StageRole | "archived";
  count: number;
  stale: number | null;
  rows: EntryRow[];
  /** The next page of this column: the last card's stageAt and id. */
  next: string | null;
}

/** A column's cursor: the last card's stageAt and id, as text. */
export function encodeCursor(at: string, id: string): string {
  return Buffer.from(JSON.stringify([at, id]), "utf8").toString("base64url");
}

export function decodeCursor(raw: string | null | undefined): [string, string] | null {
  if (!raw || raw.length > 400) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    return Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "string" && x.length <= 200) ? (v as [string, string]) : null;
  } catch {
    return null;
  }
}

/** One stage's newest cards, 50 at a time, from a cursor. */
export async function stagePage(ctx: TenantContext, list: ListDefinition, stageId: string, cursor: [string, string] | null, db?: FirestoreLike): Promise<{ rows: EntryRow[]; next: string | null }> {
  const page = await forTenant(ctx, db).listEntries.find({
    where: [
      ["listId", "==", list.key],
      ["stage", "==", stageId],
    ],
    // Ties (a bulk add moves many at one moment) break by id, which the index keeps in the same order.
    orderBy: [
      ["stageAt", "desc"],
      ["__name__", "desc"],
    ],
    limit: LIST_LIMITS.page + 1,
    ...(cursor ? { startAfter: cursor } : {}),
  });
  const shown = page.slice(0, LIST_LIMITS.page);
  const last = shown[shown.length - 1];
  return { rows: await rowsOf(ctx, list, shown, db, { shown: true }), next: page.length > LIST_LIMITS.page && last ? encodeCursor(last.stageAt, last.id) : null };
}

/**
 * The board: a column per stage in use with its count and its 50 newest in stage, and a trailing
 * No longer in use column while archived stages still hold entries (counted, its cards read from
 * the table's order).
 */
export async function readBoard(ctx: TenantContext, list: ListDefinition, opts: { now?: Date; db?: FirestoreLike } = {}): Promise<{ columns: BoardColumnRead[]; total: number; stale: number }> {
  const counts = await listCounts(ctx, list, opts);
  const columns: BoardColumnRead[] = await mapLimit(counts.stages, 5, async (s) => {
    const page = s.count ? await stagePage(ctx, list, s.id, null, opts.db) : { rows: [], next: null };
    return { id: s.id, label: s.label, role: s.role, count: s.count, stale: s.stale, rows: page.rows, next: page.next };
  });
  if (counts.archivedStages > 0) {
    const archived = new Set(list.stage.options.filter((s) => s.archivedAt).map((s) => s.id));
    const recent = await forTenant(ctx, opts.db).listEntries.find({ where: [["listId", "==", list.key]], orderBy: [["addedAt", "desc"]], limit: LIST_LIMITS.sortRead });
    const inArchived = recent.filter((e) => archived.has(e.stage) || !list.stage.options.some((s) => s.id === e.stage)).slice(0, LIST_LIMITS.page);
    columns.push({ id: "archived", label: "", role: "archived", count: counts.archivedStages, stale: null, rows: await rowsOf(ctx, list, inArchived, opts.db, { shown: true }), next: null });
  }
  return { columns, total: counts.total, stale: counts.stale };
}

// --- The table -------------------------------------------------------------------------------

/** A sort the table offers: the list's stage, time in stage, when added, or one of its own fields. */
export type TableSort = { by: "stage" | "in_stage" | "added" } | { by: "field"; fieldId: string };

export interface TableQuery {
  /** Only this stage, newest in it first (the board's own index). */
  stage?: string | null;
  sort?: TableSort | null;
  dir?: "asc" | "desc";
  /** Only entries whose option field holds this option. */
  filter?: { fieldId: string; value: string } | null;
  /** Find a name in this list, through People's or Companies' search words. */
  q?: string | null;
  cursor?: string | null;
}

export interface TablePage {
  rows: EntryRow[];
  next: string | null;
  /** Read the 2,000 newest and sorted or filtered them in memory: the screen says so. */
  sorted: boolean;
  /** Find looked through the first 200 matches in People or Companies. */
  found?: number;
}

function compareValues(field: RecordField | undefined, a: FieldValue | undefined, b: FieldValue | undefined): number {
  const empty = (v: FieldValue | undefined) => v === undefined || v === null || (Array.isArray(v) && !v.length);
  if (empty(a) && empty(b)) return 0;
  if (empty(a)) return 1;
  if (empty(b)) return -1;
  if (field && (field.type === "select" || field.type === "status")) {
    const order = (field.options ?? []).map((o) => o.id);
    return order.indexOf(String(a)) - order.indexOf(String(b));
  }
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(Array.isArray(a) ? a.join(",") : a).localeCompare(String(Array.isArray(b) ? b.join(",") : b));
}

/** The most records one Find reads before matching its words in memory. */
export const FIND_READ = 200;

/**
 * People or companies a Find box's text names, newest first: People's own search tokens, with text
 * of several words matched word by word (searchPlan), over at most `read` records. Null for no text.
 */
export async function findRecords(ctx: TenantContext, object: RecordFieldObject, q: string, read: number, db?: FirestoreLike): Promise<Array<{ id: string }> | null> {
  const plan = searchPlan(q.slice(0, 200));
  if (!plan) return null;
  const repo = forTenant(ctx, db);
  const rows =
    object === "person"
      ? await repo.contacts.findFields(["sortKey", "searchTokens"] as const, { where: [["searchTokens", "array-contains", plan.token]], orderBy: [["sortKey", "desc"]], limit: read })
      : await repo.companies.findFields(["updatedAt", "searchTokens"] as const, { where: [["searchTokens", "array-contains", plan.token]], orderBy: [["updatedAt", "desc"]], limit: read });
  return rows.filter((r) => matchesSearch((r as { searchTokens?: string[] }).searchTokens, plan)).map((r) => ({ id: r.id }));
}

/** Whether an entry's value holds the option a filter names. */
function holds(v: FieldValue | undefined, option: string): boolean {
  if (Array.isArray(v)) return v.includes(option);
  return v !== undefined && sameFieldValue(v, option);
}

/**
 * A page of the table: 50 by when they were added, newest first, through the index; a stage's own
 * page by newest in stage; with a sort or a field filter, the 2,000 newest sorted or filtered in
 * memory (and the screen says so); Find through People's or Companies' search words, keeping those
 * in this list.
 */
export async function readTable(ctx: TenantContext, list: ListDefinition, query: TableQuery, db?: FirestoreLike): Promise<TablePage> {
  const entries = forTenant(ctx, db).listEntries;
  if (query.q) {
    const matches = await findRecords(ctx, list.object, query.q, FIND_READ, db);
    if (!matches) return { rows: [], next: null, sorted: false, found: 0 };
    const found = await Promise.all(matches.map((m) => entries.getById(deterministicListEntryId(ctx.tenantId, list.key, m.id))));
    const inList = found.filter((e): e is ListEntry => !!e && e.listId === list.key).slice(0, LIST_LIMITS.page);
    return { rows: await rowsOf(ctx, list, inList, db, { shown: true }), next: null, sorted: false, found: matches.length };
  }
  const cursor = decodeCursor(query.cursor);
  const sort = query.sort ?? null;
  const filter = query.filter && isFieldId(query.filter.fieldId) ? query.filter : null;
  if (!sort && !filter) {
    if (query.stage) {
      const page = await stagePage(ctx, list, query.stage, cursor, db);
      return { ...page, sorted: false };
    }
    const page = await entries.find({
      where: [["listId", "==", list.key]],
      orderBy: [
        ["addedAt", "desc"],
        ["__name__", "desc"],
      ],
      limit: LIST_LIMITS.page + 1,
      ...(cursor ? { startAfter: cursor } : {}),
    });
    const shown = page.slice(0, LIST_LIMITS.page);
    const last = shown[shown.length - 1];
    return { rows: await rowsOf(ctx, list, shown, db, { shown: true }), next: page.length > LIST_LIMITS.page && last ? encodeCursor(last.addedAt, last.id) : null, sorted: false };
  }
  // Sorted or filtered: the 2,000 newest, in memory (decision 13).
  const where: WhereClause[] = [["listId", "==", list.key]];
  const recent = query.stage
    ? await entries.find({ where: [...where, ["stage", "==", query.stage]], orderBy: [["stageAt", "desc"]], limit: LIST_LIMITS.sortRead })
    : await entries.find({ where, orderBy: [["addedAt", "desc"]], limit: LIST_LIMITS.sortRead });
  let rows = filter ? recent.filter((e) => holds(e.values?.[filter.fieldId] as FieldValue | undefined, filter.value)) : recent;
  if (sort) {
    const dir = query.dir === "asc" ? 1 : -1;
    const stageOrder = new Map(list.stage.options.map((s, i) => [s.id, i]));
    const field = sort.by === "field" ? list.fields.find((f) => f.key === sort.fieldId) : undefined;
    rows = [...rows].sort((a, b) => {
      let c = 0;
      if (sort.by === "stage") c = (stageOrder.get(a.stage) ?? 99) - (stageOrder.get(b.stage) ?? 99);
      else if (sort.by === "in_stage") c = a.stageAt.localeCompare(b.stageAt) * -1;
      else if (sort.by === "added") c = a.addedAt.localeCompare(b.addedAt);
      else if (sort.by === "field") {
        const x = compareValues(field, a.values?.[sort.fieldId] as FieldValue | undefined, b.values?.[sort.fieldId] as FieldValue | undefined);
        // Empty values stay last whichever way it is sorted.
        const ea = a.values?.[sort.fieldId] === undefined;
        const eb = b.values?.[sort.fieldId] === undefined;
        if (ea !== eb) return ea ? 1 : -1;
        c = x;
      }
      return c * dir || b.addedAt.localeCompare(a.addedAt) || a.id.localeCompare(b.id);
    });
  }
  const offset = cursor && /^\d{1,5}$/.test(cursor[0]) ? Number(cursor[0]) : 0;
  const shown = rows.slice(offset, offset + LIST_LIMITS.page);
  const more = rows.length > offset + LIST_LIMITS.page;
  return { rows: await rowsOf(ctx, list, shown, db, { shown: true }), next: more ? encodeCursor(String(offset + LIST_LIMITS.page), "") : null, sorted: true };
}

// --- A record's lists ------------------------------------------------------------------------

/** The most lists one record's section reads. */
const RECORD_ENTRIES = 100;

/** A record's entries with their lists, for In lists on a person's page or a company's (archived lists left out). */
export async function entriesOfRecord(
  ctx: TenantContext,
  by: { personId: string } | { companyId: string },
  lists: readonly ListDefinition[],
  db?: FirestoreLike,
  opts: { archived?: boolean } = {},
): Promise<Array<{ entry: ListEntry; list: ListDefinition }>> {
  const where: WhereClause = "personId" in by ? ["personId", "==", by.personId] : ["companyId", "==", by.companyId];
  const rows = await forTenant(ctx, db).listEntries.find({ where: [where], limit: RECORD_ENTRIES });
  const byKey = new Map(lists.map((l) => [l.key, l]));
  return rows
    .flatMap((entry) => {
      const list = byKey.get(entry.listId);
      return list && (opts.archived || !list.archivedAt) ? [{ entry, list }] : [];
    })
    .sort((a, b) => a.list.label.localeCompare(b.list.label));
}
