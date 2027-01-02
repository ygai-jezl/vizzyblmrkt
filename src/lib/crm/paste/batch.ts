import { randomUUID } from "node:crypto";
import { z } from "zod";
import { forTenant, proposeAgentAction, transitionAgentAction, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { deterministicAgentActionId, deterministicCompanyId } from "@/lib/crm/identifiers";
import { readFieldList } from "@/lib/audience/fieldList";
import { fitsAgentAction } from "@/lib/audience/fieldSuggestions";
import { peopleWarning } from "@/lib/audience/newPerson";
import { isFieldsEnabled, isVizzyCompanyFieldsEnabled, isVizzyFieldsEnabled, isVizzyTextFieldsEnabled } from "@/lib/audience/peopleFlags";
import { personIdOf } from "@/lib/audience/personSync";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { checkAllowance, type UsageDeps } from "@/lib/plans/usage";
import { agentDedupeKey, isAgentActionId, type AgentAction, type AgentActionId } from "@/lib/types/agentAction";
import type { FieldType, FieldValue, RecordField } from "@/lib/types/recordField";
import { mapColumns } from "./columns";
import { PASTE_LIMITS, parseSheet, type ParseError, type Sheet } from "./parse";
import { readRows, type LeftReason, type RowRead } from "./rows";
import { isPasteBatch, PASTE_ACTION, PASTE_DAYS, pasteHref } from "./review";
import { PASTE_NOTE_CODES, type PasteNote, type RowReason } from "./words";
import { isPasteKeepAllEnabled } from "./flags";
import { isKeepProposal, KeepBasisExtraSchema, keepViewOf, KeepProposalSchema, readKeep, type KeepProposal, type KeepView } from "./keepBatch";
import type { MeaningDeps } from "./meaning";
import { PasteExistingIds, PasteListTarget } from "./listTarget";
import { boardFillOf, isFundingStage, type PasteBoardTargetInput } from "./board";
import { isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";

/**
 * Paste a list (RAISE_PASTE_ENABLED): a pasted list into one card waiting in Review, and reading
 * or dismissing that card. The rows are read by code (parse, columns, rows), checked against
 * People and Companies, and saved as one agent action an admin adds from (apply.ts).
 *
 * What is never stored, anywhere, logs included: the pasted text; every cell of a column that
 * isn't read; rows that were left out and rows already in People or Companies (counted only);
 * and on firm rows every name, title, city and profile link. The card holds only the rows it will
 * add, each with its own column of field values, and it clears them when it is added, dismissed
 * or declined as expired after 7 days.
 */

/** A row the card will add, as stored. `row` is its number in the sheet, the header being row 1. */
export type PasteRow =
  | { row: number; kind: "person"; email: string | null; phone: string | null; firstName: string | null; lastName: string | null }
  | { row: number; kind: "company"; domain: string; name: string | null };

const FieldValueSchema = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);

const PasteProposalFields = {
  /** The answer to "Where is this list from?", trimmed, one line. */
  source: z.string().min(1).max(PASTE_LIMITS.sourceChars),
  rows: z
    .array(
      z.discriminatedUnion("kind", [
        z.object({
          row: z.number().int().min(2),
          kind: z.literal("person"),
          email: z.string().nullable(),
          phone: z.string().nullable(),
          firstName: z.string().nullable(),
          lastName: z.string().nullable(),
        }),
        z.object({ row: z.number().int().min(2), kind: z.literal("company"), domain: z.string().min(1), name: z.string().nullable() }),
      ]),
    )
    .max(PASTE_LIMITS.rows),
  /**
   * Field values by field id, each a map from a row's index in `rows` ("0", "2") to its value,
   * leaving out rows with none. A map, not an array: a multi select value is itself an array, and
   * Firestore stores no array directly inside another. A People field's values are for person
   * rows, a company field's for company rows. A field whose values were erased since is null
   * whole (blankFieldInAgentActions).
   */
  fields: z.record(z.string(), z.record(z.string().regex(/^(0|[1-9]\d*)$/), FieldValueSchema).nullable()),
  /** How the header was read: header names only, never a cell. */
  columns: z.object({ read: z.array(z.object({ header: z.string(), as: z.string() })), left: z.array(z.string()) }),
};

/**
 * The card's proposal, as stored and read back: version 1, or version 2 with a list.
 *
 * Version 2 (piece E, LISTS_ENABLED): "Add them to a list". `list` names the list and the stage the
 * rows join; `existing` holds the record ids (ids only) of rows already in People or Companies, so
 * they join the list too. A list never adds consent. Version 1 cards still read and add as before.
 *
 * Version 3 is the keep-all shape (KeepProposalSchema in keepBatch.ts, PASTE_KEEP_ALL_ENABLED),
 * which may carry a list too.
 */
export const PasteProposalSchema = z.union([
  z.object({ v: z.literal(1), ...PasteProposalFields }),
  z.object({ v: z.literal(2), ...PasteProposalFields, list: PasteListTarget, existing: PasteExistingIds }),
]);
export type PasteProposal = z.infer<typeof PasteProposalSchema>;
export type PasteListTargetInput = z.infer<typeof PasteListTarget>;

const LEFT_REASONS = ["no_contact", "bad_email", "bad_phone", "not_a_firm_site", "repeated"] as const satisfies readonly LeftReason[];

/** The card's basis: counts and note codes only, never text. `from`: the People box, Ask Vizzy, or a connected tool's search. */
export const PasteBasisSchema = z.object({
  from: z.enum(["box", "chat", "tool"]),
  read: z.number().int().min(0),
  left: z.object(Object.fromEntries(LEFT_REASONS.map((r) => [r, z.number().int().min(0)])) as Record<LeftReason, z.ZodNumber>),
  already: z.object({ people: z.number().int().min(0), companies: z.number().int().min(0) }),
  notes: z.array(z.enum(PASTE_NOTE_CODES)).default([]),
});
export type PasteBasis = z.infer<typeof PasteBasisSchema>;

/** What the sheet and Vizzy's card show of a waiting list. */
export interface PasteBatchView {
  id: AgentActionId;
  rev: number;
  expiresAt: string;
  source: string;
  rows: Array<{
    row: number;
    kind: "person" | "company";
    name: string | null;
    contact: string;
    fields: number;
    /** Keep-all: the firm a person is linked to, by its web address. */
    firm?: string | null;
    /** Keep-all: already here, so only what is empty is filled. */
    here?: boolean;
    /** Keep-all: how a person can be reached. */
    reach?: "email" | "phone" | "linkedin";
  }>;
  counts: { read: number; people: number; companies: number; left: number; already: number };
  columns: { read: Array<{ header: string; as: string; example?: string }>; left: string[] };
  notes: PasteNote[];
  /** Firms a connected tool found (readToolFirms), not a pasted list: the sheet's title and last screen say so. */
  tool?: true;
  /** Version 2: the list the rows join, by id, and how many already here join it too. Names are read when shown. */
  list?: { listId: string; stage: string | null; existing: number; name?: string; stageName?: string };
  /** Put them on the board (RAISE_REASONS_ENABLED): the Stage option everyone starts at, named as it is now. */
  board?: { stage: string; stageName?: string };
  /** A list of investors (RAISE_BRIEF_ENABLED): how many firms already in Companies it marks as one. */
  investors?: number;
  /** Paste keeps everything (PASTE_KEEP_ALL_ENABLED): where every column goes, and what it fills. */
  keep?: KeepView;
}

/** A row left out or already here: its number and why, never a cell. */
export interface Skipped {
  row: number;
  reason: RowReason;
}

export type PasteReadError = "source_needed" | ParseError | "no_header" | "too_large" | "list_not_found" | "board_stage_gone";

export type PasteReadResult =
  | { ok: true; outcome: "ready"; batch: PasteBatchView; skipped: Skipped[]; warning: string | null }
  | { ok: true; outcome: "nothing_to_add"; skipped: Skipped[]; counts: PasteBatchView["counts"] }
  | { ok: false; error: PasteReadError };

export interface PasteDeps {
  db?: FirestoreLike;
  nowMs?: number;
  usage?: UsageDeps;
  /** Fill the brand's own fields (AUDIENCE_FIELDS_ENABLED unless said). */
  fields?: boolean;
  /** Keep every column (PASTE_KEEP_ALL_ENABLED unless said). */
  keepAll?: boolean;
  /** Paste shows what goes where, on a keep-all paste (PASTE_COLUMN_CHECK_ENABLED unless said). */
  columnCheck?: boolean;
  /** Vizzy's meaning check: false skips it (tests), or a stub for the model. */
  meaning?: false | MeaningDeps;
}

const DAY_MS = 86_400_000;

/** Where the list is from as kept: one line, trimmed, 1 to 80 characters; null otherwise. */
export function cleanSource(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.replace(/\s+/g, " ").trim();
  return v && v.length <= PASTE_LIMITS.sourceChars ? v : null;
}

/**
 * Whether every column is kept: the switch (or a test's say), and fields on, since keep-all makes
 * and fills fields. With fields off, a paste reads and adds as before.
 */
export function keepAllOn(deps: Pick<PasteDeps, "keepAll" | "fields">): boolean {
  return (deps.keepAll ?? isPasteKeepAllEnabled()) && (deps.fields ?? isFieldsEnabled());
}

/** Paste shows what goes where: only on a keep-all paste, with PASTE_COLUMN_CHECK_ENABLED (unless said). */
export function columnCheckOn(deps: Pick<PasteDeps, "keepAll" | "fields" | "columnCheck">): boolean {
  return keepAllOn(deps) && (deps.columnCheck ?? process.env.PASTE_COLUMN_CHECK_ENABLED === "true");
}

/** Both field lists, or none while fields are off. */
export async function pasteFieldLists(ctx: TenantContext, deps: PasteDeps): Promise<{ person: RecordField[]; company: RecordField[] }> {
  if (!(deps.fields ?? isFieldsEnabled())) return { person: [], company: [] };
  const [person, company] = await Promise.all([readFieldList(ctx, "person", deps.db), readFieldList(ctx, "company", deps.db)]);
  return { person: person.items, company: company.items };
}

/** A row as stored on the card. */
function storedRow(r: RowRead): PasteRow {
  return r.kind === "person"
    ? { row: r.row, kind: "person", email: r.email, phone: r.phone, firstName: r.firstName, lastName: r.lastName }
    : { row: r.row, kind: "company", domain: r.domain, name: r.name };
}

/** Field values column by column, each keyed by the row's index; only fields some row fills, only rows with a value. */
function columnsOfValues(rows: readonly RowRead[]): Record<string, Record<string, FieldValue>> {
  const out: Record<string, Record<string, FieldValue>> = {};
  rows.forEach((r, i) => {
    for (const [id, v] of Object.entries(r.values)) (out[id] ??= {})[String(i)] = v;
  });
  return out;
}

/** A row's value in a stored column, or null. */
export function valueAt(column: Record<string, FieldValue> | null | undefined, i: number): FieldValue | null {
  return column && Object.hasOwn(column, String(i)) ? (column[String(i)] ?? null) : null;
}

/** The view of a keep-all card (v 3), with the field counts from `lists` when known. */
function keepBatchViewOf(a: AgentAction, lists: { person: RecordField[]; company: RecordField[] } | null): PasteBatchView | null {
  const p = KeepProposalSchema.safeParse(a.proposal);
  const b = PasteBasisSchema.safeParse(a.basis);
  if (!p.success || !b.success) return null;
  const extra = KeepBasisExtraSchema.safeParse((a.basis as { keep?: unknown } | null)?.keep);
  const { rows, cells, source, plan } = p.data;
  const valuesIn = (i: number) => Object.values(cells).filter((col) => Object.hasOwn(col, String(i))).length;
  const left = LEFT_REASONS.reduce((n, r) => n + b.data.left[r], 0);
  const keep = keepViewOf(p.data, extra.success ? extra.data : null, lists ?? { person: [], company: [] }, { fields: isVizzyFieldsEnabled(), textFields: isVizzyTextFieldsEnabled(), companies: isVizzyCompanyFieldsEnabled() });
  return {
    id: a.id,
    rev: a.rev,
    expiresAt: a.expiresAt,
    source,
    rows: rows.map((r, i) =>
      r.kind === "person"
        ? {
            row: r.row,
            kind: "person",
            name: [r.firstName, r.lastName].filter(Boolean).join(" ") || null,
            contact: r.email ?? r.phone ?? (r.linkedin ? r.linkedin.replace(/^https:\/\/www\./, "") : ""),
            fields: valuesIn(i),
            firm: r.firm,
            here: r.here,
            reach: r.email ? "email" : r.phone ? "phone" : "linkedin",
          }
        : { row: r.row, kind: "company", name: r.name, contact: r.domain, fields: valuesIn(i), here: r.here },
    ),
    counts: {
      read: b.data.read,
      people: rows.filter((r) => r.kind === "person" && !r.here).length,
      companies: rows.filter((r) => r.kind === "company" && !r.here).length,
      left,
      already: b.data.already.people + b.data.already.companies,
    },
    columns: { read: plan.read, left: plan.left },
    notes: b.data.notes,
    ...(b.data.from === "tool" ? { tool: true as const } : {}),
    keep,
    ...(p.data.list ? { list: { listId: p.data.list.listId, stage: p.data.list.stage, existing: p.data.existing?.length ?? 0 } } : {}),
    ...(p.data.board ? { board: { stage: p.data.board.stage, ...withStageName(lists, p.data.board.stage) } } : {}),
    ...(p.data.investors ? { investors: p.data.investors.length } : {}),
  };
}

/** A board stage's name as it is now, when the field lists are known and it is still in use. */
function withStageName(lists: { person: RecordField[] } | null, stage: string): { stageName?: string } {
  const name = lists ? boardFillOf(lists.person, stage)?.stageLabel : undefined;
  return name ? { stageName: name } : {};
}

/** The view of a stored card. Null when its rows are gone or can't be read. `lists`: the field lists now, for a keep-all card's counts. */
export function batchViewOf(a: AgentAction, lists: { person: RecordField[]; company: RecordField[] } | null = null): PasteBatchView | null {
  if (isKeepProposal(a)) return keepBatchViewOf(a, lists);
  const p = PasteProposalSchema.safeParse(a.proposal);
  const b = PasteBasisSchema.safeParse(a.basis);
  if (!p.success || !b.success) return null;
  const { rows, fields, source, columns } = p.data;
  const valuesIn = (i: number) => Object.values(fields).filter((col) => valueAt(col, i) !== null).length;
  const left = LEFT_REASONS.reduce((n, r) => n + b.data.left[r], 0);
  return {
    id: a.id,
    rev: a.rev,
    expiresAt: a.expiresAt,
    source,
    rows: rows.map((r, i) =>
      r.kind === "person"
        ? { row: r.row, kind: "person", name: [r.firstName, r.lastName].filter(Boolean).join(" ") || null, contact: r.email ?? r.phone ?? "", fields: valuesIn(i) }
        : { row: r.row, kind: "company", name: r.name, contact: r.domain, fields: valuesIn(i) },
    ),
    counts: {
      read: b.data.read,
      people: rows.filter((r) => r.kind === "person").length,
      companies: rows.filter((r) => r.kind === "company").length,
      left,
      already: b.data.already.people + b.data.already.companies,
    },
    columns,
    notes: b.data.notes,
    ...(b.data.from === "tool" ? { tool: true as const } : {}),
    ...(p.data.v === 2 ? { list: { listId: p.data.list.listId, stage: p.data.list.stage, existing: p.data.existing.length } } : {}),
  };
}

/** The list a card's rows join, named as it is now (version 2), or the view as it was. */
async function withListNames(ctx: TenantContext, view: PasteBatchView, db?: FirestoreLike): Promise<PasteBatchView> {
  if (!view.list) return view;
  const { readableList } = await import("@/lib/lists/definitions");
  const list = await readableList(ctx, view.list.listId, db).catch(() => null);
  if (!list) return view;
  const stage = list.stage.options.find((s) => s.id === view.list!.stage) ?? list.stage.options.find((s) => !s.archivedAt);
  return { ...view, list: { ...view.list, name: list.label, stageName: stage?.label } };
}

/** The plan's people warning for adding `people` more (it guides and never blocks). */
async function warningFor(ctx: TenantContext, people: number, usage?: UsageDeps): Promise<string | null> {
  if (!people) return null;
  const use = await checkAllowance(ctx, "people", people, usage).catch(() => null);
  return use && use.used !== null && use.limit !== null ? peopleWarning({ used: use.used, limit: use.limit }) : null;
}

/**
 * Read a pasted list into one card for an admin to add: the rows that would add someone or a firm
 * not yet here, at most 50. Every row left out, or already in People or Companies, is answered by
 * its number and reason and kept nowhere. Nothing to add saves nothing. `from`: the People box or
 * Ask Vizzy, which proposes as "vizzy".
 */
export async function readPaste(
  ctx: TenantContext,
  input: { source: string; from: "box" | "chat"; list?: PasteListTargetInput | null; board?: PasteBoardTargetInput | null; /** Pasted from the investor board or Find investors. */ investors?: boolean } & ({ text: string } | { /** Rows of a picked Google Sheet, read already (sheet.ts). */ sheet: Sheet }),
  deps: PasteDeps = {},
): Promise<PasteReadResult> {
  const source = cleanSource(input.source);
  if (!source) return { ok: false, error: "source_needed" };
  // "Add them to a list" (LISTS_ENABLED): a list of this brand that is in use, at a stage in use.
  let target: { listId: string; stage: string | null; object: "person" | "company" } | null = null;
  if (input.list) {
    const { isListsEnabled } = await import("@/lib/lists/flags");
    const { readableList } = await import("@/lib/lists/definitions");
    const list = isListsEnabled() ? await readableList(ctx, input.list.listId, deps.db) : null;
    if (!list || list.archivedAt) return { ok: false, error: "list_not_found" };
    if (input.list.stage && !list.stage.options.some((s) => s.id === input.list!.stage && !s.archivedAt)) return { ok: false, error: "list_not_found" };
    target = { listId: list.key, stage: input.list.stage ?? null, object: list.object };
  }
  // With the column check, cells past the header's last name are kept (Column N on the card).
  const parsed = "sheet" in input ? { ok: true as const, sheet: input.sheet } : parseSheet(input.text, { wide: columnCheckOn(deps) });
  if (!parsed.ok) {
    // One line of values and nothing else: it is the header that's missing.
    if (parsed.header && !mapColumns(parsed.header, { person: [], company: [] }).isHeader) return { ok: false, error: "no_header" };
    return { ok: false, error: parsed.error };
  }
  return readSheet(ctx, { source, from: input.from, agent: input.from === "chat" ? "vizzy" : "paste", board: input.board, investors: input.investors }, parsed.sheet, deps, target);
}

/** A firm a connected tool found, for the card: its own domain, and a cell for each of the columns, empty where the tool gave nothing. */
export interface ToolFirmRow {
  domain: string;
  cells: readonly string[];
}

/** The columns a tool's firms fill: a header as a sheet would have it, and the type its field takes when the brand has none. */
export type ToolColumn = { header: string; kind?: { type: FieldType; options?: readonly string[] } };

/**
 * Firms a connected tool found, picked by an admin or by Vizzy for one (Find investors), as the same
 * card a paste makes. The server builds the rows from the tool's own answer and sets `source` itself;
 * from here on they are read as a pasted sheet is, so a field the brand has is reused, a close one is
 * asked about, and nothing is added until an admin adds the card.
 *
 * A firm already in Companies is left as it is: it is answered as a skipped row, never on the card.
 */
export async function readToolFirms(
  ctx: TenantContext,
  input: { source: string; columns: readonly ToolColumn[]; firms: readonly ToolFirmRow[]; by: "admin" | "vizzy" },
  deps: PasteDeps = {},
): Promise<PasteReadResult> {
  const source = cleanSource(input.source);
  if (!source) return { ok: false, error: "source_needed" };
  if (!input.firms.length) return { ok: false, error: "empty" };
  if (input.firms.length > PASTE_LIMITS.rows) return { ok: false, error: "too_many_rows" };
  const repo = forTenant(ctx, deps.db);
  const here = await Promise.all(input.firms.map((f) => repo.companies.getById(deterministicCompanyId(ctx.tenantId, f.domain))));
  // Rows are numbered as they were picked, the header being row 1, so a skipped one can be named.
  const rows = input.firms.map((f, i) => ({ row: i + 2, cells: [...f.cells], here: !!here[i] }));
  const skipped: Skipped[] = rows.filter((r) => r.here).map((r) => ({ row: r.row, reason: "in_companies" }));
  const fresh = rows.filter((r) => !r.here).map(({ row, cells }) => ({ row, cells }));
  if (!fresh.length) return { ok: true, outcome: "nothing_to_add", skipped, counts: { read: rows.length, people: 0, companies: 0, left: 0, already: skipped.length } };
  // A column none of them has a value for says nothing, and would only make an empty field.
  const used = input.columns.map((_, i) => i).filter((i) => fresh.some((r) => r.cells[i]?.trim()));
  const sheet: Sheet = {
    delimiter: ",",
    header: used.map((i) => input.columns[i]!.header),
    rows: fresh.map((r) => ({ row: r.row, cells: used.map((i) => r.cells[i] ?? "") })),
    kinds: used.map((i) => input.columns[i]!.kind ?? null),
  };
  const r = await readSheet(ctx, { source, from: "tool", agent: input.by === "vizzy" ? "vizzy" : "paste" }, sheet, deps);
  return r.ok && skipped.length ? { ...r, skipped: [...skipped, ...r.skipped].sort((a, b) => a.row - b.row) } : r;
}

/** Where a sheet came from, and who proposes its card. */
interface SheetInput {
  source: string;
  from: PasteBasis["from"];
  agent: "paste" | "vizzy";
  board?: PasteBoardTargetInput | null;
  investors?: boolean;
}

/** Read a sheet into one card: every row and column of it, whoever filled it. */
async function readSheet(
  ctx: TenantContext,
  input: SheetInput,
  sheet: Sheet,
  deps: PasteDeps,
  target: { listId: string; stage: string | null; object: "person" | "company" } | null = null,
): Promise<PasteReadResult> {
  const source = input.source;
  if (keepAllOn(deps)) return readPasteKeepAll(ctx, input, sheet, deps, target);
  const map = mapColumns(sheet.header, await pasteFieldLists(ctx, deps));
  if (!map.isHeader) return { ok: false, error: "no_header" };
  const read = readRows(sheet, map);

  // Already here: counted, never stored.
  const repo = forTenant(ctx, deps.db);
  const here = await Promise.all(
    read.rows.map((r) => (r.kind === "person" ? repo.contacts.getById(personIdOf(ctx.tenantId, r.key)) : repo.companies.getById(deterministicCompanyId(ctx.tenantId, r.domain)))),
  );
  const add = read.rows.filter((_, i) => !here[i]);
  const already = read.rows.filter((_, i) => !!here[i]);
  const skipped: Skipped[] = [
    ...read.left,
    ...already.map((r) => ({ row: r.row, reason: (r.kind === "person" ? "in_people" : "in_companies") as RowReason })),
  ].sort((a, b) => a.row - b.row);

  const left = Object.fromEntries(LEFT_REASONS.map((r) => [r, read.left.filter((l) => l.reason === r).length])) as Record<LeftReason, number>;
  const basis: PasteBasis = {
    from: input.from,
    read: sheet.rows.length,
    left,
    already: { people: already.filter((r) => r.kind === "person").length, companies: already.filter((r) => r.kind === "company").length },
    notes: PASTE_NOTE_CODES.filter((n) => read.notes.includes(n)),
  };
  // With a list: the rows already here join it too, by record id only (never a cell).
  const existing = target
    ? already
        .filter((r) => r.kind === target!.object)
        .map((r) => (r.kind === "person" ? personIdOf(ctx.tenantId, r.key) : deterministicCompanyId(ctx.tenantId, r.domain)))
    : [];
  if (!add.length && !existing.length) {
    return {
      ok: true,
      outcome: "nothing_to_add",
      skipped,
      counts: { read: basis.read, people: 0, companies: 0, left: read.left.length, already: already.length },
    };
  }

  const fields = columnsOfValues(add);
  const base = { source, rows: add.map(storedRow), fields, columns: { read: map.read, left: map.left } };
  const proposal: PasteProposal = target ? { v: 2, ...base, list: { listId: target.listId, stage: target.stage }, existing: [...new Set(existing)] } : { v: 1, ...base };
  if (!fitsAgentAction(proposal, basis)) return { ok: false, error: "too_large" };

  const nowMs = deps.nowMs ?? Date.now();
  // A one off: each paste its own key, so a dismissed list never blocks pasting it again.
  const dedupeKey = agentDedupeKey(PASTE_ACTION, randomUUID().replace(/-/g, ""));
  const id = deterministicAgentActionId(ctx.tenantId, dedupeKey);
  const agent = input.agent;
  // What made the card (LOOPS_ENABLED, learning loops step 5): the code that reads the columns,
  // by whoever proposed it. The card keeps the stamp, so Add and Dismiss count against it.
  const made = (await learnedFor(ctx, "paste_columns", { by: agent })).stamp;
  const saved = await proposeAgentAction(
    ctx,
    {
      dedupeKey,
      agent,
      action: PASTE_ACTION,
      target: { type: "brand", id: ctx.tenantId },
      personId: null,
      productUserId: null,
      proposal,
      basis,
      fieldIds: Object.keys(fields),
      signals: [],
      draft: null,
      review: { kind: "paste_batch", href: pasteHref(id) },
      requestedBy: { type: "member", id: ctx.userId ?? null },
      expiresAt: new Date(nowMs + PASTE_DAYS * DAY_MS).toISOString(),
      clearDetailsOnClose: true,
      made,
      at: new Date(nowMs).toISOString(),
    },
    { db: deps.db },
  );
  if (saved.outcome === "created") await countMade(ctx, "paste_columns", made, { type: "agent_action", db: deps.db });
  const view = batchViewOf(saved.action);
  if (!view) throw new Error("paste: the saved list can't be read back");
  const batch = await withListNames(ctx, view, deps.db);
  const warning = await warningFor(ctx, batch.counts.people, deps.usage);
  return { ok: true, outcome: "ready", batch, skipped, warning };
}

/** This brand's waiting list by id, or null once it is added, dismissed, past its 7 days or emptied. */
export async function openPasteBatch(ctx: TenantContext, id: string, deps: Pick<PasteDeps, "db" | "nowMs"> = {}): Promise<AgentAction | null> {
  if (!isAgentActionId(id)) return null;
  const a = await getAgentAction(ctx, id, { db: deps.db });
  const now = new Date(deps.nowMs ?? Date.now()).toISOString();
  if (!a || !isPasteBatch(ctx, a) || a.state !== "proposed" || !a.proposal || a.expiresAt <= now) return null;
  return a;
}

/** A waiting list as the sheet opens it from Review or Vizzy's card, with the plan's people warning. */
export async function readPasteBatch(ctx: TenantContext, id: string, deps: PasteDeps = {}): Promise<{ batch: PasteBatchView; warning: string | null } | null> {
  const a = await openPasteBatch(ctx, id, deps);
  const view = a ? batchViewOf(a, isKeepProposal(a) ? await pasteFieldLists(ctx, deps) : null) : null;
  if (!view) return null;
  const batch = await withListNames(ctx, view, deps.db);
  return { batch, warning: await warningFor(ctx, batch.counts.people, deps.usage) };
}

/** Dismiss a waiting list: declined, its rows cleared. `changed` when someone moved it since `rev`. */
export async function dismissPasteBatch(ctx: TenantContext, id: string, rev: number, deps: Pick<PasteDeps, "db" | "nowMs"> = {}): Promise<"dismissed" | "paste_gone" | "changed"> {
  const userId = ctx.userId;
  if (!userId || userId.includes("@")) return "paste_gone";
  const a = await openPasteBatch(ctx, id, deps);
  if (!a) return "paste_gone";
  if (a.rev !== rev) return "changed";
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const r = await transitionAgentAction(ctx, a.id, { to: "declined", reason: "dismissed", by: { type: "member", id: userId }, at, expectRev: rev, clearDetails: true }, { db: deps.db });
  if (r.ok) return "dismissed";
  return r.error === "changed" ? "changed" : "paste_gone";
}

/**
 * Paste keeps everything (PASTE_KEEP_ALL_ENABLED): the same card in Review, of the keep-all shape (v 3).
 * Every column has a place; rows already here are kept only when they bring something new.
 */
async function readPasteKeepAll(
  ctx: TenantContext,
  input: SheetInput,
  sheet: Sheet,
  deps: PasteDeps,
  target: { listId: string; stage: string | null; object: "person" | "company" } | null = null,
): Promise<PasteReadResult> {
  const lists = await pasteFieldLists(ctx, deps);
  // Put them on the board (RAISE_REASONS_ENABLED): a Stage option in use on the board, or nothing is read.
  const board = input.board && isRaiseReasonsEnabled() ? boardFillOf(lists.person, input.board.stage) : null;
  if (input.board && isRaiseReasonsEnabled() && !board) return { ok: false, error: "board_stage_gone" };
  const k = await readKeep(ctx, sheet, lists, { db: deps.db, check: columnCheckOn(deps), ...(deps.meaning !== undefined ? { meaning: deps.meaning } : {}) }, board);
  if (!k.plan.isHeader) return { ok: false, error: "no_header" };
  const skipped: Skipped[] = [...k.left].sort((a, b) => a.row - b.row);
  const leftOnly = k.left.filter((l): l is { row: number; reason: LeftReason } => l.reason !== "in_people" && l.reason !== "in_companies");
  const left = Object.fromEntries(LEFT_REASONS.map((r) => [r, leftOnly.filter((l) => l.reason === r).length])) as Record<LeftReason, number>;
  const notes: PasteNote[] = k.cut ? ["values_left_out"] : [];
  const basis = {
    from: input.from,
    read: sheet.rows.length,
    left,
    already: k.already,
    notes,
    keep: { fills: k.fills, cut: k.cut, ...(k.namesLeft ? { namesLeft: k.namesLeft } : {}), notes: k.notes },
  };
  // With a list: the rows already here with nothing new join it too, by record id only.
  const existing = target ? k.hereIds[target.object] : [];
  // A list of investors (RAISE_BRIEF_ENABLED): every firm here already is marked as one, though the list can have nothing else new for it.
  const investors = input.investors && isRaiseBriefEnabled() && !(board && isFundingStage(lists.person, board.stage)) ? k.unmarked : null;
  if (!k.rows.length && !existing.length && !investors?.length) {
    return { ok: true, outcome: "nothing_to_add", skipped, counts: { read: basis.read, people: 0, companies: 0, left: leftOnly.length, already: k.already.people + k.already.companies } };
  }
  const proposal: KeepProposal = {
    v: 3,
    source: input.source,
    rows: k.rows,
    cells: k.cells,
    plan: {
      items: k.plan.items,
      read: k.plan.read,
      left: k.plan.left,
      linkedin: k.plan.linkedin,
      ...(k.plan.unnamed ? { unnamed: k.plan.unnamed } : {}),
      ...(k.plan.wider ? { wider: k.plan.wider } : {}),
    },
    ...(target ? { list: { listId: target.listId, stage: target.stage }, existing } : {}),
    ...(board ? { board: { stage: board.stage } } : {}),
    ...(investors ? { investors } : {}),
  };
  if (!KeepProposalSchema.safeParse(proposal).success) return { ok: false, error: "too_large" };
  if (!fitsAgentAction(proposal, basis)) return { ok: false, error: "too_large" };

  const nowMs = deps.nowMs ?? Date.now();
  const dedupeKey = agentDedupeKey(PASTE_ACTION, randomUUID().replace(/-/g, ""));
  const id = deterministicAgentActionId(ctx.tenantId, dedupeKey);
  const agent = input.agent;
  const made = (await learnedFor(ctx, "paste_columns", { by: agent })).stamp;
  const fieldIds = [...new Set(k.plan.items.flatMap((i) => (i.fieldKey ? [i.fieldKey] : [])))];
  const saved = await proposeAgentAction(
    ctx,
    {
      dedupeKey,
      agent,
      action: PASTE_ACTION,
      target: { type: "brand", id: ctx.tenantId },
      personId: null,
      productUserId: null,
      proposal,
      basis,
      fieldIds,
      signals: [],
      draft: null,
      review: { kind: "paste_batch", href: pasteHref(id) },
      requestedBy: { type: "member", id: ctx.userId ?? null },
      expiresAt: new Date(nowMs + PASTE_DAYS * DAY_MS).toISOString(),
      clearDetailsOnClose: true,
      made,
      at: new Date(nowMs).toISOString(),
    },
    { db: deps.db },
  );
  if (saved.outcome === "created") await countMade(ctx, "paste_columns", made, { type: "agent_action", db: deps.db });
  const view = batchViewOf(saved.action, lists);
  if (!view) throw new Error("paste: the saved list can't be read back");
  const batch = await withListNames(ctx, view, deps.db);
  const warning = await warningFor(ctx, batch.counts.people, deps.usage);
  return { ok: true, outcome: "ready", batch, skipped, warning };
}
