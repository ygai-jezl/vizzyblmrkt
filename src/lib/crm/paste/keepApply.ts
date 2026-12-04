import { z } from "zod";
import { appendEvents, commitSettingsChange, forTenant, repointHistoryPage, type TenantContext } from "@/lib/tenant";
import { addPerson, type PastedPerson } from "@/lib/audience/addPerson";
import { applyFieldListChange, readFieldList, type FieldListChange, type StoredFieldList } from "@/lib/audience/fieldList";
import { setFieldValues } from "@/lib/audience/fields";
import { comparableFields, matchField, matchOption, optionKey } from "@/lib/audience/fieldMatch";
import { linkedinKey, linkedinProfile } from "@/lib/audience/linkedin";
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
import { closeBatch, inOrder, madeFromPaste, twice, type AddPasteResult } from "./apply";
import type { PasteDeps } from "./batch";
import { fillable } from "./columns";
import { missingOptions, partsOf, storedValue, type PlanItem } from "./keep";
import { KeepProposalSchema, type KeepStoredRow } from "./keepBatch";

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
 *    has none for (a field, a LinkedIn profile, a firm), never a change. A LinkedIn only person who
 *    now comes with an email is joined into the person with that email: their values where the email
 *    person has none, their history re-filed, then their record removed.
 * 4. Company counts again, and the card closes with the counts.
 */

export const KeepChoicesSchema = z.record(
  z.string().regex(/^c\d{1,3}$/),
  z.object({ use: z.enum(["new", "existing", "skip"]).optional(), label: z.string().max(FIELD_LIMITS.labelChars).optional() }).strict(),
);
export type KeepChoices = z.infer<typeof KeepChoicesSchema>;

export interface KeepAddCounts {
  fieldsMade: number;
  optionsAdded: number;
  filled: { people: number; companies: number; values: number };
  joined: number;
}

type Use = { item: PlanItem; field: RecordField | null; make: { label: string } | null };

/** What each item uses, by the choices: an existing field, a new one to make, or nothing. */
function resolve(items: readonly PlanItem[], choices: KeepChoices, lists: Record<RecordFieldObject, StoredFieldList>): Use[] {
  const taken = { person: new Set<string>(), company: new Set<string>() };
  const making = { person: new Set<string>(), company: new Set<string>() };
  return items.map((item) => {
    const c = choices[item.id] ?? {};
    const list = lists[item.object].items;
    const live = (key: string | null) => (key ? list.find((f) => f.key === key && fillable(f)) ?? null : null);
    let use: "new" | "existing" | "skip" = c.use ?? (item.kind === "new" ? (item.ticked ? "new" : "skip") : "existing");
    if (use === "existing" && item.kind === "new") use = "new";
    if (use === "skip") return { item, field: null, make: null };
    if (use === "existing") {
      const f = live(item.fieldKey);
      if (f) {
        taken[item.object].add(f.key);
        return { item, field: f, make: null };
      }
      use = "new";
    }
    const label = (c.label ?? item.label).replace(/\s+/g, " ").trim().slice(0, FIELD_LIMITS.labelChars) || item.label;
    // A field of this name made meanwhile, or by an earlier item of this paste: used, never twinned.
    const same = matchField({ label, type: item.type }, comparableFields(list, item.object), { exclude: taken[item.object] });
    if (same.kind === "same" && same.field && fillable(same.field)) {
      taken[item.object].add(same.field.key);
      return { item, field: same.field, make: null };
    }
    const key = label.toLowerCase();
    if (making[item.object].has(key)) return { item, field: null, make: { label } };
    making[item.object].add(key);
    return { item, field: null, make: { label } };
  });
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
  opts: { nowIso: string; userId: string | null },
): { items: RecordField[]; madeKeys: Map<string, string>; fieldsMade: number; optionsAdded: number } | { error: "fields_full" | "options_full" } {
  let items = [...current.items];
  const madeKeys = new Map<string, string>();
  const madeByLabel = new Map<string, string>();
  let fieldsMade = 0;
  let optionsAdded = 0;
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
    const ok = apply({ op: "add", label: u.make.label, type: u.item.type, ...(options ? { options } : {}), ...(object === "person" && u.item.type === "text" && u.item.vizzyReads ? { vizzyReads: true } : {}) });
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
      if ((now.options?.length ?? 0) >= FIELD_LIMITS.options) break;
      if (!apply({ op: "add_option", key, label })) return { error: "options_full" };
      optionsAdded += 1;
    }
  }
  if (fieldListProblems(items, object).length) return { error: "fields_full" };
  return { items, madeKeys, fieldsMade, optionsAdded };
}

/** One row's values for its record, by the fields now in use. */
function valuesFor(rowIndex: number, kind: RecordFieldObject, fieldOf: Map<string, RecordField>, items: readonly PlanItem[], cells: Record<string, Record<string, string>>): { values: Record<string, FieldValue>; dropped: boolean } {
  const values: Record<string, FieldValue> = {};
  let dropped = false;
  for (const it of items) {
    if (it.object !== kind) continue;
    const raw = cells[it.id]?.[String(rowIndex)];
    if (raw === undefined || !raw.trim()) continue;
    const field = fieldOf.get(it.id);
    if (!field) continue;
    if (field.key in values) continue;
    const v = storedValue(field, raw);
    if (v === null) {
      dropped = true;
      continue;
    }
    if (field.type === "multi_select" && Array.isArray(v) && v.length < new Set(partsOf(raw).map(optionKey)).size) dropped = true;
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
  const items = plan.items as PlanItem[];
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const actor = actorOf(ctx);
  const by = { type: "member" as const, id: userId };

  // 1 and 2: the fields, one settings change per list, checked before anything is written.
  const lists = { person: await readFieldList(ctx, "person", deps.db), company: await readFieldList(ctx, "company", deps.db) };
  const uses = resolve(items, choices, lists);
  const planned = { person: planListChanges("person", lists.person, uses, cells, { nowIso, userId }), company: planListChanges("company", lists.company, uses, cells, { nowIso, userId }) };
  for (const o of ["person", "company"] as const) {
    const p = planned[o];
    if ("error" in p) return { ok: false, error: p.error };
  }
  const fieldOf = new Map<string, RecordField>();
  let fieldsMade = 0;
  let optionsAdded = 0;
  for (const o of ["person", "company"] as const) {
    const p = planned[o] as Exclude<(typeof planned)[typeof o], { error: string }>;
    fieldsMade += p.fieldsMade;
    optionsAdded += p.optionsAdded;
    if (JSON.stringify(p.items) !== JSON.stringify(lists[o].items)) {
      const r = await commitSettingsChange(
        ctx,
        {
          subject: FIELD_LIST_SUBJECT[o],
          baseRev: lists[o].rev,
          value: { items: p.items },
          by: actor,
          source: "import",
          message: `Fields from a pasted list (${source})`.slice(0, 200),
          nowIso,
        },
        deps.db,
      );
      // Someone changed the fields meanwhile: nothing was added, and a press again plans afresh.
      if (!r.ok) return { ok: false, error: "changed" };
    }
    for (const u of uses) {
      if (u.item.object !== o) continue;
      const key = u.field?.key ?? p.madeKeys.get(u.item.id);
      const f = key ? p.items.find((x) => x.key === key) : undefined;
      if (f) fieldOf.set(u.item.id, f);
    }
  }

  // 3: firms first, then people.
  const repo = forTenant(ctx, deps.db);
  const addedBy: ContactAddedBy = { kind: "member", id: userId, at: nowIso, via: "paste", source };
  const counts = { added: { people: 0, companies: 0 }, already: { people: 0, companies: 0 }, fieldsNotSaved: 0 };
  const filled = { people: 0, companies: 0, values: 0 };
  let joined = 0;
  const touched = new Set<string>();

  const companyRows = rows.map((r, i) => ({ r, i })).filter((x): x is { r: Extract<KeepStoredRow, { kind: "company" }>; i: number } => x.r.kind === "company");
  await inOrder(companyRows, 4, async ({ r, i }) => {
    const companyId = deterministicCompanyId(ctx.tenantId, r.domain);
    const { values, dropped } = valuesFor(i, "company", fieldOf, items, cells);
    const existing = await repo.companies.getById(companyId);
    if (existing && !madeFromPaste(existing, source)) {
      const fill = onlyEmpty(values, existing.fields as Record<string, unknown> | undefined);
      counts.already.companies += 1;
      if (Object.keys(fill).length) {
        const set = await setFieldValues(ctx, { object: "company", recordId: companyId, changes: fill, by: actor, source: "import" }, { db: deps.db }).catch(() => null);
        if (set?.ok) {
          filled.companies += 1;
          filled.values += Object.keys(fill).length;
        } else counts.fieldsNotSaved += 1;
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
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      try {
        await repo.companies.create(companyId, company);
      } catch (err) {
        if (await repo.companies.getById(companyId)) {
          counts.already.companies += 1;
          return;
        }
        throw err;
      }
      await twice(() =>
        appendEvents(ctx, [recordCreatedEvent({ subject: { type: "company", id: companyId }, personId: null, via: "paste", source, agentActionId: a.id, actor, at: nowIso })], { db: deps.db, nowIso }),
      ).catch((err) => console.warn(`[paste] company row failed tenant=${ctx.tenantId} code=${err instanceof Error ? err.name : "error"}`));
    }
    counts.added.companies += 1;
    touched.add(companyId);
    if (Object.keys(values).length) {
      const held = existing?.fields as Record<string, unknown> | undefined;
      const set = await setFieldValues(ctx, { object: "company", recordId: companyId, changes: onlyEmpty(values, held), by: actor, source: "import" }, { db: deps.db }).catch(() => null);
      if (!set?.ok || dropped) counts.fieldsNotSaved += 1;
    } else if (dropped) counts.fieldsNotSaved += 1;
  });

  const personRows = rows.map((r, i) => ({ r, i })).filter((x): x is { r: Extract<KeepStoredRow, { kind: "person" }>; i: number } => x.r.kind === "person");
  await inOrder(personRows, 4, async ({ r, i }) => {
    const { values, dropped } = valuesFor(i, "person", fieldOf, items, cells);
    const firmId = r.firm ? deterministicCompanyId(ctx.tenantId, r.firm) : null;
    const firm = firmId && (await repo.companies.getById(firmId)) ? firmId : null;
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
      linkedin: r.linkedin,
      companyId: firm,
    };
    let added = await addPerson(ctx, input, { db: deps.db, nowIso, fields: Object.keys(values).length > 0 });
    if (added.outcome === "rejected" && added.error !== "no_user") added = await addPerson(ctx, { ...input, fields: {} }, { db: deps.db, nowIso, fields: false });
    if (added.outcome === "rejected") return;
    const personId = added.personId;
    if (added.outcome === "created") {
      counts.added.people += 1;
      if (dropped || added.fields === "not_saved") counts.fieldsNotSaved += 1;
      if (firm) touched.add(firm);
      else if (r.email) {
        const d = domainFromEmail(r.email);
        if (d && !isPublicEmailProvider(r.email)) touched.add(deterministicCompanyId(ctx.tenantId, d));
      }
    } else {
      // Already here: only what their record has none of.
      counts.already.people += 1;
      const held = (await repo.contacts.getById(personId)) as Contact | null;
      if (held) {
        const fill = onlyEmpty(values, held.fields as Record<string, unknown> | undefined);
        let n = 0;
        if (Object.keys(fill).length) {
          const set = await setFieldValues(ctx, { object: "person", recordId: personId, changes: fill, by: actor, source: "import" }, { db: deps.db }).catch(() => null);
          if (set?.ok) n += Object.keys(fill).length;
          else counts.fieldsNotSaved += 1;
        }
        const patch: Partial<Contact> = {};
        const profile = r.linkedin ? linkedinProfile(r.linkedin) : null;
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
        if (Object.keys(patch).length) await repo.contacts.update(personId, { ...patch, updatedAt: nowIso });
        if (n) {
          filled.people += 1;
          filled.values += n;
        }
      }
    }
    // A LinkedIn only person who now comes with an email: joined into this person.
    if (r.fold && r.linkedin) {
      const profile = linkedinProfile(r.linkedin);
      const liId = profile ? personIdOf(ctx.tenantId, linkedinKey(profile)) : null;
      if (liId && liId !== personId) {
        const li = (await repo.contacts.getById(liId)) as Contact | null;
        if (li) {
          const now = (await repo.contacts.getById(personId)) as Contact | null;
          const carry = onlyEmpty((li.fields ?? {}) as Record<string, FieldValue>, now?.fields as Record<string, unknown> | undefined);
          if (Object.keys(carry).length) await setFieldValues(ctx, { object: "person", recordId: personId, changes: carry, by: actor, source: "import" }, { db: deps.db }).catch(() => null);
          if (li.companyId && now && !now.companyId) {
            await repo.contacts.update(personId, { companyId: li.companyId, updatedAt: nowIso });
            touched.add(li.companyId);
          }
          await refileHistory(ctx, liId, personId, deps.db);
          await repo.contacts.delete(liId);
          if (li.companyId) touched.add(li.companyId);
          joined += 1;
        }
      }
    }
  });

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
  const keep: KeepAddCounts = { fieldsMade, optionsAdded, filled, joined };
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
      },
    },
    deps.db,
  );
  return { ok: true, ...counts, keep };
}
