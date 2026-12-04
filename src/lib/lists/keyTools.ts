import { z } from "zod";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { isVizzyTextFieldsEnabled } from "@/lib/audience/peopleFlags";
import type { KeyTool, KeyToolAnswer, KeyToolCall } from "@/lib/work/keyTools";
import { FIELD_TYPE_LABEL, liveOptions, vizzyReadsField, type FieldValue, type RecordField } from "@/lib/types/recordField";
import { isListEntryId, isListId, LIST_LIMITS, liveListFields, type ListDefinition, type ListEntry } from "@/lib/types/list";
import { LIST_STAGE_FIELD } from "@/lib/ontology/events";
import { readableList, readableLists } from "./definitions";
import { countsForLists, decodeCursor, encodeCursor } from "./read";
import { STAGE_ROLE_LABEL } from "./stages";
import { HOLDS } from "./words";

/**
 * Lists over a person's Work key (LISTS_API_ENABLED, piece E): the REST reads under /api/v2/lists and
 * the same three as MCP tools on the key's server (list_lists, list_entries, entry_history). The key
 * reads as its person, in the brand it was made in. Read only, never a name or an address: entries
 * come by id with their record's type and id, their stage, and only the values Vizzy may read
 * (vizzyReadsField). People's names come with K's record endpoints. Each call goes through Work
 * key's gate (src/lib/work/keys/http.ts): its rate limits, its log line and its day caps.
 */

export const LIST_KEY_TOOL_NAMES = ["list_lists", "list_entries", "entry_history"] as const;
export type ListKeyToolName = (typeof LIST_KEY_TOOL_NAMES)[number];

/** What a list read refuses with, beyond the Work key gate's answers. The docs quote these. */
export const LIST_KEY_ERRORS = {
  list_not_found: "No list by that id in this key's brand.",
  entry_not_found: "No entry by that id in that list.",
  cursor_bad: "That cursor isn't one this API gave.",
} as const;

/** The REST reads under /api/v2/lists, each the tool of the same name (OpenAPI writes the paths). */
export const LIST_REST_READS: ReadonlyArray<{ path: string; tool: ListKeyToolName; pathParams: ReadonlyArray<"listId" | "entryId">; query: readonly string[]; summary: string }> = [
  { path: "/api/v2/lists", tool: "list_lists", pathParams: [], query: ["list_id"], summary: "The brand's lists" },
  { path: "/api/v2/lists/{listId}/entries", tool: "list_entries", pathParams: ["listId"], query: ["stage", "cursor"], summary: "A page of a list's entries" },
  { path: "/api/v2/lists/{listId}/entries/{entryId}/history", tool: "entry_history", pathParams: ["listId", "entryId"], query: [], summary: "An entry's stage moves" },
];

/** The most joins, moves and removals entry_history reads for one entry. */
export const LIST_HISTORY_ROWS = 300;

const done = (value: Record<string, unknown>): KeyToolAnswer => ({ ok: true, value });
const notFound = (what: "list" | "entry"): KeyToolAnswer => ({ ok: false, status: 404, error: `${what}_not_found`, message: LIST_KEY_ERRORS[`${what}_not_found`] });

/** The brand the key was made in, as its person: lists are read there and nowhere else. */
function brandCtx(call: KeyToolCall): TenantContext {
  return { tenantId: call.brand.id, region: call.brand.region, userId: call.key.userId, source: "work_key" };
}

function fieldOf(f: RecordField) {
  return { fieldId: f.key, name: f.label, type: FIELD_TYPE_LABEL[f.type], ...(f.options ? { options: liveOptions(f).map((o) => ({ id: o.id, name: o.label })) } : {}), ...(f.currency ? { currency: f.currency } : {}) };
}

/** The values a reader may see: of fields Vizzy may read, as stored (option ids, numbers, days). */
function valuesOf(list: ListDefinition, entry: Pick<ListEntry, "values">): Record<string, FieldValue> {
  const textFields = isVizzyTextFieldsEnabled();
  return Object.fromEntries(liveListFields(list).filter((f) => vizzyReadsField(f, textFields) && entry.values?.[f.key] !== undefined).map((f) => [f.key, entry.values[f.key]!]));
}

function entryOf(list: ListDefinition, e: ListEntry) {
  return { entryId: e.id, record: { type: e.object, id: e.recordId }, stage: e.stage, stageAt: e.stageAt, addedAt: e.addedAt, values: valuesOf(list, e) };
}

const ListsInput = z.object({ list_id: z.string().regex(/^lst_[a-z0-9]{12}$/).optional().describe("One list's id, lst_ and 12 letters or digits. Leave out for every list.") }).strict();
const EntriesInput = z
  .object({
    list_id: z.string().regex(/^lst_[a-z0-9]{12}$/).describe("The list's id."),
    stage: z.string().regex(/^opt_[a-z0-9]{8}$/).optional().describe("Only this stage's entries, newest in it first."),
    cursor: z.string().max(400).optional().describe("The next page: `next` from the page before."),
  })
  .strict();
const HistoryInput = z.object({ list_id: z.string().regex(/^lst_[a-z0-9]{12}$/).describe("The list's id."), entry_id: z.string().regex(/^le_[0-9a-f]{40}$/).describe("The entry's id.") }).strict();

async function listLists(call: KeyToolCall, input: z.output<typeof ListsInput>): Promise<KeyToolAnswer> {
  const ctx = brandCtx(call);
  const all = await readableLists(ctx, {}, call.deps.regionDb?.(ctx.region));
  const lists = input.list_id ? all.filter((l) => l.key === input.list_id) : all;
  if (input.list_id && !lists.length) return notFound("list");
  const counts = await countsForLists(ctx, lists, { db: call.deps.regionDb?.(ctx.region) });
  return done({
    lists: lists.map((l, i) => ({
      listId: l.key,
      name: l.label,
      holds: HOLDS[l.object].toLowerCase(),
      purpose: l.description,
      entries: counts[i]!.total,
      stages: counts[i]!.stages.map((s) => ({ stageId: s.id, name: s.label, role: STAGE_ROLE_LABEL[s.role], entries: s.count, ...(s.stale !== null ? { inStage14DaysOrMore: s.stale } : {}) })),
      fields: liveListFields(l).map(fieldOf),
    })),
  });
}

async function listEntriesTool(call: KeyToolCall, input: z.output<typeof EntriesInput>): Promise<KeyToolAnswer> {
  const ctx = brandCtx(call);
  const db = call.deps.regionDb?.(ctx.region);
  const list = await readableList(ctx, input.list_id, db);
  if (!list || list.archivedAt) return notFound("list");
  const cursor = decodeCursor(input.cursor);
  if (input.cursor && !cursor) return { ok: false, status: 400, error: "invalid_input", message: LIST_KEY_ERRORS.cursor_bad, issues: ["cursor: use `next` from the page before"] };
  const by = input.stage ? "stageAt" : "addedAt";
  const rows = await forTenant(ctx, db).listEntries.find({
    where: [["listId", "==", list.key], ...(input.stage ? ([["stage", "==", input.stage]] as Array<[string, "==", string]>) : [])],
    orderBy: [
      [by, "desc"],
      ["__name__", "desc"],
    ],
    limit: LIST_LIMITS.page + 1,
    ...(cursor ? { startAfter: cursor } : {}),
  });
  const page = rows.slice(0, LIST_LIMITS.page);
  const last = page[page.length - 1];
  return done({ listId: list.key, entries: page.map((e) => entryOf(list, e)), next: rows.length > LIST_LIMITS.page && last ? encodeCursor(input.stage ? last.stageAt : last.addedAt, last.id) : null });
}

async function entryHistory(call: KeyToolCall, input: z.output<typeof HistoryInput>): Promise<KeyToolAnswer> {
  const ctx = brandCtx(call);
  const db = call.deps.regionDb?.(ctx.region);
  if (!isListId(input.list_id) || !isListEntryId(input.entry_id)) return notFound("entry");
  const list = await readableList(ctx, input.list_id, db);
  if (!list) return notFound("list");
  const repo = forTenant(ctx, db);
  const entry = await repo.listEntries.getById(input.entry_id);
  // An entry in the list now: a removed one answers entry_not_found here (its record's own history keeps it).
  const subject = entry && entry.listId === list.key ? `${entry.object}:${entry.recordId}` : null;
  if (!subject) return notFound("entry");
  const rows = await repo.ontologyEvents.find({ where: [["subjectKey", "==", subject]], orderBy: [["at", "desc"]], limit: LIST_HISTORY_ROWS });
  const stageName = (id: unknown) => (typeof id === "string" ? (list.stage.options.find((s) => s.id === id)?.label ?? null) : null);
  const moves = rows
    .filter((e) => e.refs?.listId === list.key && e.refs?.entryId === input.entry_id && (e.kind !== "record.field_changed" || e.fieldId === LIST_STAGE_FIELD))
    .map((e) => {
      const p = e.properties as { stage?: unknown; before?: unknown; after?: unknown };
      const kind = e.kind === "record.list_added" ? "added" : e.kind === "record.list_removed" ? "removed" : "moved";
      const to = kind === "moved" ? p.after : kind === "added" ? p.stage : null;
      const from = kind === "moved" ? p.before : kind === "removed" ? p.stage : null;
      return { at: e.at, what: kind, from: from ? { stageId: from, name: stageName(from) } : null, to: to ? { stageId: to, name: stageName(to) } : null, by: e.actor.type };
    });
  return done({ listId: list.key, entryId: input.entry_id, moves });
}

/** The three list reads, shaped as Work key tools. */
export const LIST_KEY_TOOLS: readonly KeyTool[] = [
  {
    name: "list_lists",
    title: "List the brand's lists",
    description: "The lists in this key's brand: each with what it holds, what it is for, its stages with their counts and how many sat 14 days or more, and its fields. Never a name. Reads only.",
    kind: "read",
    list: true,
    input: ListsInput,
    run: (call: KeyToolCall, input: Record<string, unknown>) => listLists(call, input as z.output<typeof ListsInput>),
  },
  {
    name: "list_entries",
    title: "List a list's entries",
    description:
      "A page of 50 of one list's entries, newest added first, or one stage's newest in it first: each entry's id, its record's type and id, stage, when it moved there, when it was added, and only the values Vizzy may read. Never a name or an address. Reads only.",
    kind: "read",
    list: true,
    input: EntriesInput,
    run: (call: KeyToolCall, input: Record<string, unknown>) => listEntriesTool(call, input as z.output<typeof EntriesInput>),
  },
  {
    name: "entry_history",
    title: "Read an entry's stage moves",
    description: "One entry's joins, stage moves and removals in its list, newest first, each with when, the stages and what made it (a member, an agent or the system). Reads only.",
    kind: "read",
    list: false,
    input: HistoryInput,
    run: (call: KeyToolCall, input: Record<string, unknown>) => entryHistory(call, input as z.output<typeof HistoryInput>),
  },
] as unknown as readonly KeyTool[];
