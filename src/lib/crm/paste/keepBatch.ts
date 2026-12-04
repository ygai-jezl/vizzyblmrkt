import { z } from "zod";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { personIdOf } from "@/lib/audience/personSync";
import { linkedinKey, linkedinProfile } from "@/lib/audience/linkedin";
import { matchReasonWords } from "@/lib/audience/fieldMatch";
import { FIELD_LIMITS, FIELD_TYPE_LABEL, FIELD_TYPES, isVizzyFieldType, type FieldType, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";
import type { Contact } from "@/lib/types/contact";
import type { Company } from "@/lib/types/company";
import type { AgentAction } from "@/lib/types/agentAction";
import { missingOptions, planColumns, readKeepRows, withVizzyMatches, type ColumnPlan, type KeepRow, type PlanItem, type PlanLists } from "./keep";
import { meaningCheck, type MeaningDeps } from "./meaning";
import type { Sheet } from "./parse";
import { PASTE_LIMITS } from "./parse";
import type { RowReason } from "./words";

/**
 * Paste keeps everything (PASTE_KEEP_ALL_ENABLED): the card's second shape (v 2). It keeps the plan
 * for every column, each row it adds or fills, the raw cells by plan item (turned into values only
 * at Add, once the fields exist), and what the brand's records already hold, counted only.
 *
 * A row already here is kept only when it brings something new: a value for a field its record
 * has none for, a LinkedIn profile, or a firm, never a change to what is there. A LinkedIn only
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
  example: z.string().max(80).nullable(),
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
    here: z.boolean(),
    fold: z.boolean(),
  }),
  z.object({ row: z.number().int().min(2), kind: z.literal("company"), domain: z.string().min(1), name: z.string().nullable(), here: z.boolean() }),
]);

export const KeepProposalSchema = z.object({
  v: z.literal(3),
  source: z.string().min(1).max(PASTE_LIMITS.sourceChars),
  rows: z.array(RowSchema).max(PASTE_LIMITS.rows * 2),
  /** Raw cells by plan item id, each a map from a row's index in `rows` to the cell. */
  cells: z.record(z.string(), z.record(z.string().regex(/^(0|[1-9]\d*)$/), z.string().max(FIELD_LIMITS.textChars))),
  plan: z.object({
    items: z.array(PlanItemSchema).max(PASTE_LIMITS.columns),
    read: z.array(z.object({ header: z.string(), as: z.string() })),
    left: z.array(z.string()),
    linkedin: z.boolean(),
  }),
});
export type KeepProposal = z.infer<typeof KeepProposalSchema>;
export type KeepStoredRow = KeepProposal["rows"][number];

export const KeepBasisExtraSchema = z.object({
  fills: z.object({ people: z.number().int().min(0), companies: z.number().int().min(0), values: z.number().int().min(0) }),
  cut: z.boolean(),
});

/** A plan item as the sheet shows it. */
export interface PlanItemView {
  id: string;
  headers: string[];
  object: RecordFieldObject;
  kind: PlanItem["kind"];
  fieldLabel: string | null;
  /** Why it matched, in a sentence; empty for a new field. */
  why: string;
  label: string;
  type: FieldType;
  typeLabel: string;
  options: number;
  ticked: boolean;
  filled: number;
  example: string | null;
  /** Vizzy can read it: a People field of a type Vizzy reads, or a People text field. Never a firm's, never a link. */
  vizzy: boolean;
}

export interface KeepView {
  items: PlanItemView[];
  /** Fields in use on each list, and how many a full Add would make (every ticked new field). */
  budget: Record<RecordFieldObject, { live: number; adds: number; limit: number }>;
  fills: { people: number; companies: number; values: number };
  linkedinOnly: number;
  cut: boolean;
}

/** Whether Vizzy reads a field like this: a People field of a type it reads, or a People text field it is let read. */
export function vizzyWouldRead(object: RecordFieldObject, type: FieldType): boolean {
  return object === "person" && (isVizzyFieldType(type) || type === "text");
}

export function planItemView(it: PlanItem): PlanItemView {
  const why = it.fieldLabel && it.reason ? matchReasonWords({ reason: it.reason, ...(it.overlap ? { overlap: it.overlap } : {}), ...(it.word ? { word: it.word } : {}) }, it.headers.join(", "), it.fieldLabel) : "";
  return {
    id: it.id,
    headers: it.headers,
    object: it.object,
    kind: it.kind,
    fieldLabel: it.fieldLabel,
    why,
    label: it.label,
    type: it.type,
    typeLabel: FIELD_TYPE_LABEL[it.type],
    options: it.options.length,
    ticked: it.ticked,
    filled: it.filled,
    example: it.example,
    vizzy: vizzyWouldRead(it.object, it.type),
  };
}

/** The sheet's view of a stored plan, with the field counts as they are now. */
export function keepViewOf(p: KeepProposal, extra: z.infer<typeof KeepBasisExtraSchema> | null, lists: PlanLists): KeepView {
  const live = (o: RecordFieldObject) => lists[o].filter((f) => !f.archivedAt).length;
  const adds = (o: RecordFieldObject) => p.plan.items.filter((i) => i.object === o && i.kind === "new" && i.ticked).length;
  return {
    items: p.plan.items.map((i) => planItemView(i as PlanItem)),
    budget: {
      person: { live: live("person"), adds: adds("person"), limit: FIELD_LIMITS.liveFields },
      company: { live: live("company"), adds: adds("company"), limit: FIELD_LIMITS.liveFields },
    },
    fills: extra?.fills ?? { people: 0, companies: 0, values: 0 },
    linkedinOnly: p.rows.filter((r) => r.kind === "person" && !r.email && !r.phone && !!r.linkedin).length,
    cut: extra?.cut ?? false,
  };
}

/** The values a row would fill on a record that has some: cells whose field it has no value for. */
function fillCount(cells: Record<string, string>, items: readonly PlanItem[], held: Record<string, unknown> | undefined): number {
  let n = 0;
  for (const [id, raw] of Object.entries(cells)) {
    if (!raw.trim()) continue;
    const it = items.find((i) => i.id === id);
    if (!it) continue;
    const key = it.kind === "new" ? null : it.fieldKey;
    if (!key || held?.[key] === undefined) n += 1;
  }
  return n;
}

export interface KeepRead {
  plan: ColumnPlan;
  rows: KeepProposal["rows"];
  cells: KeepProposal["cells"];
  /** Rows left out, and rows already here with nothing new, by number and reason. */
  left: Array<{ row: number; reason: RowReason }>;
  already: { people: number; companies: number };
  fills: { people: number; companies: number; values: number };
  cut: boolean;
}

/**
 * Read a sheet the keep-all way: the plan (with Vizzy's advice unless `meaning: false`), every row,
 * and what is already here. Pure apart from reading the brand's records and the one model call.
 */
export async function readKeep(
  ctx: TenantContext,
  sheet: Sheet,
  lists: PlanLists,
  deps: { db?: MeaningDeps["db"]; meaning?: false | MeaningDeps } = {},
): Promise<KeepRead> {
  let plan = planColumns(sheet, lists);
  if (deps.meaning !== false && plan.items.some((i) => i.kind === "new")) {
    const samples = new Map<string, string[]>();
    plan.dest.forEach((d, i) => {
      if (d.kind !== "item") return;
      const id = plan.items[d.item]!.id;
      const list = samples.get(id) ?? [];
      for (const r of sheet.rows) if (typeof r.cells[i] === "string" && r.cells[i]!.trim() && list.length < 8) list.push(r.cells[i]!.trim());
      samples.set(id, list);
    });
    const matches = await meaningCheck(ctx, { items: plan.items, samples, lists }, { db: deps.db, ...(deps.meaning ? deps.meaning : {}) }).catch(() => []);
    if (matches.length) plan = withVizzyMatches(plan, matches, lists);
  }
  const read = readKeepRows(sheet, plan);

  const repo = forTenant(ctx, deps.db);
  const here = await Promise.all(
    read.rows.map(async (r): Promise<Contact | Company | null> => (r.kind === "person" ? repo.contacts.getById(personIdOf(ctx.tenantId, r.key)) : repo.companies.getById(deterministicCompanyId(ctx.tenantId, r.domain)))),
  );
  const folds = await Promise.all(
    read.rows.map(async (r) => {
      if (r.kind !== "person" || !r.linkedin || (!r.email && !r.phone)) return false;
      const profile = linkedinProfile(r.linkedin);
      if (!profile) return false;
      const li = await repo.contacts.getById(personIdOf(ctx.tenantId, linkedinKey(profile)));
      return !!li;
    }),
  );

  const rows: KeepProposal["rows"] = [];
  const cells: KeepProposal["cells"] = {};
  const already = { people: 0, companies: 0 };
  const fills = { people: 0, companies: 0, values: 0 };
  const left: KeepRead["left"] = [...read.left];
  read.rows.forEach((r: KeepRow, i) => {
    const held = here[i];
    const fold = folds[i] ?? false;
    let keep = true;
    if (held) {
      let n = fillCount(r.cells, plan.items, (held as { fields?: Record<string, unknown> }).fields);
      if (r.kind === "person") {
        const c = held as Contact;
        if (r.linkedin && !c.linkedin) n += 1;
        if (r.firm && !c.companyId) n += 1;
      }
      if (n === 0 && !fold) {
        keep = false;
        if (r.kind === "person") already.people += 1;
        else already.companies += 1;
        left.push({ row: r.row, reason: r.kind === "person" ? "in_people" : "in_companies" });
      } else {
        fills.values += n;
        if (r.kind === "person") fills.people += 1;
        else fills.companies += 1;
      }
    }
    if (!keep) return;
    const index = String(rows.length);
    rows.push(
      r.kind === "person"
        ? { row: r.row, kind: "person", email: r.email, phone: r.phone, linkedin: r.linkedin, firstName: r.firstName, lastName: r.lastName, firm: r.firm, here: !!held, fold }
        : { row: r.row, kind: "company", domain: r.domain, name: r.name, here: !!held },
    );
    for (const [id, v] of Object.entries(r.cells)) (cells[id] ??= {})[index] = v;
  });
  return { plan, rows, cells, left, already, fills, cut: read.cut };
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
