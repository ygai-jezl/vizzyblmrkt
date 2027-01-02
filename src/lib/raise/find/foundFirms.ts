import { z } from "zod";
import { addPerson } from "@/lib/audience/addPerson";
import { readFieldList } from "@/lib/audience/fieldList";
import { comparableFields, MATCH_RANK, matchField } from "@/lib/audience/fieldMatch";
import { setFieldValues, valueText } from "@/lib/audience/fields";
import { isLinkedInCompanyPage, linkedinKey, linkedinProfile, type LinkedInProfile } from "@/lib/audience/linkedin";
import { linkedinHolders } from "@/lib/audience/linkedinHolders";
import { EMAIL_RE, NAME_MAX } from "@/lib/audience/newPerson";
import { isCompanyId } from "@/lib/audience/paths";
import { personIdOf, syncPersonSafe } from "@/lib/audience/personSync";
import { boardFillOf, firmValue, type BoardFill } from "@/lib/crm/paste/board";
import { bareLabel } from "@/lib/crm/paste/keep";
import { buildSearchTokens } from "@/lib/crm/searchTokens";
import { actorOf } from "@/lib/ontology/events";
import { CONTACT_PERSON_ID } from "@/lib/ontology/person";
import { valuePath } from "@/lib/raise/pipeline/board";
import { boardKind, raiseFieldsOf, type StageOption } from "@/lib/raise/pipeline/fields";
import { FUNDING_ONLY } from "@/lib/raise/pipeline/presets";
import { foldText } from "@/lib/raise/said/introNames";
import { canBeTheirFirm } from "@/lib/raise/said/theirFirm";
import { linkedInProfileUrl } from "@/lib/raise/said/links";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Company } from "@/lib/types/company";
import type { Contact } from "@/lib/types/contact";
import type { FieldValues, RecordField } from "@/lib/types/recordField";
import { FIRM_COLUMNS } from "./find";
import { isRaiseBriefEnabled } from "../brief/flags";
import { firmKey } from "./onBoard";
import { elsewhereLine, FIND_MESSAGES, FOUND_DAYS, YOUR_LIST, type AtFirmOutcome, type FindMessage } from "./words";

/**
 * A person at each firm you found (RAISE_FOUND_FIRMS_ENABLED, ADR-0051). A tool gives firms and an
 * intro goes to a person, so the investor board names the firms an admin added from a search that
 * have nobody on it yet, and adds a person at each. Find investors adds one the same way at a firm
 * on the brand's own lists (RAISE_BRIEF_ENABLED). The routes check the switch and the admin.
 *
 * - A firm waits here for FOUND_DAYS after it was added, while nobody linked to it has a Stage. One
 *   an admin decides against leaves by itself and stays in Companies.
 * - Someone new is added by hand (addPerson): never with consent, linked to the firm, on the board's
 *   first stage. Nothing is looked up and nothing is sent.
 * - Someone already in People keeps everything they have: only an empty name, firm link, Stage or Firm
 *   is filled, so a stage never moves back. Someone at another firm, by their company in Companies or
 *   by the Firm on their card, is left as they are, and the answer names it. When someone moves only
 *   their Firm changes, so it counts over their company where the two name different firms.
 */

export interface FoundFirm {
  companyId: string;
  name: string;
  /** Another firm found has this name too, so a Firm typed on the board can't say which of them it is. */
  sameName?: true;
  place: string | null;
  investsAt: string | null;
  /** The firm's page in the tool that found it. */
  profile: string | null;
  /** People linked to it who aren't on the board, the most recently active first. */
  people: Array<{ id: string; name: string }>;
  /** How many more of them there are. */
  more: number;
}

/** Nothing on a brand with no investor board; else the firms that wait, the newest first, how many were added in that time, and the stage people start at. */
export type FoundFirms = { show: false } | { show: true; firms: FoundFirm[]; total: number; added: number; stage: string };

export interface FoundFirmsDeps {
  db?: FirestoreLike;
  now?: Date;
}

const DAY_MS = 86_400_000;
/** Firms a tool found, read a page at a time, and the most sent to the board: a search gives 50 at most, so this is weeks of adding. */
const FIRMS_PAGE = 1000;
const FIRMS_PAGES = 10;
const FIRMS_SENT = 200;
/** Ids in one query, and the most people read for them. */
const IN_CHUNK = 30;
const PEOPLE_READ = 1000;
const PEOPLE_NAMED = 3;
/** Times someone is read again before their add is left for another press. */
const TRIES = 3;

export const firmName = (c: Pick<Company, "name" | "domain">): string => c.name?.trim() || c.domain;
export const personName = (p: Pick<Contact, "firstName" | "lastName" | "email" | "phone" | "linkedin">): string =>
  [p.firstName, p.lastName].filter(Boolean).join(" ").trim() || p.email || p.phone || p.linkedin?.replace(/^https:\/\/www\./, "") || "Unnamed person";
/** As the Intro panel decides whether to show: it writes to an address or a LinkedIn page. */
export const canWrite = (p: Pick<Contact, "email" | "linkedin">): boolean => !!p.email?.includes("@") || !!linkedInProfileUrl(p.linkedin);
/** Only someone in Everyone has the tags the board reads. */
export const inEveryone = (p: Pick<Contact, "memberOf">): boolean => (p.memberOf ?? []).includes("all");

/** Where people start: Research, or the board's first stage in play once that is out of use. Never a loan's or a grant's own. */
function firstStage(options: readonly StageOption[]): StageOption | undefined {
  const live = options.filter((o) => !o.archived && !(o.preset && FUNDING_ONLY.has(o.preset)));
  return live.find((o) => o.preset === "research") ?? live.find((o) => o.role === "open" || o.role === "active");
}

export interface InvestorBoard {
  stage: RecordField;
  options: readonly StageOption[];
  /** What someone who joins it gets. */
  fill: BoardFill;
}

/** The investor board in the People fields: its Stage, and what someone who joins it gets. Null when there is none to join. */
export function investorBoardOf(items: readonly RecordField[]): InvestorBoard | null {
  const rf = raiseFieldsOf(items);
  if (!rf.stage || boardKind(rf.kinds) !== "raising") return null;
  const first = firstStage(rf.stage.options);
  const fill = first ? boardFillOf(items, first.optionId) : null;
  return fill && { stage: rf.stage.field, options: rf.stage.options, fill };
}

const boardOf = async (ctx: TenantContext, db?: FirestoreLike): Promise<InvestorBoard | null> => investorBoardOf((await readFieldList(ctx, "person", db)).items);

/**
 * The firm's own values as the card saved them, found by the names its columns had (a field a brand
 * renamed is left out). The card fills the one that can hold a value, so of several as sure to be it,
 * the first with one. Never a stage of the brand's own, such as Customer, for the rounds a firm backs.
 */
function firmFacts(items: readonly RecordField[]) {
  const find = (column: { header: string; type: RecordField["type"]; values?: readonly string[] }) => {
    const could = comparableFields(items, "company").map((f) => ({ f, rank: MATCH_RANK[matchField({ ...column, label: column.header }, [{ ...f, label: bareLabel(f) }]).kind] }));
    const surest = Math.max(MATCH_RANK.meaning, ...could.map((x) => x.rank));
    return could.filter((x) => x.rank === surest).map((x) => x.f);
  };
  const [place, investsAt, profile] = [find(FIRM_COLUMNS.place), find(FIRM_COLUMNS.investsAt), find(FIRM_COLUMNS.profile)];
  const text = (fields: readonly RecordField[], values: FieldValues) => {
    const said = fields.flatMap((f) => {
      const v = values[f.key];
      return v === null || v === undefined ? [] : [valueText(f, v).trim()];
    });
    return said.find(Boolean) ?? null;
  };
  return (values: FieldValues = {}) => {
    const page = text(profile, values);
    return { place: text(place, values), investsAt: text(investsAt, values), profile: page && /^https?:\/\//i.test(page) ? page : null };
  };
}

/** Every firm a tool found, a page at a time by id: reading them by day would need an index of its own. */
async function toolFirms(ctx: TenantContext, db?: FirestoreLike) {
  const { companies } = forTenant(ctx, db);
  const all: Array<Pick<Company, "id" | "name" | "domain" | "addedBy" | "fields">> = [];
  for (let page = 0; page < FIRMS_PAGES; page++) {
    const after = all.at(-1)?.id;
    const rows = await companies.findFields(["name", "domain", "addedBy", "fields"] as const, {
      where: [["addedBy.via", "==", "tool"]],
      orderBy: [["__name__", "asc"]],
      limit: FIRMS_PAGE,
      ...(after ? { startAfter: [after] } : {}),
    });
    all.push(...rows);
    if (rows.length < FIRMS_PAGE) break;
  }
  return all;
}

type PersonRow = Pick<Contact, "id" | "companyId" | "memberOf" | "firstName" | "lastName" | "email" | "phone" | "linkedin" | "sortKey" | "fields">;

/** The firms added from a tool's search in the last FOUND_DAYS that have nobody on the board. */
export async function readFoundFirms(ctx: TenantContext, deps: FoundFirmsDeps = {}): Promise<FoundFirms> {
  const board = await boardOf(ctx, deps.db);
  if (!board) return { show: false };
  const repo = forTenant(ctx, deps.db);
  const since = new Date((deps.now ?? new Date()).getTime() - FOUND_DAYS * DAY_MS).toISOString();
  const [companies, list] = await Promise.all([toolFirms(ctx, deps.db), readFieldList(ctx, "company", deps.db)]);
  const found = companies
    .filter((c) => (c.addedBy?.at ?? "") >= since)
    .sort((a, b) => b.addedBy!.at.localeCompare(a.addedBy!.at) || firmName(a).localeCompare(firmName(b), "en"));

  const { stageKey, stageLabel } = board.fill;
  const select = ["companyId", "memberOf", "firstName", "lastName", "email", "phone", "linkedin", "sortKey", valuePath(stageKey)];
  const chunks = Array.from({ length: Math.ceil(found.length / IN_CHUNK) }, (_, i) => found.slice(i * IN_CHUNK, (i + 1) * IN_CHUNK).map((c) => c.id));
  const waiting = new Map<string, PersonRow[]>();
  const readPeople = async (ids: readonly string[]): Promise<void> => {
    const rows = (await repo.contacts.find({ where: [["companyId", "in", [...ids]]], limit: PEOPLE_READ, select })) as PersonRow[];
    if (rows.length >= PEOPLE_READ) {
      // More people than were read, so each firm is read alone. "Nobody" can't be said of one with that many by itself.
      if (ids.length > 1) await Promise.all(ids.map((id) => readPeople([id])));
      return;
    }
    const there = rows.filter(inEveryone);
    const taken = new Set(there.filter((p) => p.fields?.[stageKey] != null).map((p) => p.companyId));
    for (const id of ids) if (!taken.has(id)) waiting.set(id, there.filter((p) => p.companyId === id));
  };
  await Promise.all(chunks.map(readPeople));

  const names = found.map((c) => firmKey(firmName(c)));
  const shared = new Set(names.filter((n, i) => names.indexOf(n) !== i));
  const facts = firmFacts(list.items);
  const firms = found.flatMap((c): FoundFirm[] => {
    const there = waiting.get(c.id);
    if (!there) return [];
    const people = [...there].sort((a, b) => (b.sortKey ?? "").localeCompare(a.sortKey ?? ""));
    return [
      {
        companyId: c.id,
        name: firmName(c),
        ...(shared.has(firmKey(firmName(c))) ? { sameName: true as const } : {}),
        ...facts(c.fields),
        people: people.slice(0, PEOPLE_NAMED).map((p) => ({ id: p.id, name: personName(p) })),
        more: Math.max(0, people.length - PEOPLE_NAMED),
      },
    ];
  });
  return { show: true, firms: firms.slice(0, FIRMS_SENT), total: firms.length, added: found.length, stage: stageLabel };
}

const FirmId = z.string().refine((id) => id.startsWith("co_") && isCompanyId(id));
/** Someone new at a firm, by a name and one way to reach them, or someone already in People, by their id. */
export const AtFirmBody = z.union([
  z.object({ companyId: FirmId, firstName: z.string().trim().max(NAME_MAX), lastName: z.string().trim().max(NAME_MAX).optional(), reach: z.string().trim().max(500) }).strict(),
  z.object({ companyId: FirmId, personId: z.string().regex(CONTACT_PERSON_ID) }).strict(),
]);
export type AtFirmAsk = z.infer<typeof AtFirmBody>;

export interface AtFirmAnswer {
  outcome: AtFirmOutcome;
  person: { id: string; name: string };
  /** The stage they are in now. */
  stage: string;
  /** An intro can go to them, by email or LinkedIn. False for someone in People with only a phone number. */
  intro: boolean;
}
type Refused = { ok: false; status: 400 | 404 | 409; error: FindMessage | "elsewhere"; message: string; personId?: string };
export type AtFirmResult = { ok: true; status: 200 | 201; value: AtFirmAnswer } | Refused;

const refused = (status: Refused["status"], error: FindMessage, personId?: string): Refused => ({ ok: false, status, error, message: FIND_MESSAGES[error], ...(personId ? { personId } : {}) });

/** Quotes and brackets as any language writes them: a copy can bring them along, and no address has one. */
const MARKS = "\\p{Ps}\\p{Pe}\\p{Pi}\\p{Pf}<>\"`";
const MARKS_BEFORE = new RegExp(`^[${MARKS}']+`, "u");
const MARKS_AFTER = new RegExp(`[${MARKS}',;.]+$`, "u");
/** Those, and an address bar's own: a page on another site can hold an @ too. */
const NOT_IN_ADDRESS = new RegExp(`[${MARKS}/:?#,;\\\\]`, "u");

/** Without what a copy brings along: marks nobody can see, a name before an address in angle brackets, a mail link's start, and any brackets, quotes and punctuation around it. */
function tidyReach(raw: string): string {
  const v = raw.replace(/\p{Cf}/gu, "").trim();
  return (/<([^<>\s]+)>[\s,;.]*$/.exec(v)?.[1] ?? v)
    .replace(MARKS_BEFORE, "")
    .replace(/^mailto:([^?]*).*$/i, "$1")
    .replace(MARKS_AFTER, "");
}

/** What was typed as a way to reach them: their LinkedIn page or an email address. */
export function readReach(raw: string): { email: string | null; profile: LinkedInProfile | null } | { error: "reach_needed" | "company_page" | "bad_reach" } {
  const v = tidyReach(raw);
  if (!v) return { error: "reach_needed" };
  const profile = linkedinProfile(v);
  if (profile) return { email: null, profile };
  if (v.length <= 320 && EMAIL_RE.test(v) && !NOT_IN_ADDRESS.test(v)) return { email: v, profile: null };
  return { error: isLinkedInCompanyPage(v) ? "company_page" : "bad_reach" };
}

interface At {
  board: InvestorBoard;
  firm: { id: string; name: string; domain: string };
  nowIso: string;
}

/**
 * Whether someone can be added at a firm here: one a tool found or, with Find investors on, one an
 * admin pasted, as an investor or on a list from before that was kept. Any other company has its own
 * ways to add people.
 */
const takesPeople = (c: Company | null): c is Company => c?.addedBy?.via === "tool" || (isRaiseBriefEnabled() && !!c && (!!c.investor || c.addedBy?.via === "paste"));

/** Add someone new at a firm, or put someone already in People there on the board. */
export async function addAtFirm(ctx: TenantContext, ask: AtFirmAsk, deps: FoundFirmsDeps = {}): Promise<AtFirmResult> {
  const board = await boardOf(ctx, deps.db);
  if (!board) return refused(409, "not_set_up");
  const repo = forTenant(ctx, deps.db);
  const company = await repo.companies.getById(ask.companyId);
  if (!takesPeople(company)) return refused(404, "firm_gone");
  const at: At = { board, firm: { id: company.id, name: firmName(company), domain: company.domain }, nowIso: (deps.now ?? new Date()).toISOString() };

  if ("personId" in ask) return place(ctx, ask.personId, null, at, deps);

  const typed = { firstName: ask.firstName, lastName: ask.lastName || null };
  if (!typed.firstName) return refused(400, "name_needed");
  const reach = readReach(ask.reach);
  if ("error" in reach) return refused(400, reach.error);
  if (reach.profile) {
    // Someone known by an address can hold this profile too, so it is looked for before their key is.
    const own = personIdOf(ctx.tenantId, linkedinKey(reach.profile));
    const holders = await linkedinHolders(repo.contacts, reach.profile, 10);
    // Of two people who hold it: one the board can show, then one already at this firm, then the one known by it.
    const rank = (h: Contact) => (inEveryone(h) ? 0 : 4) + (h.companyId === at.firm.id ? 0 : h.id === own ? 1 : 2);
    const [held] = holders.sort((a, b) => rank(a) - rank(b));
    if (held) return place(ctx, held.id, typed, at, deps);
  }
  const { fill } = board;
  const firm = firmValue(at.firm.name);
  const r = await addPerson(
    ctx,
    {
      ...typed,
      email: reach.email,
      phone: null,
      linkedin: reach.profile?.url ?? null,
      companyId: at.firm.id,
      // Always said, as their first intro tells them where their details came from.
      source: company.addedBy?.source ?? YOUR_LIST,
      fields: { [fill.stageKey]: fill.stage, ...(fill.firmKey && firm ? { [fill.firmKey]: firm } : {}) },
      via: "form",
      agreed: null,
      draftId: null,
    },
    { db: deps.db, nowIso: at.nowIso, fields: true },
  );
  // Nothing was written: the board's own fields changed since they were read above.
  if (r.outcome === "rejected") return refused(409, r.error === "no_user" ? "failed" : "board_changed");
  if (r.outcome === "created" && r.fields === "saved") {
    await recount(ctx, at, deps);
    return { ok: true, status: 201, value: { outcome: "added", person: { id: r.personId, name: personName({ ...typed, email: null, phone: null }) }, stage: fill.stageLabel, intro: true } };
  }
  // In People already by that address or page, or added a moment ago with the board's values not saved.
  return place(ctx, r.personId, typed, at, deps, r.outcome === "created");
}

type Typed = { firstName: string; lastName: string | null } | null;

/** A name's words, as two names are compared: no capitals, no accents. */
const wordsOf = (name: string | null | undefined): string[] => foldText(name ?? "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The firm someone's Firm names, when that is another one and nothing links them to this one. */
function otherFirm(p: Pick<Contact, "companyId" | "fields">, { board: { fill }, firm }: At): string | null {
  const named = fill.firmKey && p.companyId !== firm.id ? p.fields?.[fill.firmKey] : null;
  return typeof named !== "string" || canBeTheirFirm(named, firm) ? null : named.trim();
}

/**
 * The names someone has, with what was typed where they have none. An address a firm shares can be
 * someone else's too, so nothing typed counts once a part of it can't be their name: "Jo" can be
 * Joanna, "Sam Sample" can't.
 */
function namesOf(p: Pick<Contact, "firstName" | "lastName">, typed: Typed): { firstName: string | null; lastName: string | null } {
  const [first, last] = [p.firstName || null, p.lastName || null];
  const alike = (a: string | null, b: string | null) => {
    const [x, y] = [a, b].map((name) => wordsOf(name).join(" ")) as [string, string];
    return x.startsWith(y) || y.startsWith(x);
  };
  if (!typed || !alike(first, typed.firstName) || !alike(last, typed.lastName)) return { firstName: first, lastName: last };
  // A whole name kept as a first name has the last name in it.
  const whole = wordsOf(first).slice(1).some((w) => wordsOf(typed.lastName).includes(w));
  return { firstName: first ?? typed.firstName, lastName: last ?? (whole ? null : typed.lastName) };
}

/** What they get where they have nothing: their link to the firm, and the name typed. `guess`: a link that counts as none. */
function emptyOf(p: Contact, typed: Typed, firmId: string, guess: string | null): Partial<Contact> {
  const { firstName, lastName } = namesOf(p, typed);
  const patch: Partial<Contact> = {
    ...(p.companyId && p.companyId !== guess ? {} : { companyId: firmId }),
    ...(firstName && !p.firstName ? { firstName } : {}),
    ...(lastName && !p.lastName ? { lastName } : {}),
  };
  if (patch.firstName || patch.lastName) patch.searchTokens = buildSearchTokens([...(p.searchTokens ?? []), patch.firstName, patch.lastName]);
  return patch;
}

/**
 * Put someone in People on the board at a firm: their link to it, an empty name, their Stage and
 * their Firm, each only when it is empty as it is written. Read again when someone else changed them
 * meanwhile, or when no answer came back to say whether they were saved.
 */
async function place(ctx: TenantContext, personId: string, typed: Typed, at: At, deps: FoundFirmsDeps, fresh = false): Promise<AtFirmResult> {
  const repo = forTenant(ctx, deps.db);
  const { stage, fill } = at.board;
  /** Their values went out and nothing came back, so a stage they have now can be the one sent here. */
  let unsure = false;
  for (let tries = 0; tries < TRIES; tries++) {
    const held = await repo.contacts.getById(personId);
    if (!held) return refused(404, "person_gone");
    const name = personName({ ...held, ...namesOf(held, typed) });
    if (!inEveryone(held)) {
      if (!held.needsSync) return refused(409, "not_in_everyone", personId);
      // Someone who has just signed up is in Everyone once they are synced, which the sweep hasn't done yet.
      await syncPersonSafe(ctx, held.contactKey, { db: deps.db });
      continue;
    }
    const was = held.fields?.[fill.stageKey] ?? null;
    const linked = held.companyId && held.companyId !== at.firm.id ? held.companyId : null;
    const company = linked ? await repo.companies.getById(linked) : null;
    // A company that isn't in Companies was only worked out from their address, so it gives way to this firm.
    const guess = company ? null : linked;
    const named = fill.firmKey ? held.fields?.[fill.firmKey] : null;
    // By its whole name, as Find investors finds them there: that page is off until its switch is on.
    const moved = isRaiseBriefEnabled() && !!company && typeof named === "string" && firmKey(named) === firmKey(at.firm.name) && !canBeTheirFirm(named, company);
    const elsewhere = company && !moved ? firmName(company) : otherFirm(held, at);
    if (elsewhere) return { ok: false, status: 409, error: "elsewhere", message: elsewhereLine(name, elsewhere, was === null ? stage.label : null), personId };
    if (Object.keys(emptyOf(held, typed, at.firm.id, guess)).length) {
      const free = (now: Contact) => inEveryone(now) && (!now.companyId || now.companyId === at.firm.id || now.companyId === (moved ? linked : guess)) && !otherFirm(now, at);
      if (!(await repo.contacts.claim(personId, (now) => (free(now) ? { ...emptyOf(now, typed, at.firm.id, guess), updatedAt: at.nowIso } : null)))) continue;
    }

    const firm = firmValue(at.firm.name);
    const changes: Record<string, string> = {
      ...(was === null ? { [fill.stageKey]: fill.stage } : {}),
      ...(fill.firmKey && firm && (held.fields?.[fill.firmKey] ?? null) === null ? { [fill.firmKey]: firm } : {}),
    };
    const set = Object.keys(changes).length
      ? await setFieldValues(
          ctx,
          { object: "person", recordId: personId, changes, by: actorOf(ctx), source: "editor", expect: Object.fromEntries(Object.keys(changes).map((k) => [k, null])), nowIso: at.nowIso },
          { db: deps.db },
        ).catch(() => null)
      : { ok: true as const };
    if (set?.ok) {
      await recount(ctx, at, deps);
      const outcome: AtFirmOutcome = fresh ? "added" : was === null || (unsure && was === fill.stage) ? "placed" : "here";
      return { ok: true, status: fresh ? 201 : 200, value: { outcome, person: { id: personId, name }, stage: was === null ? fill.stageLabel : valueText(stage, was), intro: canWrite(held) } };
    }
    if (set && set.error !== "stale") break;
    unsure ||= !set;
  }
  await recount(ctx, at, deps);
  return refused(409, "not_placed", personId);
}

/** The firm's count of people, as a paste keeps it. A count that fails is put right by the next one. */
async function recount(ctx: TenantContext, at: At, deps: FoundFirmsDeps): Promise<void> {
  const repo = forTenant(ctx, deps.db);
  try {
    const contactCount = await repo.contacts.count([["companyId", "==", at.firm.id]]);
    await repo.companies.update(at.firm.id, { contactCount, updatedAt: at.nowIso });
  } catch {
    // The next add, or the company's own lookup, counts again.
  }
}
