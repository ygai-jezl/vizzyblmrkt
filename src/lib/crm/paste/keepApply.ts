import { z } from "zod";
import { addListEntries, appendEvents, commitSettingsChanges, forTenant, joinIntoContact, moveListEntries, movePersonMessages, repointHistoryPage, type TenantContext } from "@/lib/tenant";
import { addPerson, type PastedPerson } from "@/lib/audience/addPerson";
import { applyFieldListChange, readFieldList, type FieldListChange, type StoredFieldList } from "@/lib/audience/fieldList";
import { setFieldValues } from "@/lib/audience/fields";
import { comparableFields, matchOption, nameKey, optionKey, sameNameField } from "@/lib/audience/fieldMatch";
import { linkedinKey, linkedinProfile, type LinkedInProfile } from "@/lib/audience/linkedin";
import { linkedinHolders } from "@/lib/audience/linkedinHolders";
import { isVizzyCompanyFieldsEnabled, isVizzyTextFieldsEnabled } from "@/lib/audience/peopleFlags";
import { personIdOf } from "@/lib/audience/personSync";
import { deterministicCompanyId, domainFromEmail } from "@/lib/crm/identifiers";
import { buildSearchTokens } from "@/lib/crm/searchTokens";
import { isPublicEmailProvider } from "@/lib/domains/registrableDomain";
import { actorOf } from "@/lib/ontology/events";
import { recordCreatedEvent } from "@/lib/ontology/eventBuilders";
import { isContactPersonId } from "@/lib/ontology/person";
import type { AgentAction } from "@/lib/types/agentAction";
import type { Company } from "@/lib/types/company";
import type { Contact, ContactAddedBy } from "@/lib/types/contact";
import { FIELD_LIMITS, FIELD_LIST_SUBJECT, fieldListProblems, liveOptions, type FieldValue, type RecordField, type RecordFieldObject } from "@/lib/types/recordField";
import { closeBatch, inOrder, madeFromPaste, twice, type AddPasteCounts, type AddPasteResult } from "./apply";
import type { PasteDeps } from "./batch";
import { fillable, isPersonOnlyHeader } from "./columns";
import { fitsField, madeSince, missingOptions, partsOf, placesApart, storedValue, type PlanItem } from "./keep";
import { KeepProposalSchema, type KeepStoredRow } from "./keepBatch";
import { cardVia, followInPastedLists } from "./review";
import { boardFillOf, boardValues } from "./board";
import { isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { movePersonRoom } from "@/lib/raise/room/follow";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";

/**
 * Paste keeps everything (PASTE_KEEP_ALL_ENABLED): an admin adds a keep-all card.
 *
 * 1. Each plan item gets its field, by the admin's choices: the field the brand has; a new field,
 *    renamed if they said so and checked again against the list as it is now, so a field someone
 *    made meanwhile is used rather than twinned; or nothing (unticked). Options a value names that
 *    a field lacks are added, variants as one, never past 50.
 * 2. Every new field and option on one list is ONE settings change (source "import"), checked
 *    against the caps before anything is written: a list that would pass 100 fields in use answers
 *    `fields_full` and adds nobody.
 * 3. Firms first, then people: a new one is added; one already here gets only the values its record
 *    has none for (a field, a LinkedIn profile, a firm, a name), never a change. A LinkedIn only person who
 *    now comes with an email is joined into the person with that email: their values where the email
 *    person has none, their history re-filed, then their record removed.
 * 4. Company counts again, and the card closes with the counts.
 */

export const KeepChoicesSchema = z.record(
  z.string().regex(/^c\d{1,3}$/),
  z.object({ use: z.enum(["new", "existing", "skip"]).optional(), label: z.string().max(FIELD_LIMITS.labelChars).optional(), vizzyReads: z.boolean().optional() }).strict(),
);
export type KeepChoices = z.infer<typeof KeepChoicesSchema>;

export interface KeepAddCounts {
  fieldsMade: number;
  optionsAdded: number;
  filled: { people: number; companies: number; values: number };
  joined: number;
  /** LinkedIn only people kept apart from the person with their email, as consent was recorded on them. */
  keptApart: number;
  /** Values that weren't kept: two columns disagreeing, a value its field can't hold, or an option past 50. */
  notKept: number;
  /** Put them on the board: how many people now start at that stage. */
  board?: { added: number; stage: string };
  /** A list of investors: how many firms already in Companies are marked as one now. */
  investors?: number;
  /** Of `notKept`: firms' values for a column moved to a People field, with no one at the firm on the list. */
  noOneAtFirm?: number;
}

/** `vizzyReads`: a new text field's "Vizzy can read this field", the admin's box or the plan's default. */
type Use = { item: PlanItem; field: RecordField | null; make: { label: string } | null; vizzyReads: boolean };

/** What each item uses, by the choices: an existing field, a new one to make, or nothing. `readAt`: when the card was read. */
function resolve(items: readonly PlanItem[], choices: KeepChoices, lists: Record<RecordFieldObject, StoredFieldList>, cells: Record<string, Record<string, string>>, readAt: string): Use[] | { error: "name_taken"; items: string[] } {
  const taken = { person: new Set<string>(), company: new Set<string>() };
  const out: Use[] = [];
  const clashes: string[] = [];
  for (const item of items) {
    const c = choices[item.id] ?? {};
    const vizzyReads = c.vizzyReads ?? item.vizzyReads;
    const list = lists[item.object].items;
    const live = (key: string | null) => (key ? list.find((f) => f.key === key && fillable(f)) ?? null : null);
    const fallback = item.kind === "new" ? (item.ticked ? "new" : "skip") : item.kind === "ask" ? (item.defaultUse ?? "existing") : "existing";
    let use: "new" | "existing" | "skip" = c.use ?? fallback;
    if (use === "existing" && item.kind === "new") use = "new";
    if (use === "skip") {
      out.push({ item, field: null, make: null, vizzyReads });
      continue;
    }
    if (use === "existing") {
      const f = live(item.fieldKey);
      if (f) {
        taken[item.object].add(f.key);
        out.push({ item, field: f, make: null, vizzyReads });
        continue;
      }
      use = "new";
    }
    const label = (c.label ?? item.label).replace(/\s+/g, " ").trim().slice(0, FIELD_LIMITS.labelChars) || item.label;
    const twin = sameNameField(label, comparableFields(list, item.object), item.object);
    if (twin) {
      // A new field never takes the name of one in use. A name the admin typed that is taken is
      // refused, so they pick another. The card's own name was free when it was read, so a field of
      // it now was made meanwhile (another list, or an Add that stopped part way): that one is used
      // when it can hold the values (a list of choices gets the ones it lacks), and refused when not, or
      // when it says where a firm is and this one where it works (Country, and Countries).
      const holds = twin.type === item.type || (twin.type === "multi_select" && item.type === "select") || fitsField(rawsOf(cells, item.id), twin);
      const other = item.object === "company" && isPersonOnlyHeader(label) && placesApart(label, twin.label);
      if (c.label !== undefined || !fillable(twin) || taken[item.object].has(twin.key) || !holds || other) {
        clashes.push(item.id);
        continue;
      }
      taken[item.object].add(twin.key);
      out.push({ item, field: twin, make: null, vizzyReads });
      continue;
    }
    // Under another name, one made since that means the same is used too, unless another column here has it, or its name.
    const free = (f: RecordField) => f.createdAt > readAt && !taken[item.object].has(f.key) && !items.some((o) => o.object === item.object && nameKey(o.label) === nameKey(f.label));
    const same = item.kind === "new" && c.label === undefined ? madeSince(item, rawsOf(cells, item.id), list.filter(free)) : null;
    if (same) taken[item.object].add(same.key);
    out.push({ item, field: same, make: same ? null : { label }, vizzyReads });
  }
  if (clashes.length) return { error: "name_taken", items: clashes };
  // Two new fields of one name in one paste are one field (planListChanges makes it once).
  return out;
}

/**
 * A firm's column asked against a People field (PASTE_COLUMN_CHECK_ENABLED): choosing the People
 * field moves the item to People, whose rows hold its cells too; the firm (the default) keeps it.
 */
export function withChosenSide(it: PlanItem, c: KeepChoices[string] | undefined, lists: Record<RecordFieldObject, StoredFieldList>): PlanItem {
  if (!it.fieldObject || it.fieldObject === it.object) return it;
  const use = c?.use ?? it.defaultUse ?? "new";
  if (use !== "existing") return it;
  // Taken out of use since the card was read: the values stay on the firm, as a new field there.
  const live = lists[it.fieldObject].items.some((f) => f.key === it.fieldKey && fillable(f));
  return live ? { ...it, object: it.fieldObject } : it;
}

/**
 * A firm's values for a column moved to People that no person on the card can hold: firms on the
 * card with a value for it and nobody there. Counted as left out, never dropped without a word.
 */
function noOneAtFirm(moved: readonly PlanItem[], rows: readonly KeepStoredRow[], cells: Record<string, Record<string, string>>): number {
  let n = 0;
  for (const it of moved) {
    const col = cells[it.id] ?? {};
    rows.forEach((r, i) => {
      if (r.kind !== "company" || !col[String(i)]?.trim()) return;
      const someone = rows.some((p, j) => p.kind === "person" && p.firm === r.domain && !!col[String(j)]?.trim());
      if (!someone) n += 1;
    });
  }
  return n;
}

/** Turn a stored card's cells for an item into the distinct raw values its rows hold. */
function rawsOf(cells: Record<string, Record<string, string>>, id: string): string[] {
  return Object.values(cells[id] ?? {}).filter((v) => v.trim());
}

/**
 * Plan the changes to one list: new fields (with their options) and missing options on fields the
 * brand has. Pure. `null` when the list would break a cap.
 */
function planListChanges(
  object: RecordFieldObject,
  current: StoredFieldList,
  uses: readonly Use[],
  cells: Record<string, Record<string, string>>,
  opts: { nowIso: string; userId: string | null; companyText?: boolean; textOn?: boolean },
): { items: RecordField[]; madeKeys: Map<string, string>; fieldsMade: number; optionsAdded: number; overflow: number } | { error: "fields_full" | "options_full" } {
  let items = [...current.items];
  const madeKeys = new Map<string, string>();
  const madeByLabel = new Map<string, string>();
  let fieldsMade = 0;
  let optionsAdded = 0;
  let overflow = 0;
  const apply = (change: FieldListChange): boolean => {
    const r = applyFieldListChange(object, items, change, opts);
    if (!r.ok) return false;
    items = r.items;
    return true;
  };
  for (const u of uses) {
    if (u.item.object !== object || !u.make) continue;
    const existing = madeByLabel.get(u.make.label.toLowerCase());
    if (existing) {
      madeKeys.set(u.item.id, existing);
      continue;
    }
    const options = ["select", "multi_select", "status"].includes(u.item.type) ? u.item.options.slice(0, FIELD_LIMITS.options) : undefined;
    const ok = apply({ op: "add", label: u.make.label, type: u.item.type, ...(options ? { options } : {}), ...(u.item.type === "text" && u.vizzyReads && (object === "person" || (opts.companyText && opts.textOn)) ? { vizzyReads: true } : {}) });
    if (!ok) return { error: "fields_full" };
    const made = items[items.length - 1]!;
    madeKeys.set(u.item.id, made.key);
    madeByLabel.set(u.make.label.toLowerCase(), made.key);
    fieldsMade += 1;
  }
  // Options the values name that a field lacks, as one with their variants.
  for (const u of uses) {
    if (u.item.object !== object) continue;
    const key = u.field?.key ?? madeKeys.get(u.item.id);
    if (!key) continue;
    const field = items.find((f) => f.key === key);
    if (!field || !["select", "multi_select", "status"].includes(field.type)) continue;
    const want = new Map<string, string>();
    for (const raw of rawsOf(cells, u.item.id)) for (const o of missingOptions(field, raw)) if (!want.has(optionKey(o))) want.set(optionKey(o), o);
    for (const label of want.values()) {
      const now = items.find((f) => f.key === key)!;
      if (matchOption(label, liveOptions(now))) continue;
      // Past 50 options: the value isn't kept, and the count says so (the sheet listed it).
      if ((now.options?.length ?? 0) >= FIELD_LIMITS.options) {
        overflow += 1;
        continue;
      }
      if (!apply({ op: "add_option", key, label })) return { error: "options_full" };
      optionsAdded += 1;
    }
  }
  if (fieldListProblems(items, object).length) return { error: "fields_full" };
  return { items, madeKeys, fieldsMade, optionsAdded, overflow };
}

/** One row's values for its record, by the fields now in use. */
function valuesFor(rowIndex: number, kind: RecordFieldObject, fieldOf: Map<string, RecordField>, items: readonly PlanItem[], cells: Record<string, Record<string, string>>): { values: Record<string, FieldValue>; dropped: number } {
  const values: Record<string, FieldValue> = {};
  let dropped = 0;
  for (const it of items) {
    if (it.object !== kind) continue;
    const raw = cells[it.id]?.[String(rowIndex)];
    if (raw === undefined || !raw.trim()) continue;
    const field = fieldOf.get(it.id);
    if (!field) continue;
    const v = storedValue(field, raw);
    if (v === null) {
      dropped += 1;
      continue;
    }
    if (field.type === "multi_select" && Array.isArray(v) && v.length < new Set(partsOf(raw).map(optionKey)).size) dropped += 1;
    if (field.key in values) {
      // Two columns answered into one field: the first is kept, never silently.
      if (JSON.stringify(values[field.key]) !== JSON.stringify(v)) dropped += 1;
      continue;
    }
    values[field.key] = v;
  }
  return { values, dropped };
}

/** Values a record has none for. */
function onlyEmpty(values: Record<string, FieldValue>, held: Record<string, unknown> | undefined): Record<string, FieldValue> {
  return Object.fromEntries(Object.entries(values).filter(([k]) => held?.[k] === undefined));
}

/** Re-file every history row of one person under another (events and agent actions), page by page. */
async function refileHistory(ctx: TenantContext, from: string, to: string, db: PasteDeps["db"]): Promise<void> {
  if (!isContactPersonId(from) || !isContactPersonId(to)) return;
  for (const store of ["ontologyEvents", "agentActions"] as const) {
    let after: string | null = null;
    for (let page = 0; page < 20; page++) {
      const r = await repointHistoryPage(ctx, { store, by: { personId: from }, target: to }, { after, db });
      if (!r.more || !r.last) break;
      after = r.last;
    }
  }
}

/** Add a keep-all card, by the admin in `ctx`. */
export async function addKeepBatch(ctx: TenantContext, a: AgentAction, rev: number, choices: KeepChoices, deps: PasteDeps): Promise<AddPasteResult> {
  const userId = ctx.userId!;
  const parsed = KeepProposalSchema.safeParse(a.proposal);
  if (!parsed.success) return { ok: false, error: "paste_gone" };
  const { rows, cells, source, plan } = parsed.data;
  const stored = plan.items as PlanItem[];
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const actor = actorOf(ctx);
  const by = { type: "member" as const, id: userId };
  const via = cardVia(a);

  // 1 and 2: the fields, one settings change per list, checked before anything is written.
  const lists = { person: await readFieldList(ctx, "person", deps.db), company: await readFieldList(ctx, "company", deps.db) };
  // A firm's column asked against a People field goes to People when that field is chosen and in use.
  const items = stored.map((it) => withChosenSide(it, choices[it.id], lists));
  const moved = items.filter((it, i) => it.object !== stored[i]!.object);
  const resolved = resolve(items, choices, lists, cells, a.createdAt);
  if ("error" in resolved) return { ok: false, error: "name_taken", items: resolved.items };
  const uses = resolved;
  // A firm's new text field is marked only while Vizzy reads company fields and text fields, the
  // only time the sheet showed the box, so it never becomes readable later without anyone choosing it.
  const companyText = isVizzyCompanyFieldsEnabled();
  const textOn = isVizzyTextFieldsEnabled();
  const planned = {
    person: planListChanges("person", lists.person, uses, cells, { nowIso, userId }),
    company: planListChanges("company", lists.company, uses, cells, { nowIso, userId, companyText, textOn }),
  };
  for (const o of ["person", "company"] as const) {
    const p = planned[o];
    if ("error" in p) return { ok: false, error: p.error };
  }
  const fieldOf = new Map<string, RecordField>();
  let fieldsMade = 0;
  let optionsAdded = 0;
  const lonely = noOneAtFirm(moved, rows, cells);
  let notKept = items.reduce((n, i) => n + (i.conflicts ?? 0), 0) + lonely;
  // Both lists in one transaction: all of a paste's new fields and options, or none.
  const changes = (["person", "company"] as const).flatMap((o) => {
    const p = planned[o] as Exclude<(typeof planned)[typeof o], { error: string }>;
    if (JSON.stringify(p.items) === JSON.stringify(lists[o].items)) return [];
    const made = p.fieldsMade ? `${p.fieldsMade} ${p.fieldsMade === 1 ? "field" : "fields"}` : null;
    const opts = p.optionsAdded ? `${p.optionsAdded} ${p.optionsAdded === 1 ? "option" : "options"}` : null;
    const what = [made, opts].filter(Boolean).join(" and ");
    return [{ subject: FIELD_LIST_SUBJECT[o], baseRev: lists[o].rev, value: { items: p.items }, by: actor, source: "import" as const, message: (via === "tool" ? `${what} from ${source}` : `${what} from a pasted list (${source})`).slice(0, 200), nowIso }];
  });
  if (changes.length) {
    const r = await commitSettingsChanges(ctx, changes, deps.db);
    // Someone changed the fields meanwhile: nothing was added, and a press again plans afresh.
    if (!r.ok) return { ok: false, error: "changed" };
  }
  for (const o of ["person", "company"] as const) {
    const p = planned[o] as Exclude<(typeof planned)[typeof o], { error: string }>;
    fieldsMade += p.fieldsMade;
    optionsAdded += p.optionsAdded;
    notKept += p.overflow;
    for (const u of uses) {
      if (u.item.object !== o) continue;
      const key = u.field?.key ?? p.madeKeys.get(u.item.id);
      const f = key ? p.items.find((x) => x.key === key) : undefined;
      if (f) fieldOf.set(u.item.id, f);
    }
  }

  // 3: firms first, then people.
  const repo = forTenant(ctx, deps.db);

  /** Who holds a profile now, when its LinkedIn only person is gone: one id, or null. */
  async function profileHolder(raw: string): Promise<string | null> {
    const profile = linkedinProfile(raw);
    if (!profile || (await repo.contacts.getById(personIdOf(ctx.tenantId, linkedinKey(profile))))) return null;
    return (await linkedinHolders(repo.contacts, profile, 1))[0]?.id ?? null;
  }

  /** Put a profile on a person who has none, when nobody else holds it. */
  async function giveProfile(personId: string, profile: LinkedInProfile): Promise<void> {
    const held = (await repo.contacts.getById(personId)) as Contact | null;
    if (!held || held.linkedin) return;
    if ((await linkedinHolders(repo.contacts, profile, 1)).length) return;
    await repo.contacts.update(personId, { linkedin: profile.url, searchTokens: buildSearchTokens([...(held.searchTokens ?? []), profile.handle]), updatedAt: nowIso });
  }

  /** Name a firm that has none, found by it from then on. How many values that filled. */
  async function nameFirm(firm: Company, name: string | null): Promise<number> {
    if (!name || firm.name) return 0;
    await repo.companies.update(firm.id, { name, searchTokens: buildSearchTokens([name, ...(firm.searchTokens ?? [])]), updatedAt: nowIso });
    return 1;
  }
  // A list of investors (RAISE_BRIEF_ENABLED): every firm on it is marked as one, those already here too.
  const investors = isRaiseBriefEnabled() ? parsed.data.investors : undefined;
  let marked = 0;
  async function markInvestor(firm: Company | null): Promise<void> {
    if (!investors || !firm || firm.investor) return;
    await repo.companies.update(firm.id, { investor: true, updatedAt: nowIso });
    marked += 1;
  }
  const addedBy: ContactAddedBy = { kind: "member", id: userId, at: nowIso, via, source };
  const counts = { added: { people: 0, companies: 0 }, already: { people: 0, companies: 0 }, fieldsNotSaved: 0 };
  const filled = { people: 0, companies: 0, values: 0 };
  let joined = 0;
  const touched = new Set<string>();
  // The records the card's rows are now, for a list the card names (piece E).
  const recordIds: Record<RecordFieldObject, Set<string>> = { person: new Set(), company: new Set() };

  const companyRows = rows.map((r, i) => ({ r, i })).filter((x): x is { r: Extract<KeepStoredRow, { kind: "company" }>; i: number } => x.r.kind === "company");
  await inOrder(companyRows, 4, async ({ r, i }) => {
    const companyId = deterministicCompanyId(ctx.tenantId, r.domain);
    const { values, dropped } = valuesFor(i, "company", fieldOf, items, cells);
    notKept += dropped;
    const existing = await repo.companies.getById(companyId);
    // Made by a stopped add of this card. One that was here when the card was read is an older list's.
    let mine = !!existing && !r.here && madeFromPaste(existing, source);
    if (existing && mine && via === "tool") {
      // Two cards from one tool on one day share a source, so that alone doesn't say this card made
      // it. It did only if a stopped add left the company without its row, which is written now, at
      // the company's own time (the row's key is the first attempt's, so it is never written twice).
      const wrote = await appendEvents(ctx, [recordCreatedEvent({ subject: { type: "company", id: companyId }, personId: null, via, source, agentActionId: a.id, actor, at: existing.createdAt })], { db: deps.db, nowIso }).catch(() => null);
      mine = !!wrote?.written.length;
    }
    if (existing && !mine) {
      await markInvestor(existing);
      const fill = onlyEmpty(values, existing.fields as Record<string, unknown> | undefined);
      counts.already.companies += 1;
      recordIds.company.add(companyId);
      let n = await nameFirm(existing, r.name);
      if (Object.keys(fill).length) {
        const set = await setFieldValues(ctx, { object: "company", recordId: companyId, changes: fill, by: actor, source: "import" }, { db: deps.db }).catch(() => null);
        if (set?.ok) n += Object.keys(fill).length;
        else counts.fieldsNotSaved += 1;
      }
      if (n) {
        filled.companies += 1;
        filled.values += n;
      }
      return;
    }
    if (!existing) {
      const company: Omit<Company, "id" | "tenantId"> = {
        domain: r.domain,
        name: r.name,
        enrichmentStatus: "manual",
        profile: null,
        source: "import",
        contactCount: 0,
        searchTokens: buildSearchTokens([r.name, r.domain]),
        addedBy,
        ...(investors ? { investor: true as const } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      try {
        await repo.companies.create(companyId, company);
      } catch (err) {
        const now = await repo.companies.getById(companyId);
        if (now) {
          await markInvestor(now);
          counts.already.companies += 1;
          recordIds.company.add(companyId);
          return;
        }
        throw err;
      }
      await twice(() =>
        appendEvents(ctx, [recordCreatedEvent({ subject: { type: "company", id: companyId }, personId: null, via, source, agentActionId: a.id, actor, at: nowIso })], { db: deps.db, nowIso }),
      ).catch((err) => console.warn(`[paste] company row failed tenant=${ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`));
    }
    counts.added.companies += 1;
    touched.add(companyId);
    recordIds.company.add(companyId);
    if (existing) await nameFirm(existing, r.name);
    if (Object.keys(values).length) {
      const held = existing?.fields as Record<string, unknown> | undefined;
      const set = await setFieldValues(ctx, { object: "company", recordId: companyId, changes: onlyEmpty(values, held), by: actor, source: "import" }, { db: deps.db }).catch(() => null);
      if (!set?.ok || dropped) counts.fieldsNotSaved += 1;
    } else if (dropped) counts.fieldsNotSaved += 1;
  });

  await inOrder(investors ?? [], 4, async (id) => markInvestor(await repo.companies.getById(id)));

  const personRows = rows.map((r, i) => ({ r, i })).filter((x): x is { r: Extract<KeepStoredRow, { kind: "person" }>; i: number } => x.r.kind === "person");
  // Put them on the board (RAISE_REASONS_ENABLED): the Stage option as the fields are now. Taken out
  // of use since the card was read, or the switch off, and the people are still added, to no stage.
  const personItems = (planned.person as Exclude<typeof planned.person, { error: string }>).items;
  const board = parsed.data.board && isRaiseReasonsEnabled() ? boardFillOf(personItems, parsed.data.board.stage) : null;
  let onBoard = 0;
  let keptApart = 0;
  const folds: Array<{ linkedin: string; personId: string }> = [];
  await inOrder(personRows, 4, async ({ r, i }) => {
    const { values, dropped } = valuesFor(i, "person", fieldOf, items, cells);
    notKept += dropped;
    // Stage and Firm from the board choice, where the row's own columns left them empty.
    const fromBoard = board ? boardValues(board, r, values) : {};
    Object.assign(values, fromBoard);
    const firmId = r.firm ? deterministicCompanyId(ctx.tenantId, r.firm) : null;
    const firm = firmId && (await repo.companies.getById(firmId)) ? firmId : null;
    let personId: string;
    let created = false;
    // A row that joins a LinkedIn only person takes their profile from the join, never before it,
    // so a join that keeps them apart leaves the profile on one record only.
    const profileNow = r.fold ? null : r.linkedin;
    // A LinkedIn only row on a card read before that person was joined into an address: the
    // profile is on the person they are now, so that person is filled rather than made again.
    const target = r.target ?? (!r.email && !r.phone && r.linkedin ? await profileHolder(r.linkedin) : null);
    if (target) {
      // Someone already in People with this LinkedIn: only what their record has none of.
      personId = target;
    } else {
      const input: PastedPerson = {
        email: r.email,
        phone: r.phone,
        firstName: r.firstName,
        lastName: r.lastName,
        fields: values,
        via: "paste",
        agreed: null,
        draftId: null,
        source,
        agentActionId: a.id,
        linkedin: profileNow,
        companyId: firm,
      };
      let added = await addPerson(ctx, input, { db: deps.db, nowIso, fields: Object.keys(values).length > 0 });
      if (added.outcome === "rejected" && added.error !== "no_user") added = await addPerson(ctx, { ...input, fields: {} }, { db: deps.db, nowIso, fields: false });
      if (added.outcome === "rejected") return;
      personId = added.personId;
      created = added.outcome === "created";
      if (added.outcome === "created") {
        recordIds.person.add(added.personId);
        counts.added.people += 1;
        if (board && fromBoard[board.stageKey] && added.fields === "saved") onBoard += 1;
        if (dropped || added.fields === "not_saved") counts.fieldsNotSaved += 1;
        if (firm) touched.add(firm);
        else if (r.email) {
          const d = domainFromEmail(r.email);
          if (d && !isPublicEmailProvider(r.email)) touched.add(deterministicCompanyId(ctx.tenantId, d));
        }
      }
    }
    if (!created) {
      counts.already.people += 1;
      const held = (await repo.contacts.getById(personId)) as Contact | null;
      if (held) {
        recordIds.person.add(personId);
        const fill = onlyEmpty(values, held.fields as Record<string, unknown> | undefined);
        let n = 0;
        if (Object.keys(fill).length) {
          const set = await setFieldValues(ctx, { object: "person", recordId: personId, changes: fill, by: actor, source: "import" }, { db: deps.db }).catch(() => null);
          if (set?.ok) n += Object.keys(fill).length;
          else counts.fieldsNotSaved += 1;
          if (set?.ok && board && fill[board.stageKey] !== undefined) onBoard += 1;
        }
        const patch: Partial<Contact> = {};
        const profile = profileNow ? linkedinProfile(profileNow) : null;
        if (profile && !held.linkedin) {
          patch.linkedin = profile.url;
          patch.searchTokens = buildSearchTokens([...(held.searchTokens ?? []), profile.handle]);
          n += 1;
        }
        if (firm && !held.companyId) {
          patch.companyId = firm;
          touched.add(firm);
          n += 1;
        }
        // A name fills only an empty one.
        if (r.firstName && !held.firstName) {
          patch.firstName = r.firstName;
          n += 1;
        }
        if (r.lastName && !held.lastName) {
          patch.lastName = r.lastName;
          n += 1;
        }
        if (patch.firstName || patch.lastName) patch.searchTokens = buildSearchTokens([...(patch.searchTokens ?? held.searchTokens ?? []), patch.firstName, patch.lastName]);
        if (Object.keys(patch).length) await repo.contacts.update(personId, { ...patch, updatedAt: nowIso });
        if (n) {
          filled.people += 1;
          filled.values += n;
        }
      }
    }
    if (r.fold && r.linkedin) folds.push({ linkedin: r.linkedin, personId });
  });

  // A LinkedIn only person whose email came on a row joins that person: one at a time, each in one
  // transaction, its history re-filed after. One join per profile (the card was read that way).
  const seen = new Set<string>();
  const followed = new Map<string, string>();
  const roomsLeft: Array<() => Promise<unknown>> = [];
  for (const f of folds) {
    const profile = linkedinProfile(f.linkedin);
    if (!profile || seen.has(profile.handle)) continue;
    seen.add(profile.handle);
    const liId = personIdOf(ctx.tenantId, linkedinKey(profile));
    if (liId === f.personId) continue;
    const before = (await repo.contacts.getById(liId)) as Contact | null;
    const j = await joinIntoContact(ctx, { from: liId, to: f.personId, nowIso }, { db: deps.db });
    if (j.outcome === "kept_apart") {
      keptApart += 1;
      continue;
    }
    if (j.outcome === "joined" || j.outcome === "gone") {
      followed.set(liId, f.personId);
      // Their lists follow them first (piece E), as the repoint job's do: where the person is
      // already in a list, that entry keeps its stage and only its blanks fill. Then any pasted
      // list still waiting names the person they are now, and their history is re-filed.
      await twice(() => moveListEntries(ctx, { from: liId, to: f.personId, nowIso }, { db: deps.db })).catch((err) =>
        console.warn(`[paste] list entries didn't follow a join tenant=${ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`),
      );
      // The join moved the messages the team recorded to them (person_messages) with it. Any written
      // as it ran follow now, judged by their record as it was; if the person was erased meanwhile,
      // they go too.
      const sweep = () => movePersonMessages(ctx, { from: liId, to: f.personId, fromRecord: (before as unknown as Record<string, unknown> | null) ?? null, eraseIfNobody: true }, { db: deps.db });
      // More than one call moves (the join itself moves at most MESSAGES_MOVED_AT_ONCE): go again while some remain.
      await twice(async () => {
        let more = true;
        for (let i = 0; i < 10 && more; i += 1) more = !!(await sweep()).more;
      }).catch((err) =>
        console.warn(`[paste] messages didn't follow a join tenant=${ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`),
      );
      // Their data room link keeps opening, and Ask the room, their questions and what they opened go
      // with it, whatever any switch says; if the person was erased meanwhile, they go too. One that
      // fails twice is tried once more after the rest of the add.
      const room = () => movePersonRoom(ctx, { from: liId, to: f.personId, eraseIfNobody: true }, { db: deps.db });
      await twice(room).catch(() => roomsLeft.push(room));
      await followInPastedLists(ctx, liId, f.personId, { db: deps.db }).catch(() => 0);
      await refileHistory(ctx, liId, f.personId, deps.db);
    }
    if (j.outcome === "joined") {
      joined += 1;
      if (before?.companyId) touched.add(before.companyId);
    }
    // Nobody to join (erased, or joined by an earlier press): the row's profile goes on its person
    // now, unless someone else holds it.
    if (j.outcome === "gone") await giveProfile(f.personId, profile);
  }

  // Add them to a list (piece E, LISTS_ENABLED): everyone on the card of the list's kind joins it,
  // rows already here too, through the entries' one writer. Safe to repeat; never adds consent and
  // never sends. With lists off since the card was made, the rows are still added, to no list.
  let list: AddPasteCounts["list"];
  if (parsed.data.list) {
    const { isListsEnabled } = await import("@/lib/lists/flags");
    const { readableList } = await import("@/lib/lists/definitions");
    const target = isListsEnabled() ? await readableList(ctx, parsed.data.list.listId, deps.db).catch(() => null) : null;
    if (target && !target.archivedAt) {
      const ids = [...new Set([...recordIds[target.object], ...(parsed.data.existing ?? []).map((id) => followed.get(id) ?? id)])];
      const r = await addListEntries(ctx, { listId: target.key, recordIds: ids, stage: parsed.data.list.stage, by, how: "paste", nowIso }, { db: deps.db }).catch(() => null);
      if (r?.ok) list = { added: r.added, already: r.already };
    }
  }

  // 4: company counts, then the card.
  await inOrder([...touched], 4, async (companyId) => {
    try {
      const company = await repo.companies.getById(companyId);
      if (!company) return;
      const contactCount = await repo.contacts.count([["companyId", "==", companyId]]);
      if (company.contactCount !== contactCount) await repo.companies.update(companyId, { contactCount, updatedAt: nowIso });
    } catch {
      // Put right by the next count.
    }
  });
  // Still failing: the add stops here with everything else done and the card open. Nothing else would
  // find what is left under the id they had, and a press again takes it along.
  for (const room of roomsLeft) await room();
  const keep: KeepAddCounts = {
    fieldsMade,
    optionsAdded,
    filled,
    joined,
    keptApart,
    notKept,
    ...(lonely ? { noOneAtFirm: lonely } : {}),
    ...(board ? { board: { added: onBoard, stage: board.stageLabel } } : {}),
    ...(marked ? { investors: marked } : {}),
  };
  await closeBatch(
    ctx,
    a.id,
    {
      by,
      at: nowIso,
      rev,
      result: {
        people: { added: counts.added.people, already: counts.already.people },
        companies: { added: counts.added.companies, already: counts.already.companies },
        fieldsNotSaved: counts.fieldsNotSaved,
        fieldsMade,
        optionsAdded,
        filled: filled.values,
        joined,
        keptApart,
        notKept,
        ...(list ? { list } : {}),
        ...(board ? { board: { added: onBoard } } : {}),
        ...(marked ? { investors: marked } : {}),
      },
    },
    deps.db,
  );
  return { ok: true, ...counts, ...(list ? { list } : {}), keep };
}
