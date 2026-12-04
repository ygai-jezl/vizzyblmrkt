import { z } from "zod";
import { EVENT_ACTOR_TYPES, isCanonicalInstant, jsonBytes } from "@/lib/ontology/events";
import { STAGE_ROLES, type StageRole } from "@/lib/lists/stages";
import { FIELD_ID, FIELD_LIMITS, FieldValuesSchema, OPTION_ID, RECORD_FIELD_OBJECTS, RecordFieldSchema, type FieldValues, type RecordField, type RecordFieldObject } from "./recordField";

/**
 * Lists and boards (piece E, LISTS_ENABLED): records in a process, each list with its own stages
 * and fields. Two stores:
 *
 * - **Definitions**: every list of a brand is one item of the settings subject `lists`, kept in the
 *   regional `list_definitions` (one document per brand) and saved only through
 *   commitSettingsChange (src/lib/lists/definitions.ts), so each save is one settings version.
 *   A list, its stages and its fields are archived, never removed, and a field's type is fixed.
 * - **Entries**: one record (a person or a company) in one list, with its stage and its own values,
 *   in the regional `list_entries`, written only by src/lib/tenant/listEntries.ts. An entry's id is
 *   a hash of the brand, the list and the record, so a record is in a list once.
 *
 * Joining a list never adds marketing consent, and no email goes to a list (decision 7).
 * Who made or changed a list is a user id only; names are looked up when shown.
 *
 * Pure: zod and plain data only, so client components can import it.
 */

export const LIST_LIMITS = {
  /** Lists in use on one brand. */
  inUse: 50,
  /** Lists on one brand, archived ones included. */
  total: 200,
  /**
   * The whole setting as JSON, as FIELD_LIMITS.listBytes: under the settings log's 256 KB snapshot.
   * Making or changing a list stays under it (about 130 lists of a few stages and fields).
   */
  listBytes: FIELD_LIMITS.listBytes,
  /**
   * What archiving or bringing back a list may take the setting to: under the 256 KB snapshot, with
   * room for every list in use to be archived from a full setting, so neither is refused for size.
   */
  archiveBytes: 240 * 1024,
  /** One list as JSON. */
  oneListBytes: 12 * 1024,
  /** Fields in use on one list. */
  liveFields: 25,
  /** Fields on one list, archived ones included. */
  totalFields: 60,
  /** Stages in use on one list. */
  liveStages: 20,
  /** Stages on one list, archived ones included. */
  totalStages: 40,
  nameChars: 60,
  descriptionChars: 280,
  /** Records one add names by id. */
  addIds: 50,
  /** Records one add from a source (a view, a group, an idea's sign-ups, another list's stage) reads. */
  addFromSource: 2000,
  /** Entries a write commits in one transaction. */
  writePage: 200,
  /** Entries a sorted or filtered table reads, newest added first, before sorting in memory. */
  sortRead: 2000,
  /** Rows a table or a board column shows at once. */
  page: 50,
} as const;

/** `lst_` and 12 lowercase letters or digits. */
export const LIST_ID = /^lst_[a-z0-9]{12}$/;
/** `le_` and 40 hex: a hash of the brand, the list and the record (deterministicListEntryId). */
export const LIST_ENTRY_ID = /^le_[0-9a-f]{40}$/;

export function isListId(v: unknown): v is string {
  return typeof v === "string" && LIST_ID.test(v);
}

export function isListEntryId(v: unknown): v is string {
  return typeof v === "string" && LIST_ENTRY_ID.test(v);
}

/** The settings subject every list of a brand is kept under. */
export const LISTS_SUBJECT = "lists" as const;

/** The starting points New list offers, with fixed keys (kept on a list for counts). */
export const LIST_TEMPLATE_KEYS = ["blank", "beta_testers", "conference_contacts", "wholesale_accounts", "event_partners"] as const;
export type ListTemplateKey = (typeof LIST_TEMPLATE_KEYS)[number];

export function isListTemplateKey(v: unknown): v is ListTemplateKey {
  return typeof v === "string" && (LIST_TEMPLATE_KEYS as readonly string[]).includes(v);
}

/** How an entry came to be in a list. */
export const LIST_HOWS = ["hand", "paste", "view", "new_person", "vizzy", "repoint"] as const;
export type ListHow = (typeof LIST_HOWS)[number];

const ALNUM = "abcdefghijklmnopqrstuvwxyz0123456789";

/** `n` random lowercase letters and digits. */
function randomPart(n: number): string {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => ALNUM[b % ALNUM.length]).join("");
}

export const newListId = (): string => `lst_${randomPart(12)}`;
export const newStageId = (): string => `opt_${randomPart(8)}`;
export const newListFieldId = (): string => `fld_${randomPart(12)}`;

const Instant = z.string().refine(isCanonicalInstant, { message: "not a canonical instant" });
const UserId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const Label = z
  .string()
  .transform((s) => s.trim())
  .pipe(z.string().min(1).max(LIST_LIMITS.nameChars));

export const ListNameSchema = Label;
export const ListDescriptionSchema = z
  .string()
  .transform((s) => s.replace(/\s+/g, " ").trim())
  .pipe(z.string().max(LIST_LIMITS.descriptionChars));

/** One stage: a board's column, with what it means (its role). Archived, never removed. */
export interface ListStage {
  id: string;
  label: string;
  role: StageRole;
  archivedAt?: string | null;
}

export const ListStageSchema = z
  .object({
    id: z.string().regex(OPTION_ID),
    label: Label,
    role: z.enum(STAGE_ROLES),
    archivedAt: Instant.nullable().optional(),
  })
  .strict();

/**
 * One list, as an item of the `lists` setting. `key` is its id and `label` its name, as the settings
 * log names an item's. `object` is fixed once made. `stage` is the list's status field: its options
 * in board order, each with a role. `fields` are B's field shapes, each on the list's own object.
 * `version` goes up with each change, so a save made from an older copy answers `list_changed`.
 */
export interface ListDefinition {
  key: string;
  label: string;
  object: RecordFieldObject;
  description: string | null;
  stage: { options: ListStage[] };
  fields: RecordField[];
  /** The starting point it was made from, kept for counts. */
  template: ListTemplateKey | null;
  version: number;
  createdAt: string;
  createdBy: string | null;
  changedAt: string;
  changedBy: string | null;
  archivedAt?: string | null;
  archivedBy?: string | null;
  replacedBy?: string | null;
}

/** The problems with one list's shape, beyond its fields' own. */
export type ListProblem =
  | "no_live_stage"
  | "too_many_stages"
  | "too_many_live_stages"
  | "stage_id_twice"
  | "too_many_fields"
  | "too_many_live_fields"
  | "field_id_twice"
  | "too_many_options"
  | "wrong_object"
  | "field_not_allowed"
  | "list_too_large";

/** One list's problems, or none: its caps, its byte budget, one id per stage and field, and fields on its own object. */
export function listProblems(list: Pick<ListDefinition, "object" | "stage" | "fields">): ListProblem[] {
  const out = new Set<ListProblem>();
  const stages = list.stage?.options ?? [];
  const fields = list.fields ?? [];
  if (!stages.some((s) => !s.archivedAt)) out.add("no_live_stage");
  if (stages.length > LIST_LIMITS.totalStages) out.add("too_many_stages");
  if (stages.filter((s) => !s.archivedAt).length > LIST_LIMITS.liveStages) out.add("too_many_live_stages");
  if (new Set(stages.map((s) => s.id)).size !== stages.length) out.add("stage_id_twice");
  if (fields.length > LIST_LIMITS.totalFields) out.add("too_many_fields");
  if (fields.filter((f) => !f.archivedAt).length > LIST_LIMITS.liveFields) out.add("too_many_live_fields");
  if (new Set(fields.map((f) => f.key)).size !== fields.length) out.add("field_id_twice");
  if (fields.some((f) => (f.options?.length ?? 0) > FIELD_LIMITS.options)) out.add("too_many_options");
  if (fields.some((f) => f.object !== list.object)) out.add("wrong_object");
  // A list's fields are its own: never a raise preset, never read by Vizzy as text, never mid erase.
  if (fields.some((f) => f.preset !== undefined || f.vizzyReads !== undefined || f.erasingSince || f.erasedAt)) out.add("field_not_allowed");
  if (jsonBytes(list) > LIST_LIMITS.oneListBytes) out.add("list_too_large");
  return [...out];
}

export const ListDefinitionSchema = z
  .object({
    key: z.string().regex(LIST_ID),
    label: Label,
    object: z.enum(RECORD_FIELD_OBJECTS),
    description: ListDescriptionSchema.nullable(),
    stage: z.object({ options: z.array(ListStageSchema).min(1) }).strict(),
    fields: z.array(RecordFieldSchema),
    template: z.enum(LIST_TEMPLATE_KEYS).nullable(),
    version: z.number().int().min(1),
    createdAt: Instant,
    createdBy: UserId.nullable(),
    changedAt: Instant,
    changedBy: UserId.nullable(),
    archivedAt: Instant.nullable().optional(),
    archivedBy: UserId.nullable().optional(),
    replacedBy: z.string().nullable().optional(),
  })
  .strict()
  .superRefine((l, c) => {
    for (const p of listProblems(l as unknown as ListDefinition)) c.addIssue({ code: "custom", path: [], message: p });
  }) as unknown as z.ZodType<ListDefinition>;

/** Every list of a brand, as the setting holds it. */
export interface ListsSetting {
  items: ListDefinition[];
}

/** Why the brand's lists can't be saved: one of the caps. */
export type ListsProblem = "too_many_in_use" | "too_many" | "too_large" | "key_twice";

/** The caps the whole setting breaks, or none. */
export function listsProblems(items: readonly ListDefinition[]): ListsProblem[] {
  const out = new Set<ListsProblem>();
  if (items.filter((l) => !l.archivedAt).length > LIST_LIMITS.inUse) out.add("too_many_in_use");
  if (items.length > LIST_LIMITS.total) out.add("too_many");
  if (new Set(items.map((l) => l.key)).size !== items.length) out.add("key_twice");
  if (jsonBytes({ items }) > LIST_LIMITS.listBytes) out.add("too_large");
  return [...out];
}

/** A list's stages in use, in board order. */
export function liveStages(list: Pick<ListDefinition, "stage">): ListStage[] {
  return (list.stage?.options ?? []).filter((s) => !s.archivedAt);
}

/** A list's fields in use, in order. */
export function liveListFields(list: Pick<ListDefinition, "fields">): RecordField[] {
  return (list.fields ?? []).filter((f) => !f.archivedAt);
}

/** A stage by id, archived ones included, or null. */
export function stageById(list: Pick<ListDefinition, "stage">, id: string | null | undefined): ListStage | null {
  return (list.stage?.options ?? []).find((s) => s.id === id) ?? null;
}

/** The stage a new entry starts at when none is named: the first in use. */
export function firstStage(list: Pick<ListDefinition, "stage">): ListStage | null {
  return liveStages(list)[0] ?? null;
}

// --- Entries ---------------------------------------------------------------------------------

/** Who added an entry: ids only, never an address. */
export interface ListEntryActor {
  type: (typeof EVENT_ACTOR_TYPES)[number];
  id: string | null;
}

/** One record in one list, as `list_entries` holds it (read through forTenant(ctx).listEntries). */
export interface ListEntry {
  /** deterministicListEntryId: `le_` and a hash of the brand, the list and the record. */
  id: string;
  tenantId: string;
  listId: string;
  object: RecordFieldObject;
  /** The person's `ct_` id or the company's `co_` id. */
  recordId: string;
  /** Set on a person's entry (equal to recordId), null on a company's: what their erase finds. */
  personId: string | null;
  /** Set on a company's entry (equal to recordId), null on a person's. */
  companyId: string | null;
  /** The stage's option id. */
  stage: string;
  /** When it moved into that stage. */
  stageAt: string;
  /** The list's own values, by field id. */
  values: FieldValues;
  addedAt: string;
  addedBy: ListEntryActor;
  how: ListHow;
  updatedAt: string;
}

export const ListEntrySchema = z.object({
  id: z.string().regex(LIST_ENTRY_ID),
  tenantId: z.string().min(1),
  listId: z.string().regex(LIST_ID),
  object: z.enum(RECORD_FIELD_OBJECTS),
  recordId: z.string().min(1).max(200),
  personId: z.string().nullable(),
  companyId: z.string().nullable(),
  stage: z.string().regex(OPTION_ID),
  stageAt: Instant,
  values: FieldValuesSchema,
  addedAt: Instant,
  addedBy: z.object({ type: z.enum(EVENT_ACTOR_TYPES), id: z.string().max(200).nullable() }),
  how: z.enum(LIST_HOWS),
  updatedAt: Instant,
});

/** A record id as the list's object takes it: a person's `ct_` id or a company's `co_` id. */
export const COMPANY_RECORD_ID = /^co_[0-9a-f]{16,64}$/;
export const PERSON_RECORD_ID = /^ct_[0-9a-f]{40}$/;

export function isRecordIdFor(object: RecordFieldObject, id: unknown): id is string {
  return typeof id === "string" && (object === "person" ? PERSON_RECORD_ID : COMPANY_RECORD_ID).test(id);
}

/** Whether a string is a list field's id (B's shape). */
export function isListFieldId(v: unknown): v is string {
  return typeof v === "string" && FIELD_ID.test(v);
}
