import { readFieldList } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { canWrite, firmName, inEveryone, investorBoardOf, personName, type InvestorBoard } from "@/lib/raise/find/foundFirms";
import { firmKey } from "@/lib/raise/find/onBoard";
import { valuePath } from "@/lib/raise/pipeline/board";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { FUNDING_ONLY } from "@/lib/raise/pipeline/presets";
import { canBeTheirFirm } from "@/lib/raise/said/theirFirm";
import { forTenant, getTenantById, type TenantContext, type WhereClause } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Company } from "@/lib/types/company";
import type { AddedVia, Contact } from "@/lib/types/contact";
import { briefAnswers, type RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import type { RecordField } from "@/lib/types/recordField";
import type { Tenant } from "@/lib/types/tenant";
import { judge } from "./judge";
import type { Judged } from "./match";
import { factFields, investorSays, provesInvestor, wordsOf, type FactField, type InvestorSays } from "./roles";

/**
 * A brand's own investors, each with what its list says beside what the brand is raising
 * (RAISE_BRIEF_ENABLED). Reads only, and only this brand's records.
 *
 * Only investors, never a customer's company. A firm is one when an admin pasted it as an investor
 * (`investor`), a connected tool found it, or someone there is on the investor board. A list pasted
 * before that was kept counts whole when it can only be one of investors: it gives a cheque or a fund
 * size, or at least half of its firms back several rounds (roles.ts, provesInvestor).
 *
 * Someone is at the company they are linked to, unless their Firm names another, as the board and an
 * intro have it.
 */

export const FIRMS_LIMITS = {
  /** Firms the panel holds, the newest. */
  firms: 2_000,
  /** Companies read for each way a firm comes in: a page at a time by id, as a read by day would need an index of its own. */
  page: 1_000,
  pages: 5,
  /** People on the board read. */
  people: 5_000,
  /** People read for up to 30 firms at once, and how many a firm's line names. */
  peopleAtFirms: 1_000,
  named: 3,
} as const;
/** Values in one `in` or `array-contains-any`. */
const IN_CHUNK = 30;

export interface FirmLine extends Judged {
  id: string;
  /** What kind of investor its list says it is, and where, in the list's own words. */
  kind: string | null;
  where: string | null;
  /** How it came to Companies, where that was kept. */
  from: { via: AddedVia; source: string | null } | null;
  /** Someone there on the board, while nobody there has been written to. `intro`: they have an address or a LinkedIn page to write to. */
  person: { id: string; name: string; intro: boolean } | null;
  /** The stage of the one furthest along, or null while that is one where nobody has been written to. */
  stage: string | null;
  /** People there who aren't on the board, the most recently active first, and how many more. */
  people: Array<{ id: string; name: string }>;
  more: number;
  /** With `reads`: a field that wasn't read says something about it, so what isn't known may be there. */
  hides?: true;
}

/**
 * Nothing on a brand with no investor board. `total`: every investor read, of which `firms` holds the
 * newest. `complete`: false when a read stopped at its cap, so some may be missing. `hidden`: with
 * `reads`, the names of the fields that say something about one of them and weren't read.
 */
export type InvestorFirms = { show: false } | { show: true; brief: RaiseBriefAnswers | null; firms: FirmLine[]; total: number; complete: boolean; stage: string; hidden?: string[] };

export interface InvestorFirmsDeps {
  db?: FirestoreLike;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** The fields this reader may see, for Vizzy: an admin's page sees them all. Which firms are investors goes by all of them, so both have the same ones. */
  reads?: (field: RecordField) => boolean;
}

type Firm = Pick<Company, "id" | "name" | "domain" | "addedBy" | "investor" | "createdAt" | "fields">;
type Person = Pick<Contact, "id" | "companyId" | "memberOf" | "firstName" | "lastName" | "email" | "phone" | "linkedin" | "sortKey" | "fields">;

const chunksOf = <T>(all: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));
const newestFirst = (a: Firm, b: Firm) => addedAt(b).localeCompare(addedAt(a)) || firmName(a).localeCompare(firmName(b), "en");
const addedAt = (f: Firm): string => f.addedBy?.at ?? f.createdAt ?? "";
const mostActiveFirst = (a: Person, b: Person) => (b.sortKey ?? "").localeCompare(a.sortKey ?? "");

/**
 * Of the firms pasted before an investor was marked, those whose list can only be one of investors: at least half
 * of it says so. Each Add is one list. A marked firm is no proof, nor is one in many: a customer that invests can have
 * its cheque from a later list, and the rest of the customers' list are no investors.
 */
function pastedInvestors(firms: readonly Firm[], facts: readonly FactField[]): Firm[] {
  const lists = new Map<string, Firm[]>();
  for (const f of firms.filter((f) => !f.investor)) {
    const key = JSON.stringify([f.addedBy?.at, f.addedBy?.source]);
    lists.set(key, [...(lists.get(key) ?? []), f]);
  }
  const ofInvestors = (list: readonly Firm[]) => list.filter((f) => provesInvestor(facts, f.fields)).length * 2 >= list.length;
  return [...lists.values()].filter(ofInvestors).flat();
}

/** What a firm's own record says, and where the people there are when it doesn't say where it is. */
function saysWithPeople(says: InvestorSays, people: readonly Person[], places: readonly FactField[]): InvestorSays {
  if (says.based.yes.size || says.based.any !== null) return says;
  return { ...says, basedByPeople: new Set(people.flatMap((p) => [...investorSays(places, p.fields).based.yes.keys()])) };
}

/**
 * Who to write to at a firm, or how far someone has got with it. Someone has been written to when one
 * of the `touched` fields holds a day, or in a stage past the one people start in. A stage of the
 * brand's own can come before that or after, so it says neither.
 */
function standing(there: readonly Person[], board: InvestorBoard, touched: readonly string[]): Pick<FirmLine, "person" | "stage" | "written"> {
  const rows = there.map((p) => {
    const at = board.options.findIndex((o) => o.optionId === p.fields?.[board.stage.key]);
    const option = board.options[at];
    const role = option?.role ?? "active";
    const written = (!!option?.preset && role !== "open" && option.optionId !== board.fill.stage) || touched.some((k) => p.fields?.[k] != null);
    return { p, at, stage: option?.label ?? board.stage.label, open: role === "open", written, far: !written ? 3 : role === "won" ? 0 : role === "passed" ? 2 : 1 };
  });
  const [first] = rows.sort((a, b) => a.far - b.far || (a.written ? b.at - a.at : Number(canWrite(b.p)) - Number(canWrite(a.p))) || mostActiveFirst(a.p, b.p));
  if (!first) return { person: null, stage: null, written: false };
  const { p, stage, open, written } = first;
  return written ? { person: null, stage, written } : { person: { id: p.id, name: personName(p), intro: canWrite(p) }, stage: open ? null : stage, written };
}

/** Every investor on a brand's own lists, the newest first, with what each says beside `brief`, or beside what the brand saved. */
export async function readInvestorFirms(ctx: TenantContext, deps: InvestorFirmsDeps = {}): Promise<InvestorFirms> {
  const { db, reads = () => true } = deps;
  const [peopleFields, companyFields, tenant] = await Promise.all([readFieldList(ctx, "person", db), readFieldList(ctx, "company", db), (deps.loadTenant ?? ((id) => getTenantById(id)))(ctx.tenantId)]);
  const board = investorBoardOf(peopleFields.items);
  if (!board) return { show: false };
  const brief = tenant?.raiseBrief ? briefAnswers(tenant.raiseBrief) : null;
  const facts = factFields(companyFields.items, "company");
  const told = facts.filter((f) => reads(f.field));
  const allPlaces = factFields(peopleFields.items, "person");
  const places = allPlaces.filter((f) => reads(f.field));
  const { companies, contacts } = forTenant(ctx, db);
  let complete = true;

  const firmPaths = ["name", "domain", "addedBy", "investor", "createdAt", ...facts.map((f) => valuePath(f.field.key))];
  const firmsWhere = async (where: WhereClause): Promise<Firm[]> => {
    const rows: Firm[] = [];
    for (let page = 0; page < FIRMS_LIMITS.pages; page++) {
      const after = rows.at(-1)?.id;
      const next = await companies.find({ where: [where], orderBy: [["__name__", "asc"]], limit: FIRMS_LIMITS.page, select: firmPaths, ...(after ? { startAfter: [after] } : {}) });
      rows.push(...next);
      if (next.length < FIRMS_LIMITS.page) return rows;
    }
    complete = false;
    return rows;
  };
  const { firmKey: firmField, stageKey } = board.fill;
  const { byPreset } = raiseFieldsOf(peopleFields.items);
  // The days that say someone has been in touch: I sent it fills them, and so can a pasted list.
  const touched = [byPreset["raise.last_touch"], byPreset["raise.room_shared"]].flatMap((f) => f?.key ?? []);
  const personPaths = ["companyId", "memberOf", "firstName", "lastName", "email", "phone", "linkedin", "sortKey", ...[stageKey, ...(firmField ? [firmField] : []), ...touched, ...allPlaces.map((f) => f.field.key)].map(valuePath)];
  // Someone in a loan's or a grant's own stage is no investor.
  const stages = board.options.filter((o) => !(o.preset && FUNDING_ONLY.has(o.preset))).map((o) => fieldTag(stageKey, o.optionId));

  const [marked, found, pasted, ...onBoardRows] = await Promise.all([
    firmsWhere(["investor", "==", true]),
    firmsWhere(["addedBy.via", "==", "tool"]),
    // Nothing on Companies says a list was of investors: none of an older one can be told from customers.
    facts.some((f) => f.fact !== "kind" && f.fact !== "based") ? firmsWhere(["addedBy.via", "==", "paste"]) : [],
    // In the board's own order, as that is the index there is.
    ...chunksOf(stages, IN_CHUNK).map((tags) => contacts.find({ where: [["memberOf", "array-contains-any", tags]], orderBy: [["sortKey", "desc"]], limit: FIRMS_LIMITS.people, select: personPaths }) as Promise<Person[]>),
  ]);
  if (onBoardRows.some((rows) => rows.length >= FIRMS_LIMITS.people)) complete = false;
  const onBoard = [...new Map(onBoardRows.flat().map((p) => [p.id, p])).values()];

  const firms = new Map([...marked, ...found, ...pastedInvestors(pasted, facts)].map((f) => [f.id, f]));
  const read = new Map(pasted.map((f) => [f.id, f]));
  const theirs = [...new Set(onBoard.flatMap((p) => (p.companyId && !firms.has(p.companyId) ? [p.companyId] : [])))];
  const linked = new Map((await Promise.all(theirs.slice(0, FIRMS_LIMITS.firms).map((id) => read.get(id) ?? companies.getById(id)))).flatMap((f) => (f ? [[f.id, f]] : [])));
  if (theirs.length > FIRMS_LIMITS.firms) complete = false;

  const firmNamed = (p: Person): string | null => {
    const named = firmField ? p.fields?.[firmField] : null;
    return typeof named === "string" ? named : null;
  };
  const isAt = (p: Person, f: Firm | undefined): f is Firm => !!f && f.id === p.companyId && canBeTheirFirm(firmNamed(p), f);
  for (const p of onBoard) {
    const f = linked.get(p.companyId ?? "");
    if (isAt(p, f)) firms.set(f.id, f);
  }
  // Someone on the board can name a firm and not be linked to it. A name two firms share says neither.
  const byName = new Map<string, string | null>();
  for (const f of firms.values()) byName.set(firmKey(firmName(f)), byName.has(firmKey(firmName(f))) ? null : f.id);
  const there = new Map<string, Person[]>();
  for (const p of onBoard) {
    const id = isAt(p, firms.get(p.companyId ?? "")) ? p.companyId : byName.get(firmKey(firmNamed(p) ?? ""));
    if (id) there.set(id, [...(there.get(id) ?? []), p]);
  }

  const shown = [...firms.values()].sort(newestFirst).slice(0, FIRMS_LIMITS.firms);
  const others = new Map<string, Person[]>();
  const readPeople = async (ids: readonly string[]): Promise<void> => {
    const rows = (await contacts.find({ where: [["companyId", "in", [...ids]]], limit: FIRMS_LIMITS.peopleAtFirms, select: personPaths })) as Person[];
    // More people than were read, so each firm is read by itself.
    if (rows.length >= FIRMS_LIMITS.peopleAtFirms && ids.length > 1) return void (await Promise.all(ids.map((id) => readPeople([id]))));
    for (const id of ids) others.set(id, rows.filter((p) => isAt(p, firms.get(id)) && inEveryone(p)));
  };
  await Promise.all(chunksOf(shown.filter((f) => !there.has(f.id)).map((f) => f.id), IN_CHUNK).map(readPeople));

  // The fields Vizzy may not read that say something: on a firm, or on someone there, as their place can stand for its own.
  const hidden = new Set<string>();
  const holds = ({ field }: FactField, values: Firm["fields"] | Person["fields"]) => !reads(field) && wordsOf(field, values?.[field.key]) !== null;
  const lineOf = (f: Firm): FirmLine => {
    // Someone read here can have a stage too: a loan's or a grant's own, or one past the board's cap.
    const rest = others.get(f.id) ?? [];
    const staged = [...(there.get(f.id) ?? []), ...rest.filter((p) => p.fields?.[stageKey] != null)];
    const people = rest.filter((p) => p.fields?.[stageKey] == null).sort(mostActiveFirst);
    const says = saysWithPeople(investorSays(told, f.fields), [...staged, ...people], places);
    const unread = [facts.filter((x) => holds(x, f.fields)), allPlaces.filter((x) => [...staged, ...people].some((p) => holds(x, p.fields)))].flat();
    for (const x of unread) hidden.add(x.field.label);
    return {
      id: f.id,
      name: firmName(f),
      kind: says.kind,
      where: says.where,
      from: f.addedBy ? { via: f.addedBy.via, source: f.addedBy.source ?? null } : null,
      addedAt: addedAt(f) || null,
      checks: brief ? judge(says, brief) : {},
      ...standing(staged, board, touched),
      people: people.slice(0, FIRMS_LIMITS.named).map((p) => ({ id: p.id, name: personName(p) })),
      more: Math.max(0, people.length - FIRMS_LIMITS.named),
      ...(unread.length ? { hides: true as const } : {}),
    };
  };
  const lines = shown.map(lineOf);
  return { show: true, brief, firms: lines, total: firms.size, complete, stage: board.fill.stageLabel, ...(deps.reads ? { hidden: [...hidden] } : {}) };
}

