import { z } from "zod";
import { addPerson } from "@/lib/audience/addPerson";
import { readFieldList } from "@/lib/audience/fieldList";
import { comparableFields, matchField } from "@/lib/audience/fieldMatch";
import { setFieldValues, valueText } from "@/lib/audience/fields";
import { isLinkedInCompanyPage, linkedinKey, linkedinProfile, type LinkedInProfile } from "@/lib/audience/linkedin";
import { EMAIL_RE, NAME_MAX } from "@/lib/audience/newPerson";
import { isCompanyId } from "@/lib/audience/paths";
import { personIdOf } from "@/lib/audience/personSync";
import { boardChoiceOf, boardFillOf, firmValue, type BoardFill } from "@/lib/crm/paste/board";
import { buildSearchTokens } from "@/lib/crm/searchTokens";
import { actorOf } from "@/lib/ontology/events";
import { CONTACT_PERSON_ID } from "@/lib/ontology/person";
import { valuePath } from "@/lib/raise/pipeline/board";
import { boardKind, raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { linkedInProfileUrl } from "@/lib/raise/said/links";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Company } from "@/lib/types/company";
import type { Contact } from "@/lib/types/contact";
import type { FieldValues, RecordField } from "@/lib/types/recordField";
import { FIRM_COLUMNS } from "./find";
import { elsewhereLine, FIND_MESSAGES, FOUND_DAYS, type AtFirmOutcome, type FindMessage } from "./words";

/**
 * A person at each firm you found (RAISE_FOUND_FIRMS_ENABLED, ADR-0051). A tool gives firms and an
 * intro goes to a person, so the investor board names the firms an admin added from a search that
 * have nobody on it yet, and adds a person at each. The routes check the switch and the admin.
 *
 * - A firm waits here for FOUND_DAYS after it was added, while nobody linked to it has a Stage. One
 *   an admin decides against leaves by itself and stays in Companies.
 * - Someone new is added by hand (addPerson): never with consent, linked to the firm, on the board's
 *   first open stage. Nothing is looked up and nothing is sent.
 * - Someone already in People keeps everything they have: only an empty name, firm link, Stage or Firm
 *   is filled, so a stage never moves back. Someone linked to another company is left as they are,
 *   and the answer says where they work.
 */

export interface FoundFirm {
  companyId: string;
  name: string;
  place: string | null;
  investsAt: string | null;
  /** The firm's page in the tool that found it. */
  profile: string | null;
  /** People linked to it who aren't on the board, the most recently active first. */
  people: Array<{ id: string; name: string }>;
  /** How many more of them there are. */
  more: number;
}

/** Nothing on a brand with no investor board; else the firms that wait, the newest first, and the stage people start at. */
export type FoundFirms = { show: false } | { show: true; firms: FoundFirm[]; total: number; stage: string };

export interface FoundFirmsDeps {
  db?: FirestoreLike;
  now?: Date;
}

const DAY_MS = 86_400_000;
/** The most firms read, and sent to the board: a search gives 50 at most, so this is weeks of adding. */
const FIRMS_READ = 1000;
const FIRMS_SENT = 200;
/** Ids in one query, and the most people read for them. */
const IN_CHUNK = 30;
const PEOPLE_READ = 1000;
const PEOPLE_NAMED = 3;

const firmName = (c: Pick<Company, "name" | "domain">): string => c.name?.trim() || c.domain;
const personName = (p: Pick<Contact, "firstName" | "lastName" | "email" | "phone" | "linkedin">): string =>
  [p.firstName, p.lastName].filter(Boolean).join(" ").trim() || p.email || p.phone || p.linkedin?.replace(/^https:\/\/www\./, "") || "Unnamed person";
/** As the Intro panel decides whether to show: it writes to an address or a LinkedIn page. */
const canWrite = (p: Pick<Contact, "email" | "linkedin">): boolean => !!p.email?.includes("@") || !!linkedInProfileUrl(p.linkedin);
/** Only someone in Everyone has the tags the board reads. */
const inEveryone = (p: Pick<Contact, "memberOf">): boolean => (p.memberOf ?? []).includes("all");

/** The investor board as it is now: its Stage, and what someone who joins it gets. Null when there is none to join. */
async function boardOf(ctx: TenantContext, db?: FirestoreLike): Promise<{ stage: RecordField; fill: BoardFill } | null> {
  const { items } = await readFieldList(ctx, "person", db);
  const rf = raiseFieldsOf(items);
  if (!rf.stage || boardKind(rf.kinds) !== "raising") return null;
  const first = boardChoiceOf(items)?.first;
  const fill = first ? boardFillOf(items, first) : null;
  return fill && { stage: rf.stage.field, fill };
}

/** The firm's own values as the card saved them, found by the names its columns had (a field a brand renamed is left out). */
function firmFacts(items: readonly RecordField[]) {
  const fields = comparableFields(items, "company");
  const find = ({ header, type }: { header: string; type: RecordField["type"] }) => {
    const m = matchField({ label: header, type }, fields);
    return m.kind === "same" || m.kind === "meaning" ? m.field : null;
  };
  const [place, investsAt, profile] = [find(FIRM_COLUMNS.place), find(FIRM_COLUMNS.investsAt), find(FIRM_COLUMNS.profile)];
  const text = (f: RecordField | null, values: FieldValues) => {
    const v = f ? values[f.key] : null;
    return (f && v !== null && v !== undefined && valueText(f, v).trim()) || null;
  };
  return (values: FieldValues = {}) => {
    const page = text(profile, values);
    return { place: text(place, values), investsAt: text(investsAt, values), profile: page && /^https?:\/\//i.test(page) ? page : null };
  };
}

type PersonRow = Pick<Contact, "id" | "companyId" | "memberOf" | "firstName" | "lastName" | "email" | "phone" | "linkedin" | "sortKey" | "fields">;

/** The firms added from a tool's search in the last FOUND_DAYS that have nobody on the board. */
export async function readFoundFirms(ctx: TenantContext, deps: FoundFirmsDeps = {}): Promise<FoundFirms> {
  const board = await boardOf(ctx, deps.db);
  if (!board) return { show: false };
  const repo = forTenant(ctx, deps.db);
  const since = new Date((deps.now ?? new Date()).getTime() - FOUND_DAYS * DAY_MS).toISOString();
  const [companies, list] = await Promise.all([
    repo.companies.findFields(["name", "domain", "addedBy", "fields"] as const, { where: [["addedBy.via", "==", "tool"]], limit: FIRMS_READ }),
    readFieldList(ctx, "company", deps.db),
  ]);
  const found = companies
    .filter((c) => (c.addedBy?.at ?? "") >= since)
    .sort((a, b) => b.addedBy!.at.localeCompare(a.addedBy!.at) || firmName(a).localeCompare(firmName(b), "en"));

  const { stageKey, stageLabel } = board.fill;
  const select = ["companyId", "memberOf", "firstName", "lastName", "email", "phone", "linkedin", "sortKey", valuePath(stageKey)];
  const chunks = Array.from({ length: Math.ceil(found.length / IN_CHUNK) }, (_, i) => found.slice(i * IN_CHUNK, (i + 1) * IN_CHUNK).map((c) => c.id));
  const waiting = new Map<string, PersonRow[]>();
  await Promise.all(
    chunks.map(async (ids) => {
      const rows = (await repo.contacts.find({ where: [["companyId", "in", ids]], limit: PEOPLE_READ, select })) as PersonRow[];
      const there = rows.filter(inEveryone);
      const taken = new Set(there.filter((p) => p.fields?.[stageKey] != null).map((p) => p.companyId));
      // More people than were read: "nobody" can't be said of these firms, so they are left out.
      if (rows.length >= PEOPLE_READ) return;
      for (const id of ids) if (!taken.has(id)) waiting.set(id, there.filter((p) => p.companyId === id));
    }),
  );

  const facts = firmFacts(list.items);
  const firms = found.flatMap((c): FoundFirm[] => {
    const there = waiting.get(c.id);
    if (!there) return [];
    const people = [...there].sort((a, b) => (b.sortKey ?? "").localeCompare(a.sortKey ?? ""));
    return [
      {
        companyId: c.id,
        name: firmName(c),
        ...facts(c.fields),
        people: people.slice(0, PEOPLE_NAMED).map((p) => ({ id: p.id, name: personName(p) })),
        more: Math.max(0, people.length - PEOPLE_NAMED),
      },
    ];
  });
  return { show: true, firms: firms.slice(0, FIRMS_SENT), total: firms.length, stage: stageLabel };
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

/** What was typed as a way to reach them: their LinkedIn page or an email address. */
export function readReach(raw: string): { email: string | null; profile: LinkedInProfile | null } | { error: "reach_needed" | "company_page" | "bad_reach" } {
  const v = raw.trim();
  if (!v) return { error: "reach_needed" };
  const profile = linkedinProfile(v);
  if (profile) return { email: null, profile };
  if (v.length <= 320 && EMAIL_RE.test(v)) return { email: v, profile: null };
  return { error: isLinkedInCompanyPage(v) ? "company_page" : "bad_reach" };
}

interface At {
  board: NonNullable<Awaited<ReturnType<typeof boardOf>>>;
  firm: { id: string; name: string };
  nowIso: string;
}

/** Add someone new at a firm, or put someone already in People there on the board. */
export async function addAtFirm(ctx: TenantContext, ask: AtFirmAsk, deps: FoundFirmsDeps = {}): Promise<AtFirmResult> {
  const board = await boardOf(ctx, deps.db);
  if (!board) return refused(409, "not_set_up");
  const repo = forTenant(ctx, deps.db);
  const company = await repo.companies.getById(ask.companyId);
  // Only a firm a tool found: any other company has its own ways to add people.
  if (company?.addedBy?.via !== "tool") return refused(404, "firm_gone");
  const at: At = { board, firm: { id: company.id, name: firmName(company) }, nowIso: (deps.now ?? new Date()).toISOString() };

  if ("personId" in ask) return place(ctx, ask.personId, null, at, deps);

  const typed = { firstName: ask.firstName, lastName: ask.lastName || null };
  if (!typed.firstName) return refused(400, "name_needed");
  const reach = readReach(ask.reach);
  if ("error" in reach) return refused(400, reach.error);
  if (reach.profile) {
    // Someone known by an address can hold this profile too, so it is looked for before their key is.
    const { url } = reach.profile;
    const own = personIdOf(ctx.tenantId, linkedinKey(reach.profile));
    const holders = await repo.contacts.find({ where: [["linkedin", "==", url]], limit: 3 });
    const held = holders.find((h) => h.id === own) ?? holders[0];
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
      source: company.addedBy.source ?? null,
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

/**
 * Put someone in People on the board at a firm: their link to it, an empty name, their Stage and
 * their Firm, each only when it is empty. Read again once when someone else changed them meanwhile.
 */
async function place(ctx: TenantContext, personId: string, typed: { firstName: string; lastName: string | null } | null, at: At, deps: FoundFirmsDeps, fresh = false): Promise<AtFirmResult> {
  const repo = forTenant(ctx, deps.db);
  const { stage, fill } = at.board;
  for (let tries = 0; tries < 2; tries++) {
    const held = await repo.contacts.getById(personId);
    if (!held) return refused(404, "person_gone");
    const name = personName({ ...held, firstName: held.firstName ?? typed?.firstName, lastName: held.lastName ?? typed?.lastName });
    if (!inEveryone(held)) return refused(409, "not_in_everyone", personId);
    if (held.companyId && held.companyId !== at.firm.id) {
      const other = await repo.companies.getById(held.companyId);
      return { ok: false, status: 409, error: "elsewhere", message: elsewhereLine(name, other && firmName(other), stage.label), personId };
    }
    const patch: Partial<Contact> = {
      ...(held.companyId ? {} : { companyId: at.firm.id }),
      ...(typed?.firstName && !held.firstName ? { firstName: typed.firstName } : {}),
      ...(typed?.lastName && !held.lastName ? { lastName: typed.lastName } : {}),
    };
    if (patch.firstName || patch.lastName) patch.searchTokens = buildSearchTokens([...(held.searchTokens ?? []), patch.firstName, patch.lastName]);
    if (Object.keys(patch).length) await repo.contacts.update(personId, { ...patch, updatedAt: at.nowIso });

    const was = held.fields?.[fill.stageKey] ?? null;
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
      const outcome: AtFirmOutcome = was !== null ? "here" : fresh ? "added" : "placed";
      return { ok: true, status: fresh ? 201 : 200, value: { outcome, person: { id: personId, name }, stage: was === null ? fill.stageLabel : valueText(stage, was), intro: canWrite(held) } };
    }
    if (set?.error !== "stale") break;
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
    // The next add, or the enrichment sweep, counts again.
  }
}
