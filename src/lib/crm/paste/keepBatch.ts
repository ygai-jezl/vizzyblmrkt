import { z } from "zod";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { personIdOf } from "@/lib/audience/personSync";
import { linkedinKey, linkedinProfile, type LinkedInProfile } from "@/lib/audience/linkedin";
import { linkedinHolders } from "@/lib/audience/linkedinHolders";
import { isCompanyId } from "@/lib/audience/paths";
import { matchReasonWords, optionOverlap, type MatchReason } from "@/lib/audience/fieldMatch";
import { FIELD_LIMITS, FIELD_TYPE_LABEL, FIELD_TYPES, isVizzyFieldType, vizzyReadsCompanyField, vizzyReadsField, type FieldType, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";
import type { Contact } from "@/lib/types/contact";
import type { Company } from "@/lib/types/company";
import type { AgentAction } from "@/lib/types/agentAction";
import { joinWithinPaste, missingOptions, partsOf, planColumns, readKeepRows, rowKeys, withVizzyMatches, type ColumnPlan, type HeldOnRows, type KeepPersonRow, type KeepRow, type KeepRowNote, type PlanItem, type PlanLists } from "./keep";
import { meaningCheck, type MeaningDeps } from "./meaning";
import type { Sheet } from "./parse";
import { PASTE_LIMITS } from "./parse";
import { COMPANY_VIZZY_NOTE, type RowReason } from "./words";
import { PasteExistingIds, PasteListTarget } from "./listTarget";
import { boardValues, PasteBoardTarget, type BoardFill } from "./board";

/**
 * Paste keeps everything (PASTE_KEEP_ALL_ENABLED): the card's keep-all shape (v 3). It keeps the plan
 * for every column, each row it adds or fills, the raw cells by plan item (turned into values only
 * at Add, once the fields exist), and what the brand's records already hold, counted only.
 *
 * A row already here is kept only when it brings something new: a value for a field its record
 * has none for, a LinkedIn profile, a firm, or a name, never a change to what is there. A LinkedIn only
 * person who now comes with an email is joined to them at Add (`fold`).
 */

const PlanItemSchema = z.object({
  id: z.string().regex(/^c\d{1,3}$/),
  headers: z.array(z.string().max(PASTE_LIMITS.headerChars * 2)).min(1).max(PASTE_LIMITS.columns),
  object: z.enum(["person", "company"]),
  kind: z.enum(["existing", "new", "ask"]),
  fieldKey: z.string().nullable(),
  fieldLabel: z.string().nullable(),
  reason: z.string().nullable(),
  overlap: z.object({ matched: z.number().int().min(0), of: z.number().int().min(0) }).optional(),
  word: z.string().max(80).optional(),
  label: z.string().min(1).max(FIELD_LIMITS.labelChars),
  type: z.enum(FIELD_TYPES),
  options: z.array(z.string().max(FIELD_LIMITS.labelChars)).max(FIELD_LIMITS.options),
  vizzyReads: z.boolean(),
  ticked: z.boolean(),
  filled: z.number().int().min(0),
  /** A person's column whose values are all on rows with nobody to reach. */
  nobody: z.literal(true).optional(),
  example: z.string().max(80).nullable(),
  defaultUse: z.enum(["existing", "new"]).optional(),
  conflicts: z.number().int().min(0).optional(),
  /** A firm's column asked against a People field (PASTE_COLUMN_CHECK_ENABLED): the list that field is on. */
  fieldObject: z.enum(["person", "company"]).optional(),
  /** A place on a list with both kinds of row: which of them it takes. */
  rows: z.enum(["people", "firms"]).optional(),
});

const RowSchema = z.discriminatedUnion("kind", [
  z.object({
    row: z.number().int().min(2),
    kind: z.literal("person"),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    linkedin: z.string().nullable(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    firm: z.string().nullable(),
    /** The firm's name on the row, kept only on a card that puts people on the board (for their Firm). */
    firmName: z.string().min(1).max(200).optional(),
    here: z.boolean(),
    fold: z.boolean(),
    /** A person already in People this row fills, found by their LinkedIn. */
    target: z.string().optional(),
  }),
  z.object({ row: z.number().int().min(2), kind: z.literal("company"), domain: z.string().min(1), name: z.string().nullable(), here: z.boolean() }),
]);

const CompanyId = z.string().refine((id) => id.startsWith("co_") && isCompanyId(id));

export const KeepProposalSchema = z.object({
  v: z.literal(3),
  source: z.string().min(1).max(PASTE_LIMITS.sourceChars),
  rows: z.array(RowSchema).max(PASTE_LIMITS.rows * 2),
  /** Raw cells by plan item id, each a map from a row's index in `rows` to the cell. */
  cells: z.record(z.string(), z.record(z.string().regex(/^(0|[1-9]\d*)$/), z.string().max(FIELD_LIMITS.textChars))),
  plan: z.object({
    items: z.array(PlanItemSchema).max(PASTE_LIMITS.columns),
    read: z.array(z.object({ header: z.string(), as: z.string(), example: z.string().max(80).optional() })),
    left: z.array(z.string()),
    linkedin: z.boolean(),
    /** Paste shows what goes where: columns with values and no name, each with an example, left out. */
    unnamed: z.array(z.object({ column: z.number().int().min(1).max(PASTE_LIMITS.columns), example: z.string().max(80).nullable() })).max(PASTE_LIMITS.columns).optional(),
    /** Paste shows what goes where: rows had more cells than the header has names. */
    wider: z.object({ names: z.number().int().min(1), cells: z.number().int().min(1) }).optional(),
  }),
  /** Add them to a list (LISTS_ENABLED): the list and stage everyone on the card joins. */
  list: PasteListTarget.optional(),
  /** With a list: the rows already here with nothing new, by record id only, which join it too. */
  existing: PasteExistingIds.optional(),
  /** Put them on the board (RAISE_REASONS_ENABLED): the Stage option every person on the card starts at. */
  board: PasteBoardTarget.optional(),
  /**
   * A list of investors (RAISE_BRIEF_ENABLED), pasted from the investor board or Find investors: every
   * firm on the card is marked as one. These are the ones in Companies already that aren't yet, by
   * record id only, whether or not the list has anything else new for them.
   */
  investors: z.array(CompanyId).max(PASTE_LIMITS.rows).optional(),
});
export type KeepProposal = z.infer<typeof KeepProposalSchema>;
export type KeepStoredRow = KeepProposal["rows"][number];

export const KeepBasisExtraSchema = z.object({
  fills: z.object({ people: z.number().int().min(0), companies: z.number().int().min(0), values: z.number().int().min(0) }),
  cut: z.boolean(),
  /** Firms on the card whose Name isn't kept: it isn't sure to be theirs. */
  namesLeft: z.number().int().min(1).optional(),
  notes: z.array(z.object({ row: z.number().int().min(2), note: z.enum(["joined_in_paste", "same_linkedin", "linkedin_elsewhere", "kept_apart_consent"]) })).max(200).default([]),
});

/** A plan item as the sheet shows it. */
export interface PlanItemView {
  id: string;
  headers: string[];
  object: RecordFieldObject;
  kind: PlanItem["kind"];
  fieldLabel: string | null;
  /** A firm's column asked against a People field: "person" (the field the brand has is on People). */
  fieldObject?: RecordFieldObject;
  /** A place on a list with both kinds of row: which of them it takes. */
  rows?: PlanItem["rows"];
  /** Why it matched, in a sentence; empty for a new field. */
  why: string;
  label: string;
  type: FieldType;
  typeLabel: string;
  options: number;
  ticked: boolean;
  filled: number;
  /** A person's column whose values are all on rows with nobody to reach. */
  nobody?: true;
  example: string | null;
  /** Vizzy would read it, by the rules in force now (People fields only, the Vizzy field switches, its type). */
  vizzy: boolean;
  /** Why Vizzy won't read it, when that isn't plain (a company field). */
  vizzyNote: string | null;
  /**
   * A new text field Vizzy could read once ticked, under the switches in force: the sheet offers a
   * Vizzy reads box for it, which starts as `vizzyDefault` (the plan's vizzyReads).
   */
  vizzyToggle: boolean;
  vizzyDefault: boolean;
  /** For an ask: what Add does unless the admin chooses. */
  defaultUse: "existing" | "new";
  /** Rows where two of its columns disagreed: the first value is kept. */
  conflicts: number;
  /**
   * For each choice that fills a field with options: its options now, how many this adds, the cap,
   * and values that won't fit. The sheet shows the one for the choice picked.
   */
  optionBudgets: { existing: OptionBudget | null; new: OptionBudget | null };
}

export interface OptionBudget {
  field: string;
  now: number;
  adds: number;
  limit: number;
  overflow: string[];
}

export interface KeepView {
  items: PlanItemView[];
  /** Fields in use on each list, and how many a full Add would make (every ticked new field). */
  budget: Record<RecordFieldObject, { live: number; adds: number; limit: number }>;
  fills: { people: number; companies: number; values: number };
  linkedinOnly: number;
  cut: boolean;
  /** Firms on the card whose Name isn't kept, as it doesn't look like their web address. */
  namesLeft?: number;
  /** Rows whose LinkedIn was joined to another row, left off, or kept apart, with why. */
  notes: Array<{ row: number; note: KeepRowNote }>;
  /** Paste shows what goes where: columns with values and no name, left out, each with an example. */
  unnamed?: Array<{ column: number; example: string | null }>;
  /** Paste shows what goes where: rows had more cells than the header has names. */
  wider?: { names: number; cells: number };
}

/**
 * The Vizzy switches in force, from the server (AUDIENCE_VIZZY_FIELDS_ENABLED,
 * AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED, VIZZY_COMPANY_FIELDS_ENABLED).
 */
export interface VizzyFlags {
  fields: boolean;
  textFields: boolean;
  /** Vizzy reads Companies fields too. Left out: it doesn't. */
  companies?: boolean;
}

/** Why Vizzy can't read a firm's field (in words.ts, which the help quotes). */
export { COMPANY_VIZZY_NOTE };

/**
 * Whether Vizzy would read what an item fills, by the rules in force: for a field the brand has,
 * its real type and its "Vizzy can read this field" (vizzyReadsField, vizzyReadsCompanyField); for
 * a new field, the type it would have, a text field being let read when made. A firm's field only
 * while Vizzy reads company fields.
 */
export function vizzyWouldRead(it: Pick<PlanItem, "object" | "type" | "vizzyReads">, existing: RecordField | null, flags: VizzyFlags): boolean {
  if (!flags.fields || (it.object === "company" && !flags.companies)) return false;
  if (existing) return it.object === "company" ? vizzyReadsCompanyField(existing, flags.textFields) : vizzyReadsField(existing, flags.textFields);
  return isVizzyFieldType(it.type) || (it.type === "text" && it.vizzyReads && flags.textFields);
}

export function planItemView(it: PlanItem, ctx: { lists: PlanLists; cells: KeepProposal["cells"]; flags: VizzyFlags }): PlanItemView {
  const why = it.fieldLabel && it.reason ? matchReasonWords({ reason: it.reason as MatchReason, ...(it.overlap ? { overlap: it.overlap } : {}), ...(it.word ? { word: it.word } : {}) }, it.headers.join(", "), it.fieldLabel) : "";
  const defaultUse = it.kind === "ask" ? (it.defaultUse ?? "existing") : it.kind === "existing" ? "existing" : "new";
  const theirs = it.fieldKey ? (ctx.lists[it.fieldObject ?? it.object].find((f) => f.key === it.fieldKey && !f.archivedAt) ?? null) : null;
  const existing = defaultUse === "existing" ? theirs : null;
  const raws = Object.values(ctx.cells[it.id] ?? {});
  const optionBudgets: PlanItemView["optionBudgets"] = { existing: null, new: null };
  if (theirs && ["select", "multi_select", "status"].includes(theirs.type)) {
    const now = theirs.options?.length ?? 0;
    const adds = optionsToAdd(theirs, raws);
    const room = Math.max(0, FIELD_LIMITS.options - now);
    optionBudgets.existing = { field: theirs.label, now, adds: Math.min(adds.length, room), limit: FIELD_LIMITS.options, overflow: adds.slice(room) };
  }
  if (it.kind !== "existing" && (it.type === "select" || it.type === "multi_select")) {
    optionBudgets.new = { field: it.label, now: 0, adds: it.options.length, limit: FIELD_LIMITS.options, overflow: [] };
  }
  return {
    id: it.id,
    headers: it.headers,
    object: it.object,
    kind: it.kind,
    fieldLabel: it.fieldLabel,
    ...(it.fieldObject && it.fieldObject !== it.object ? { fieldObject: it.fieldObject } : {}),
    ...(it.rows ? { rows: it.rows } : {}),
    why,
    label: it.label,
    type: existing?.type ?? it.type,
    typeLabel: FIELD_TYPE_LABEL[existing?.type ?? it.type],
    options: it.options.length,
    ticked: it.ticked,
    filled: it.filled,
    ...(it.nobody ? { nobody: true as const } : {}),
    example: it.example,
    vizzy: vizzyWouldRead(it, existing, ctx.flags),
    vizzyNote: it.object === "company" && !ctx.flags.companies ? COMPANY_VIZZY_NOTE : null,
    vizzyToggle: it.kind !== "existing" && it.type === "text" && ctx.flags.fields && ctx.flags.textFields && (it.object === "person" || ctx.flags.companies === true),
    vizzyDefault: it.vizzyReads,
    defaultUse,
    conflicts: it.conflicts ?? 0,
    optionBudgets,
  };
}

/** The sheet's view of a stored plan, with the field counts as they are now. */
export function keepViewOf(p: KeepProposal, extra: z.infer<typeof KeepBasisExtraSchema> | null, lists: PlanLists, flags: VizzyFlags = { fields: false, textFields: false }): KeepView {
  const live = (o: RecordFieldObject) => lists[o].filter((f) => !f.archivedAt).length;
  const adds = (o: RecordFieldObject) => p.plan.items.filter((i) => i.object === o && ((i.kind === "new" && i.ticked) || (i.kind === "ask" && i.defaultUse === "new"))).length;
  return {
    items: p.plan.items.map((i) => planItemView(i as PlanItem, { lists, cells: p.cells, flags })),
    budget: {
      person: { live: live("person"), adds: adds("person"), limit: FIELD_LIMITS.liveFields },
      company: { live: live("company"), adds: adds("company"), limit: FIELD_LIMITS.liveFields },
    },
    fills: extra?.fills ?? { people: 0, companies: 0, values: 0 },
    linkedinOnly: p.rows.filter((r) => r.kind === "person" && !r.email && !r.phone && !!r.linkedin && !r.target).length,
    cut: extra?.cut ?? false,
    ...(extra?.namesLeft ? { namesLeft: extra.namesLeft } : {}),
    notes: extra?.notes ?? [],
    ...(p.plan.unnamed?.length ? { unnamed: p.plan.unnamed } : {}),
    ...(p.plan.wider ? { wider: p.plan.wider } : {}),
  };
}

/**
 * The object an item writes to unless the admin chooses otherwise: its own, or for a firm's column
 * asked against a People field, the side its default picks.
 */
function defaultObject(it: PlanItem): RecordFieldObject {
  return it.fieldObject && it.fieldObject !== it.object && (it.defaultUse ?? "new") === "existing" ? it.fieldObject : it.object;
}

/**
 * The values a row would fill on a record that has some: cells whose field it has no value for, as
 * the card starts (`n`), and those only a choice on it would fill (`other`): a new field that starts
 * unticked, or the other side of a firm's column asked against a People field. Either keeps the row.
 */
function fillCount(cells: Record<string, string>, items: readonly PlanItem[], held: Record<string, unknown> | undefined, object: RecordFieldObject): { n: number; other: number } {
  let n = 0;
  let other = 0;
  for (const [id, raw] of Object.entries(cells)) {
    if (!raw.trim()) continue;
    const it = items.find((i) => i.id === id);
    if (!it) continue;
    if (it.kind === "new" && !it.ticked) {
      other += 1;
      continue;
    }
    const cross = !!it.fieldObject && it.fieldObject !== it.object;
    if (defaultObject(it) !== object) {
      // The other side of the question: the People field, filled only where it is empty.
      if (cross && it.fieldObject === object && it.fieldKey && held?.[it.fieldKey] === undefined) other += 1;
      continue;
    }
    // A new field here by default, so nobody has a value in it yet: a new item, a question that
    // starts at a new field, or one whose own field is on the other list.
    const makesNew = it.kind === "new" || (cross ? it.fieldObject !== object : it.kind === "ask" && it.defaultUse === "new");
    if (makesNew || !it.fieldKey || held?.[it.fieldKey] === undefined) n += 1;
  }
  return { n, other };
}

/** The fields a row's own cells fill, by key (an existing field's; a new field has no key yet). */
function columnKeys(cells: Record<string, string>, items: readonly PlanItem[]): Record<string, true> {
  const out: Record<string, true> = {};
  for (const [id, raw] of Object.entries(cells)) {
    const key = raw.trim() ? items.find((i) => i.id === id && i.kind !== "new" && (!i.fieldObject || i.fieldObject === i.object))?.fieldKey : null;
    if (key) out[key] = true;
  }
  return out;
}

export interface KeepRead {
  plan: ColumnPlan;
  rows: KeepProposal["rows"];
  cells: KeepProposal["cells"];
  /** Rows left out, and rows already here with nothing new, by number and reason. */
  left: Array<{ row: number; reason: RowReason }>;
  /** The record ids of the rows already here with nothing new (they join a list the card names). */
  hereIds: Record<RecordFieldObject, string[]>;
  /** Every firm on the list that is here already and isn't marked as an investor (RAISE_BRIEF_ENABLED). */
  unmarked: string[];
  already: { people: number; companies: number };
  fills: { people: number; companies: number; values: number };
  cut: boolean;
  /** Firms among `rows` whose Name isn't kept, and who have none. */
  namesLeft: number;
  notes: Array<{ row: number; note: KeepRowNote }>;
}

/** A read made once for each thing it is asked about. */
function onceFor<K, T>(read: (k: K) => Promise<T>, key: (k: K) => string = String): (k: K) => Promise<T> {
  const got = new Map<string, Promise<T>>();
  return (k) => {
    const id = key(k);
    if (!got.has(id)) got.set(id, read(k));
    return got.get(id)!;
  };
}

/**
 * Read a sheet the keep-all way: the plan (with Vizzy's advice unless `meaning: false`), every row,
 * and what is already here. Pure apart from reading the brand's records and the one model call.
 */
export async function readKeep(
  ctx: TenantContext,
  sheet: Sheet,
  lists: PlanLists,
  deps: { db?: MeaningDeps["db"]; meaning?: false | MeaningDeps; check?: boolean } = {},
  /** Put them on the board: someone already here whose Stage or Firm it would fill brings something new. */
  board: BoardFill | null = null,
): Promise<KeepRead> {
  const repo = forTenant(ctx, deps.db);
  const personOf = onceFor((id: string) => repo.contacts.getById(id));
  const firmOf = onceFor((id: string) => repo.companies.getById(id));
  const holdersOf = onceFor((profile: LinkedInProfile) => linkedinHolders(repo.contacts, profile, 3), linkedinKey);
  /** Who a row is about: whoever else has the profile, when that is all it has to reach them by. */
  const personOn = async (key: string, profile: LinkedInProfile | null) => {
    const id = personIdOf(ctx.tenantId, key);
    return (profile && (await holdersOf(profile)).find((h) => h.id !== id)) || personOf(id);
  };
  const held: HeldOnRows = new Map(
    await Promise.all(
      rowKeys(sheet, lists).map(async ({ cells, person, profile, company }) => {
        const [p, c] = await Promise.all([person ? personOn(person, profile) : null, company ? firmOf(deterministicCompanyId(ctx.tenantId, company)) : null]);
        return [cells, { ...(p ? { person: p.fields ?? {} } : {}), ...(c ? { company: c.fields ?? {} } : {}) }] as const;
      }),
    ),
  );
  let plan = planColumns(sheet, lists, { check: deps.check === true, held });
  if (deps.meaning !== false && plan.items.some((i) => i.kind === "new")) {
    // Values of every column, kept here; only a choice or number column's go to the check (a text
    // or link column can hold people's names or addresses).
    const local = new Map(
      plan.items.map((it, at) => {
        const values = plan.from[at]!.ways.flatMap((w) => w.columns).flatMap((i) => sheet.rows.map((r) => r.cells[i]?.trim() ?? ""));
        return [it.id, values.filter(Boolean).slice(0, 20)] as const;
      }),
    );
    const sent = new Map([...local].filter(([id]) => ["select", "multi_select", "number"].includes(plan.items.find((x) => x.id === id)?.type ?? "")).map(([id, v]) => [id, v.slice(0, 8)] as const));
    const matches = await meaningCheck(ctx, { items: plan.items, samples: sent, lists }, { db: deps.db, ...(deps.meaning ? deps.meaning : {}) }).catch(() => []);
    // A field with options is suggested only when the column's values really are its options.
    const real = matches.filter((m) => {
      const it = plan.items.find((x) => x.id === m.item);
      const f = it ? lists[it.object].find((x) => x.key === m.fieldKey) : undefined;
      if (!it || !f) return false;
      if (!["select", "multi_select", "status"].includes(f.type)) return true;
      const o = optionOverlap((local.get(it.id) ?? []).flatMap(partsOf), f);
      return o.of > 0 && o.matched / o.of >= 0.3;
    });
    if (real.length) plan = withVizzyMatches(plan, real, lists);
  }
  const read = readKeepRows(sheet, plan);

  const notes: KeepRead["notes"] = [];
  // One person per LinkedIn profile across People too. A profile already on someone with an email:
  // a row with only that profile fills them; a row with another email keeps its own person and
  // leaves the profile off. A LinkedIn only person whose email now comes on a row joins them at
  // Add, unless consent was recorded on them (kept apart, said on the card).
  await Promise.all(
    read.rows.map(async (r): Promise<void> => {
      if (r.kind !== "person" || !r.linkedin) return;
      r.fold = await foldOf(r);
    }),
  );
  // Then one person per profile within the paste, with what People said already applied.
  const within = joinWithinPaste(read.rows);
  notes.push(...within.notes);
  read.rows = within.rows;
  async function foldOf(r: KeepPersonRow): Promise<boolean> {
    {
      const profile = linkedinProfile(r.linkedin);
      if (!profile) return false;
      const liId = personIdOf(ctx.tenantId, linkedinKey(profile));
      const ownId = personIdOf(ctx.tenantId, r.key);
      const [holders, li] = await Promise.all([holdersOf(profile), personOf(liId)]);
      const others = holders.filter((h) => h.id !== ownId && h.id !== liId);
      if (!r.email && !r.phone) {
        if (others.length) r.target = others[0]!.id;
        return false;
      }
      if (others.length) {
        r.linkedin = null;
        notes.push({ row: r.row, note: "linkedin_elsewhere" });
        return false;
      }
      if (!li || li.id === ownId) return false;
      if (li.consent && Object.keys(li.consent).length) {
        // Kept apart: the profile stays on the LinkedIn only person alone, never on two records.
        r.linkedin = null;
        notes.push({ row: r.row, note: "kept_apart_consent" });
        return false;
      }
      return true;
    }
  }
  const here = await Promise.all(
    read.rows.map(async (r): Promise<Contact | Company | null> =>
      r.kind === "person" ? personOf(r.target ?? personIdOf(ctx.tenantId, r.key)) : firmOf(deterministicCompanyId(ctx.tenantId, r.domain)),
    ),
  );

  const rows: KeepProposal["rows"] = [];
  const cells: KeepProposal["cells"] = {};
  const already = { people: 0, companies: 0 };
  const fills = { people: 0, companies: 0, values: 0 };
  const left: KeepRead["left"] = [...read.left];
  const hereIds: KeepRead["hereIds"] = { person: [], company: [] };
  const unmarked = new Set<string>();
  let namesLeft = 0;
  read.rows.forEach((r: KeepRow, i) => {
    const held = here[i];
    const fold = r.kind === "person" && r.fold === true;
    let keep = true;
    if (held && r.kind === "company" && !(held as Company).investor) unmarked.add(held.id);
    if (held) {
      const count = fillCount(r.cells, plan.items, (held as { fields?: Record<string, unknown> }).fields, r.kind);
      let n = count.n;
      if (r.kind === "person") {
        const c = held as Contact;
        if (r.linkedin && !c.linkedin) n += 1;
        if (r.firm && !c.companyId) n += 1;
        if (r.firstName && !c.firstName) n += 1;
        if (r.lastName && !c.lastName) n += 1;
        if (board) n += Object.keys(boardValues(board, r, columnKeys(r.cells, plan.items), c.fields as Record<string, unknown> | undefined)).length;
      } else if (r.name && !(held as Company).name) n += 1;
      if (n === 0 && count.other === 0 && !fold) {
        keep = false;
        if (r.kind === "person") already.people += 1;
        else already.companies += 1;
        left.push({ row: r.row, reason: r.kind === "person" ? "in_people" : "in_companies" });
        if (!hereIds[r.kind].includes(held.id)) hereIds[r.kind].push(held.id);
      } else if (n || fold) {
        fills.values += n;
        if (r.kind === "person") fills.people += 1;
        else fills.companies += 1;
      }
    }
    if (!keep) return;
    if (r.kind === "company" && r.nameLeft && !(held as Company | null)?.name) namesLeft += 1;
    const index = String(rows.length);
    rows.push(
      r.kind === "person"
        ? {
            row: r.row,
            kind: "person",
            email: r.email,
            phone: r.phone,
            linkedin: r.linkedin,
            firstName: r.firstName,
            lastName: r.lastName,
            firm: r.firm,
            ...(board && r.firmName ? { firmName: r.firmName.slice(0, 200) } : {}),
            here: !!held,
            fold,
            ...(r.target ? { target: r.target } : {}),
          }
        : { row: r.row, kind: "company", domain: r.domain, name: r.name, here: !!held },
    );
    for (const [id, v] of Object.entries(r.cells)) (cells[id] ??= {})[index] = v;
  });
  return { plan, rows, cells, left, hereIds, unmarked: [...unmarked], already, fills, cut: read.cut, namesLeft, notes: notes.sort((a, b) => a.row - b.row) };
}

/** A fresh lists' check of how many options an existing option field would gain (for the budget line). */
export function optionsToAdd(field: RecordField, raws: readonly string[]): string[] {
  const out = new Map<string, string>();
  for (const raw of raws) for (const o of missingOptions(field, raw)) if (!out.has(o.toLowerCase())) out.set(o.toLowerCase(), o);
  return [...out.values()];
}

/** Whether a stored card is the keep-all shape. */
export function isKeepProposal(a: Pick<AgentAction, "proposal">): boolean {
  return (a.proposal as { v?: unknown } | null)?.v === 3;
}
