import { commitSettingsChange, readSetting, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { jsonBytes } from "@/lib/ontology/events";
import { getSettingsVersion } from "@/lib/settings/history";
import { sameItem } from "@/lib/settings/archive";
import { hasOptions, type RecordField } from "@/lib/types/recordField";
import {
  isListId,
  LIST_LIMITS,
  ListDefinitionSchema,
  ListDescriptionSchema,
  ListNameSchema,
  listProblems,
  listsProblems,
  LISTS_SUBJECT,
  ListStageSchema,
  newListId,
  type ListDefinition,
  type ListsSetting,
  type ListStage,
  type ListTemplateKey,
} from "@/lib/types/list";
import type { RecordFieldObject } from "@/lib/types/recordField";
import { listFromTemplate } from "./templates";

/**
 * Every list of a brand (piece E, LISTS_ENABLED) is one item of the settings subject `lists`, kept in
 * the regional `list_definitions` and saved only through commitSettingsChange, so every save is one
 * settings version holding the whole setting (decision 3). Admins make and change lists (decision 4).
 *
 * - A list, a stage, a field and an option are archived, never removed; a field's type and a list's
 *   object are fixed once made (a different type is a new field).
 * - Caps: 50 lists in use and 200 in all a brand, the setting under 200 KB, one list under 12 KB,
 *   25 live fields and 60 in all, 20 live stages and 40 in all.
 * - A save whose setting moved on reads again and retries up to 3 times; when the list itself changed
 *   since it was opened (its `version`), it answers `list_changed` and the route 409s, as team views do.
 * - The plan's lists allowance (Free 3) is checked by the route before making a list or bringing one
 *   back, and nowhere else (src/lib/lists/allowance.ts).
 * - Settings › History restores one list at a time (restoreListsVersion).
 * - Every read goes through readableLists, so closed lists (piece M) have one place to filter.
 */

const TRIES = 3;

export type ListDefinitionError =
  | "admins_only"
  | "invalid_input"
  | "list_too_large"
  | "lists_too_large"
  | "lists_limit"
  | "lists_full"
  | "not_found"
  | "list_changed"
  | "lists_changed"
  | "archived_list"
  | "type_fixed"
  | "object_fixed"
  | "removed_item"
  | "no_live_stage";

/** Each error's HTTP status. */
export const LIST_DEFINITION_STATUS: Record<ListDefinitionError, number> = {
  admins_only: 403,
  invalid_input: 400,
  list_too_large: 400,
  lists_too_large: 409,
  lists_limit: 409,
  lists_full: 409,
  not_found: 404,
  list_changed: 409,
  lists_changed: 409,
  archived_list: 409,
  type_fixed: 400,
  object_fixed: 400,
  removed_item: 400,
  no_live_stage: 400,
};

export type ListSaveResult = { ok: true; list: ListDefinition; message: string; rev: number } | { ok: false; error: ListDefinitionError };

/** The setting as stored: every item kept as it is, so a save never drops one that doesn't parse. */
export async function readListsSetting(ctx: TenantContext, db?: FirestoreLike): Promise<{ items: ListDefinition[]; rev: number }> {
  const stored = await readSetting<ListsSetting>(ctx, LISTS_SUBJECT, db);
  return { items: Array.isArray(stored?.value.items) ? stored!.value.items : [], rev: stored?.rev ?? 0 };
}

const parses = (l: unknown): l is ListDefinition => ListDefinitionSchema.safeParse(l).success;

/**
 * The lists this member may read: today every list the brand has, archived ones only when asked.
 * Piece M filters closed lists here, the one place every read goes through.
 */
export async function readableLists(ctx: TenantContext, opts: { archived?: boolean } = {}, db?: FirestoreLike): Promise<ListDefinition[]> {
  const { items } = await readListsSetting(ctx, db);
  return items.filter(parses).filter((l) => opts.archived || !l.archivedAt);
}

/** One list by id that this member may read (archived ones too), or null. */
export async function readableList(ctx: TenantContext, listId: string, db?: FirestoreLike): Promise<ListDefinition | null> {
  if (!isListId(listId)) return null;
  return (await readableLists(ctx, { archived: true }, db)).find((l) => l.key === listId) ?? null;
}

/**
 * What a save's plan answers. `archiving` (archive or bring back): the setting may go past
 * listBytes up to archiveBytes, so neither is ever refused for size.
 */
type Planned = { ok: true; items: ListDefinition[]; list: ListDefinition; message: string; unchanged?: boolean; archiving?: boolean } | { ok: false; error: ListDefinitionError };

const clip = (s: string) => s.slice(0, 200);

/** Save the setting through the settings log, retrying when it moved on. Admins only. */
async function save(ctx: TenantContext, plan: (items: ListDefinition[]) => Planned, nowIso: string, db?: FirestoreLike): Promise<ListSaveResult> {
  if (ctx.role !== "admin" || !ctx.userId) return { ok: false, error: "admins_only" };
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const { items, rev } = await readListsSetting(ctx, db);
    const p = plan(items);
    if (!p.ok) return p;
    if (p.unchanged) return { ok: true, list: p.list, message: p.message, rev };
    const own = listProblems(p.list);
    if (own.includes("no_live_stage")) return { ok: false, error: "no_live_stage" };
    if (own.length) return { ok: false, error: own.includes("list_too_large") || own.some((x) => x.startsWith("too_many")) ? "list_too_large" : "invalid_input" };
    if (!parses(p.list)) return { ok: false, error: "invalid_input" };
    const all = listsProblems(p.items);
    // The counts first (50 in use, 200 in all), then the size of every list together.
    if (all.some((x) => x !== "too_large")) return { ok: false, error: "lists_full" };
    if (all.includes("too_large") && !(p.archiving && jsonBytes({ items: p.items }) <= LIST_LIMITS.archiveBytes)) return { ok: false, error: "lists_too_large" };
    const r = await commitSettingsChange<ListsSetting>(
      ctx,
      { subject: LISTS_SUBJECT, baseRev: rev, value: { items: p.items }, by: { type: "member", id: ctx.userId }, source: "editor", message: clip(p.message), nowIso },
      db,
    );
    if (r.ok) {
      // Brand search (kind list): its name, purpose, stages and field labels, never who is in it.
      const { indexListAfterSave } = await import("./search");
      indexListAfterSave(ctx, p.list);
      return { ok: true, list: p.list, message: p.message, rev: r.rev };
    }
  }
  return { ok: false, error: "lists_changed" };
}

export interface NewListInput {
  template: ListTemplateKey;
  label?: unknown;
  description?: unknown;
  object?: RecordFieldObject | null;
  /** The brand's currency, for currency fields a starting point makes. */
  currency: string;
  /** A filled in form (Vizzy's draft, or the admin's own stages and fields): replaces the starting point's. */
  stages?: unknown;
  fields?: unknown;
  nowIso?: string;
  newId?: () => string;
  /**
   * The plan's lists in use (Free: 3; null or unset: no plan limit), counted again in the save's own
   * plan step from the setting it commits on, so two saves at once can't both pass it.
   */
  maxInUse?: number | null;
}

/** Whether a brand already has `max` lists in use (no limit when null or unset). */
const atPlanLimit = (items: readonly ListDefinition[], max: number | null | undefined) => typeof max === "number" && items.filter((l) => !l.archivedAt).length >= max;

/** A name and what it is for, checked: 1 to 60 characters, and up to 280. */
function nameAndPurpose(input: { label?: unknown; description?: unknown }): { ok: true; label?: string; description?: string | null } | { ok: false } {
  let label: string | undefined;
  let description: string | null | undefined;
  if (input.label !== undefined && input.label !== null && input.label !== "") {
    const n = ListNameSchema.safeParse(input.label);
    if (!n.success) return { ok: false };
    label = n.data;
  }
  if (input.description !== undefined) {
    if (input.description === null) description = null;
    else {
      const d = ListDescriptionSchema.safeParse(input.description);
      if (!d.success) return { ok: false };
      description = d.data || null;
    }
  }
  return { ok: true, label, description };
}

/** Make a list from a starting point (admins), within the caps. The route checks the plan's allowance first. */
export async function createList(ctx: TenantContext, input: NewListInput, db?: FirestoreLike): Promise<ListSaveResult> {
  if (ctx.role !== "admin" || !ctx.userId) return { ok: false, error: "admins_only" };
  const np = nameAndPurpose(input);
  if (!np.ok) return { ok: false, error: "invalid_input" };
  const nowIso = input.nowIso ?? new Date().toISOString();
  const by = ctx.userId;
  let list = listFromTemplate({
    template: input.template,
    label: np.label ?? null,
    description: np.description ?? null,
    object: input.object ?? null,
    currency: input.currency,
    key: (input.newId ?? newListId)(),
    nowIso,
    by,
  });
  if (input.stages !== undefined || input.fields !== undefined) {
    const shaped = shapeOf(list, { stages: input.stages, fields: input.fields }, { nowIso, by, isNew: true });
    if (!shaped.ok) return shaped;
    list = shaped.list;
  }
  const made = list;
  return save(ctx, (items) => (atPlanLimit(items, input.maxInUse) ? { ok: false, error: "lists_limit" } : { ok: true, items: [...items, made], list: made, message: `Made list ‘${made.label}’` }), nowIso, db);
}

export interface ListChange {
  /** The version the list was opened at. */
  version: number;
  label?: unknown;
  description?: unknown;
  /** Every stage in board order, archived ones included. */
  stages?: unknown;
  /** Every field, archived ones included. */
  fields?: unknown;
  nowIso?: string;
}

type Shaped = { ok: true; list: ListDefinition } | { ok: false; error: ListDefinitionError };

/** A field as the list keeps it: on the list's object, its time and maker kept from before. */
function fieldOf(raw: unknown, object: RecordFieldObject, was: RecordField | undefined, opts: { nowIso: string; by: string | null }): RecordField | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  const candidate = {
    key: f.key,
    label: f.label,
    type: f.type,
    object,
    ...(f.options !== undefined ? { options: f.options } : {}),
    ...(f.currency !== undefined ? { currency: f.currency } : {}),
    archivedAt: was ? (f.archivedAt ? (was.archivedAt ?? opts.nowIso) : null) : f.archivedAt ? opts.nowIso : null,
    archivedBy: f.archivedAt ? (was?.archivedAt ? (was.archivedBy ?? null) : opts.by) : null,
    createdAt: was?.createdAt ?? opts.nowIso,
    createdBy: was ? (was.createdBy ?? null) : opts.by,
  };
  return candidate as unknown as RecordField;
}

/**
 * The list with the stages and fields a form sent, checked against the list before: nothing
 * removed (stages, fields and options are archived instead), a field's type and currency fixed,
 * every field on the list's own object. Archive times are kept from before; a new archive is now.
 */
function shapeOf(base: ListDefinition, input: { stages?: unknown; fields?: unknown }, opts: { nowIso: string; by: string | null; isNew?: boolean }): Shaped {
  let stages = base.stage.options;
  if (input.stages !== undefined) {
    if (!Array.isArray(input.stages)) return { ok: false, error: "invalid_input" };
    const before = new Map(base.stage.options.map((s) => [s.id, s]));
    const next: ListStage[] = [];
    for (const raw of input.stages) {
      const r = raw as Record<string, unknown> | null;
      const was = r && typeof r.id === "string" ? before.get(r.id) : undefined;
      const parsed = ListStageSchema.safeParse({
        id: r?.id,
        label: r?.label,
        role: r?.role,
        archivedAt: r?.archivedAt ? (was?.archivedAt ?? opts.nowIso) : null,
      });
      if (!parsed.success) return { ok: false, error: "invalid_input" };
      next.push(parsed.data as ListStage);
    }
    if (!opts.isNew && base.stage.options.some((s) => !next.some((x) => x.id === s.id))) return { ok: false, error: "removed_item" };
    stages = next;
  }
  let fields = base.fields;
  if (input.fields !== undefined) {
    if (!Array.isArray(input.fields)) return { ok: false, error: "invalid_input" };
    const before = new Map(base.fields.map((f) => [f.key, f]));
    const next: RecordField[] = [];
    for (const raw of input.fields) {
      const key = (raw as { key?: unknown } | null)?.key;
      const was = typeof key === "string" && !opts.isNew ? before.get(key) : undefined;
      const f = fieldOf(raw, base.object, was, opts);
      if (!f) return { ok: false, error: "invalid_input" };
      if (was) {
        if (was.type !== f.type) return { ok: false, error: "type_fixed" };
        if ((was.currency ?? null) !== (f.currency ?? null)) return { ok: false, error: "type_fixed" };
        if (hasOptions(was.type)) {
          const kept = new Set((f.options ?? []).map((o) => o.id));
          if ((was.options ?? []).some((o) => !kept.has(o.id))) return { ok: false, error: "removed_item" };
        }
      }
      next.push(f);
    }
    if (!opts.isNew && base.fields.some((f) => !next.some((x) => x.key === f.key))) return { ok: false, error: "removed_item" };
    fields = next;
  }
  const list: ListDefinition = { ...base, stage: { options: stages }, fields };
  const parsed = ListDefinitionSchema.safeParse(list);
  if (!parsed.success) {
    const problems = listProblems(list);
    if (problems.includes("no_live_stage")) return { ok: false, error: "no_live_stage" };
    if (problems.includes("list_too_large") || problems.some((p) => p.startsWith("too_many"))) return { ok: false, error: "list_too_large" };
    return { ok: false, error: "invalid_input" };
  }
  return { ok: true, list };
}

/** What a change says in History: "Renamed ‘X’ to ‘Y’" or "Changed ‘X’". */
function changeMessage(was: ListDefinition, next: ListDefinition): string {
  if (was.label !== next.label) return `Renamed list ‘${was.label}’ to ‘${next.label}’`;
  return `Changed list ‘${next.label}’`;
}

/**
 * Change a list's name, what it is for, its stages or its fields, from the version it was opened
 * at (admins). An archived list must be brought back first.
 */
export async function changeList(ctx: TenantContext, listId: string, input: ListChange, db?: FirestoreLike): Promise<ListSaveResult> {
  if (!isListId(listId)) return { ok: false, error: "not_found" };
  const np = nameAndPurpose(input);
  if (!np.ok) return { ok: false, error: "invalid_input" };
  if ((input as { object?: unknown }).object !== undefined) return { ok: false, error: "object_fixed" };
  const nowIso = input.nowIso ?? new Date().toISOString();
  const by = ctx.userId ?? null;
  return save(
    ctx,
    (items) => {
      const i = items.findIndex((l) => l.key === listId);
      if (i < 0) return { ok: false, error: "not_found" };
      const was = items[i]!;
      if (was.archivedAt) return { ok: false, error: "archived_list" };
      if (was.version !== input.version) return { ok: false, error: "list_changed" };
      const shaped = shapeOf({ ...was, label: np.label ?? was.label, description: np.description === undefined ? was.description : np.description }, { stages: input.stages, fields: input.fields }, { nowIso, by });
      if (!shaped.ok) return shaped;
      if (sameItem(was as never, shaped.list as never)) return { ok: true, items, list: was, message: `Changed list ‘${was.label}’`, unchanged: true };
      const list: ListDefinition = { ...shaped.list, version: was.version + 1, changedAt: nowIso, changedBy: by };
      return { ok: true, items: items.map((l, j) => (j === i ? list : l)), list, message: changeMessage(was, list) };
    },
    nowIso,
    db,
  );
}

/** Archive a list (admins): it leaves the index and Add to list, its entries stay, and it can be brought back. */
export async function archiveList(ctx: TenantContext, listId: string, input: { version: number; nowIso?: string }, db?: FirestoreLike): Promise<ListSaveResult> {
  if (!isListId(listId)) return { ok: false, error: "not_found" };
  const nowIso = input.nowIso ?? new Date().toISOString();
  return save(
    ctx,
    (items) => {
      const i = items.findIndex((l) => l.key === listId);
      if (i < 0) return { ok: false, error: "not_found" };
      const was = items[i]!;
      if (was.archivedAt) return { ok: true, items, list: was, message: `Archived list ‘${was.label}’`, unchanged: true };
      if (was.version !== input.version) return { ok: false, error: "list_changed" };
      const list: ListDefinition = { ...was, archivedAt: nowIso, archivedBy: ctx.userId ?? null, version: was.version + 1, changedAt: nowIso, changedBy: ctx.userId ?? null };
      return { ok: true, items: items.map((l, j) => (j === i ? list : l)), list, message: `Archived list ‘${was.label}’`, archiving: true };
    },
    nowIso,
    db,
  );
}

/** Bring an archived list back into use (admins), within the 50 in use. The route checks the plan's allowance first. */
export async function restoreList(ctx: TenantContext, listId: string, input: { nowIso?: string; maxInUse?: number | null } = {}, db?: FirestoreLike): Promise<ListSaveResult> {
  if (!isListId(listId)) return { ok: false, error: "not_found" };
  const nowIso = input.nowIso ?? new Date().toISOString();
  return save(
    ctx,
    (items) => {
      const i = items.findIndex((l) => l.key === listId);
      if (i < 0) return { ok: false, error: "not_found" };
      const was = items[i]!;
      if (!was.archivedAt) return { ok: true, items, list: was, message: `Brought back list ‘${was.label}’`, unchanged: true };
      if (atPlanLimit(items, input.maxInUse)) return { ok: false, error: "lists_limit" };
      const list: ListDefinition = { ...was, archivedAt: null, archivedBy: null, replacedBy: null, version: was.version + 1, changedAt: nowIso, changedBy: ctx.userId ?? null };
      return { ok: true, items: items.map((l, j) => (j === i ? list : l)), list, message: `Brought back list ‘${was.label}’`, archiving: true };
    },
    nowIso,
    db,
  );
}

/** A list as the version had it: its snapshot's, else the version's own line. */
function thenOf(version: { snapshot: { items: unknown[] }; items: Array<{ key: string; after: unknown }> }, key: string): unknown {
  return version.snapshot.items.find((l) => (l as { key?: unknown }).key === key) ?? version.items.find((i) => i.key === key)?.after ?? null;
}

export interface ListsRestorePlan {
  /** The setting after the restore: every list kept, none removed. */
  items: ListDefinition[];
  /** The lists the version names, as the restore leaves them. */
  lists: ListDefinition[];
  /** Already as the version had them. */
  same: ListDefinition[];
  /** Archived now, in use in the version, or new since: back in the index. */
  back: ListDefinition[];
  /** In use now, archived in the version. */
  archived: ListDefinition[];
  /** Name, purpose, stages or fields go back. */
  changed: Array<{ now: ListDefinition; next: ListDefinition }>;
  /** Stages archived now that the version had in use: back on the board, with their entries. */
  stagesBack: Array<{ list: string; stage: string }>;
  /** Stages in use now that the version didn't have: archived, their entries in No longer in use. */
  stagesArchived: Array<{ list: string; stage: string }>;
  /** The caps the restore would break that the setting doesn't break now. */
  full: boolean;
}

export type ListsRestorePlanResult = { ok: true; plan: ListsRestorePlan } | { ok: false; error: "nothing_to_restore" } | { ok: false; error: "list_old_shape"; label: string };

/**
 * What restoring a `lists` version does (Settings › History, one list at a time): the lists the
 * version names go back as it had them (name, purpose, stages, fields, in use or archived), and every
 * other list stays as it is now. Nothing is ever lost: a stage or field added since stays, archived;
 * one the version had archived that is in use now is archived again. A restore never deletes
 * entries: a stage brought back shows its entries again, and entries in a stage the version didn't
 * have stay in the board's No longer in use column. Pure.
 */
export function planListsRestore(current: readonly ListDefinition[], version: Parameters<typeof thenOf>[0], opts: { by: string | null; nowIso: string }): ListsRestorePlanResult {
  const keys = [...new Set(version.items.map((i) => i.key))];
  if (!keys.length) return { ok: false, error: "nothing_to_restore" };
  const now = new Map(current.map((l) => [l.key, l]));
  const next = new Map<string, ListDefinition>();
  const plan: ListsRestorePlan = { items: [], lists: [], same: [], back: [], archived: [], changed: [], stagesBack: [], stagesArchived: [], full: false };
  for (const key of keys) {
    const raw = thenOf(version, key);
    const parsed = ListDefinitionSchema.safeParse(raw);
    if (!parsed.success) {
      const label = (raw as { label?: unknown } | null)?.label;
      return { ok: false, error: "list_old_shape", label: typeof label === "string" ? label : (version.items.find((i) => i.key === key) as { label?: string } | undefined)?.label ?? "" };
    }
    const then = parsed.data;
    const was = now.get(key) ?? null;
    // Stages and fields added since stay, archived; what the version had comes back as it was.
    const stages = [...then.stage.options];
    for (const s of was?.stage.options ?? []) if (!stages.some((x) => x.id === s.id)) stages.push({ ...s, archivedAt: s.archivedAt ?? opts.nowIso });
    const fields = then.fields.map((f) => {
      const cur = was?.fields.find((x) => x.key === f.key);
      // An option added since stays on the field, archived.
      const extra = (cur?.options ?? []).filter((o) => !(f.options ?? []).some((x) => x.id === o.id)).map((o) => ({ ...o, archivedAt: o.archivedAt ?? opts.nowIso }));
      return extra.length ? { ...f, options: [...(f.options ?? []), ...extra] } : f;
    });
    for (const f of was?.fields ?? []) if (!fields.some((x) => x.key === f.key)) fields.push({ ...f, archivedAt: f.archivedAt ?? opts.nowIso });
    const thenArchived = !!then.archivedAt;
    const candidate: ListDefinition = {
      ...(was ?? then),
      label: then.label,
      description: then.description,
      // What a list holds is fixed once made: a restore never changes it.
      object: was?.object ?? then.object,
      stage: { options: stages },
      fields: fields.map((f) => ({ ...f, object: was?.object ?? then.object })),
      archivedAt: thenArchived ? (was?.archivedAt ?? opts.nowIso) : null,
      archivedBy: thenArchived ? (was?.archivedAt ? (was.archivedBy ?? null) : opts.by) : null,
    };
    if (was && sameItem({ ...was, version: 0, changedAt: "", changedBy: null } as never, { ...candidate, version: 0, changedAt: "", changedBy: null } as never)) {
      plan.same.push(was);
      plan.lists.push(was);
      continue;
    }
    const list: ListDefinition = { ...candidate, version: (was?.version ?? then.version) + 1, changedAt: opts.nowIso, changedBy: opts.by };
    for (const s of then.stage.options) {
      const cur = was?.stage.options.find((x) => x.id === s.id);
      if (!s.archivedAt && cur?.archivedAt) plan.stagesBack.push({ list: list.label, stage: s.label });
    }
    for (const s of was?.stage.options ?? []) if (!s.archivedAt && !then.stage.options.some((x) => x.id === s.id)) plan.stagesArchived.push({ list: list.label, stage: s.label });
    next.set(key, list);
    plan.lists.push(list);
    if (!was || (was.archivedAt && !thenArchived)) plan.back.push(list);
    else if (!was.archivedAt && thenArchived) plan.archived.push(list);
    else plan.changed.push({ now: was, next: list });
  }
  plan.items = [...current.map((l) => next.get(l.key) ?? l), ...[...next.values()].filter((l) => !now.has(l.key))];
  const before = new Set(listsProblems(current));
  plan.full = listsProblems(plan.items).some((p) => !before.has(p)) || plan.lists.some((l) => listProblems(l).length > 0);
  return { ok: true, plan };
}

/** The lists a restore changes: every one the version names but those already as it had them. */
export function restoredLists(plan: Pick<ListsRestorePlan, "lists" | "same">): ListDefinition[] {
  const same = new Set(plan.same.map((l) => l.key));
  return plan.lists.filter((l) => !same.has(l.key));
}

/** What a restore's version says: "Restored ‘Wholesale accounts’ as it was in version 4". */
export function listsRestoreMessage(plan: Pick<ListsRestorePlan, "lists" | "same">, rev: number): string {
  const changed = restoredLists(plan);
  return changed.length === 1 ? `Restored list ‘${changed[0]!.label}’ as it was in version ${rev}` : `Restored ${changed.length} lists as they were in version ${rev}`;
}

export type ListsRestoreError = "admins_only" | "lists_changed" | "version_not_found" | "list_old_shape" | "nothing_to_restore" | "lists_full" | "lists_limit";

/** How many more lists a restore puts in use: those it brings back less those it archives. */
export function listsRestoreGrowth(plan: Pick<ListsRestorePlan, "back" | "archived">): number {
  return plan.back.length - plan.archived.length;
}

/**
 * Restore the lists a `lists` version names, as a new version on top (Settings › History): one list
 * at a time, every other list as it is now. Admins only, from the rev the preview showed: a save in
 * between answers `lists_changed` and writes nothing. Lists already as the version had them write
 * nothing either. Entries are never touched. A restore that puts more lists in use asks `room`
 * (the plan's lists allowance) first, as bringing one back from List settings does: no room answers
 * `lists_limit` and writes nothing.
 */
export async function restoreListsVersion(
  ctx: TenantContext,
  input: { rev: number; baseRev: number; nowIso?: string; room?: (more: number) => Promise<boolean> },
  db?: FirestoreLike,
): Promise<{ ok: true; rev: number; message: string | null } | { ok: false; error: ListsRestoreError }> {
  if (ctx.role !== "admin" || !ctx.userId) return { ok: false, error: "admins_only" };
  const nowIso = input.nowIso ?? new Date().toISOString();
  const [current, target] = await Promise.all([readListsSetting(ctx, db), getSettingsVersion(ctx, LISTS_SUBJECT, input.rev, db)]);
  if (current.rev !== input.baseRev) return { ok: false, error: "lists_changed" };
  if (!target) return { ok: false, error: "version_not_found" };
  const p = planListsRestore(current.items, target as never, { by: ctx.userId, nowIso });
  if (!p.ok) return { ok: false, error: p.error };
  if (p.plan.full) return { ok: false, error: "lists_full" };
  if (!restoredLists(p.plan).length) return { ok: true, rev: current.rev, message: null };
  const more = listsRestoreGrowth(p.plan);
  if (more > 0 && input.room && !(await input.room(more))) return { ok: false, error: "lists_limit" };
  const message = listsRestoreMessage(p.plan, input.rev);
  const r = await commitSettingsChange<ListsSetting>(
    ctx,
    { subject: LISTS_SUBJECT, baseRev: input.baseRev, value: { items: p.plan.items }, by: { type: "member", id: ctx.userId }, source: "restore", restoredFrom: input.rev, message: clip(message), nowIso },
    db,
  );
  if (!r.ok) return { ok: false, error: "lists_changed" };
  const { indexListAfterSave } = await import("./search");
  for (const l of restoredLists(p.plan)) indexListAfterSave(ctx, l);
  return { ok: true, rev: r.rev, message };
}
