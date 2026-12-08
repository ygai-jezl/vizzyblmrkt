import { forTenant, type WhereClause } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Contact, PersonProductLink } from "@/lib/types/contact";
import { queryToken } from "@/lib/crm/searchTokens";
import { ENVIRONMENT_LABEL, environmentOf, productNameOf } from "@/lib/connect/environments";
import { loadPeopleConnections } from "./personSync";
import { ENTITY_ID_RE } from "@/lib/connect/v2/contract";
import { isFilterType, liveOptions, type FieldValue, type FieldType, type RecordField } from "@/lib/types/recordField";
import { CHECKED, fieldTag, parseFieldTag } from "./fieldTags";
import { readFieldList } from "./fieldList";
import { MANY_LAUNCHES_TAG } from "@/lib/ideas/list";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isConsentCheckEnabled } from "@/lib/consent/flags";
import { personReach, personReachOf } from "@/lib/consent/view";
import { readConsentInputs } from "@/lib/email/consentCheck";
import type { ConsentWhy } from "@/lib/ontology/consent";
import { ideaWord } from "@/lib/nav/terms";

/**
 * Audience → People (AUDIENCE_ONE_VIEW_ENABLED): one list of everyone a brand knows,
 * from the person records. Firestore allows one array-contains a query, so the list
 * shows one group at a time (a `memberOf` tag: everyone, a launch, how they joined, a
 * product, or a stage in one product), optionally only those we can email. With
 * AUDIENCE_FIELD_FILTERS_ENABLED a group can also be a field value or a product group, through
 * the same tags and indexes. With LAUNCH_IDEAS_ENABLED it can be everyone in more than one launch. Search looks through everyone. Pages of 50, newest activity first,
 * with a real total.
 */

export const PEOPLE_PAGE = 50;

const ID = "[A-Za-z0-9_-]{1,128}";
// launches:many: in two or more launches that aren't Just a list (LAUNCH_IDEAS_ENABLED).
const TAG = new RegExp(
  `^(all|launch:any|product:any|via:(form|site)|launches:many|launch:${ID}|product:${ID}|quiet:${ID}|stage:${ID}:(new|onboarding|stuck|activated|member))$`,
);

/** Whether a string is a group the list can show. */
export function isPeopleTag(tag: string): boolean {
  return TAG.test(tag);
}

/** Active in one product inside its quiet clock (personLinks.ts activeTag): counted, never a group of the list. */
const ACTIVE_TAG = new RegExp(`^active:${ID}$`);

/** A product group: `group:<connectionId>:<the product's own entity id>`, which may hold `.` and `:`. */
const GROUP_TAG = new RegExp(`^group:(${ID}):(${ENTITY_ID_RE.source.replace(/^\^|\$$/g, "")})$`);

/** A product group's parts, or null. */
export function parseGroupTag(tag: string): { connectionId: string; entityId: string } | null {
  const m = GROUP_TAG.exec(tag);
  return m ? { connectionId: m[1]!, entityId: m[2]! } : null;
}

/**
 * Whether a string is a field value or a product group the list can show (with
 * AUDIENCE_FIELD_FILTERS_ENABLED): `field:<fieldId>:<optionId|yes>` or a group tag.
 */
export function isFilterTag(tag: string): boolean {
  return parseFieldTag(tag) !== null || parseGroupTag(tag) !== null;
}

/** Whether a string can be a page cursor (a sort key: `activeAt|id`). */
export function isPeopleCursor(cursor: string): boolean {
  const [at, id, ...rest] = cursor.split("|");
  return rest.length === 0 && !!at && !Number.isNaN(Date.parse(at)) && !!id && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

export interface PeopleQuery {
  /** The group to show (a memberOf tag); "all" for everyone. */
  tag: string;
  /** Only people we can email. */
  canEmail: boolean;
  /** Search everyone by name, address or domain; the group and can-email don't apply. */
  q: string;
  /** From the previous page: the last row's sort key. */
  cursor: string | null;
}

export interface PeopleRow {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  launches: Array<{ id: string; name: string; status: string; via: "form" | "site" }>;
  products: Array<{ id: string; name: string; stage: PersonProductLink["stage"]; quiet: boolean; lastActiveAt: string | null }>;
  reach: "yes" | "limited" | "no";
  /** A brand-wide opt-out: why nothing can be sent. */
  blocked: "unsubscribe" | "spam" | "hard_bounce" | null;
  activeAt: string | null;
  /** Someone on the team added them by hand (New person). */
  addedByHand: boolean;
  /** Added by hand, and the team withdrew the agreement it recorded. */
  consentWithdrawn: boolean;
  /**
   * With the consent check on (CONSENT_CHECK_ENABLED), the record's answer, as every send asks it:
   * whether anything but transactional email may reach them (some: not everywhere), and if not why.
   * Absent while it is off, and Can email reads reach as before.
   */
  consent?: { ok: boolean; why: ConsentWhy | null; some: boolean };
  /** With field filters on: their values for the fields the list can filter by. */
  fields?: Record<string, FieldValue>;
}

/** Launch and product names by id, for the rows and the filters. An unnamed launch names an idea while the words are on. Views read rows with them too. */
export async function sourceNames(ctx: TenantContext, db?: FirestoreLike) {
  const [campaigns, connections] = await Promise.all([forTenant(ctx, db).campaigns.find({ limit: 500 }), loadPeopleConnections(ctx, db)]);
  const word = ideaWord(isIdeaWordsEnabled());
  const launches = new Map(campaigns.map((c) => [c.id, c.waitlistName || `Untitled ${word.one}`]));
  const products = new Map(
    [...connections.values()].map((c) => {
      const env = environmentOf(c);
      return [c.id, `${productNameOf(c)}${env ? ` · ${ENVIRONMENT_LABEL[env]}` : ""}`];
    }),
  );
  return { launches, products, word };
}

/** One person as a row of the list (views show the same rows). */
export function rowOf(c: Contact, names: Awaited<ReturnType<typeof sourceNames>>, fieldIds?: ReadonlySet<string>): PeopleRow {
  const name = [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || null;
  return {
    id: c.id,
    name,
    email: c.email ?? null,
    phone: c.email ? null : (c.phone ?? null),
    launches: (c.campaigns ?? [])
      .filter((l) => l.status !== "deleted")
      .map((l) => ({ id: l.campaignId, name: names.launches.get(l.campaignId) ?? names.word.A, status: l.status, via: l.joinedVia ?? "form" })),
    products: (c.products ?? []).map((p) => ({
      id: p.connectionId,
      name: names.products.get(p.connectionId) ?? "A product",
      stage: p.stage,
      quiet: p.quiet,
      lastActiveAt: p.lastActiveAt ?? null,
    })),
    reach: c.reach ?? "no",
    blocked: c.optOuts?.blocked ?? null,
    activeAt: c.activeAt ?? null,
    addedByHand: !!c.addedBy,
    consentWithdrawn: !!c.addedBy && c.consent?.marketing_email?.state === "withdrawn",
    // From the person record alone; the lists put the address's opt-out rows in (withConsentReach).
    ...(isConsentCheckEnabled() ? { consent: personReach(c) } : {}),
    ...(fieldIds ? { fields: Object.fromEntries(Object.entries(c.fields ?? {}).filter(([id]) => fieldIds.has(id))) } : {}),
  };
}

function whereOf(q: PeopleQuery): WhereClause[] {
  const token = q.q ? queryToken(q.q) : "";
  if (token) return [["searchTokens", "array-contains", token]];
  return [["memberOf", "array-contains", q.tag], ...(q.canEmail ? ([["reach", "==", "yes"]] as WhereClause[]) : [])];
}

/** One page of the list, and the total on the first page. */
export async function listPeople(
  ctx: TenantContext,
  q: PeopleQuery,
  db?: FirestoreLike,
  opts: { fieldIds?: ReadonlySet<string> } = {},
): Promise<{ people: PeopleRow[]; nextCursor: string | null; total: number | null }> {
  const repo = forTenant(ctx, db);
  const where = whereOf(q);
  const [rows, total, names] = await Promise.all([
    repo.contacts.find({ where, orderBy: [["sortKey", "desc"]], limit: PEOPLE_PAGE + 1, ...(q.cursor ? { startAfter: [q.cursor] } : {}) }),
    q.cursor ? Promise.resolve(null) : repo.contacts.count(where),
    sourceNames(ctx, db),
  ]);
  const page = rows.slice(0, PEOPLE_PAGE);
  const nextCursor = rows.length > PEOPLE_PAGE ? (page[page.length - 1]!.sortKey ?? null) : null;
  return { people: await withConsentReach(ctx, page.map((c) => rowOf(c, names, opts.fieldIds)), db), nextCursor, total };
}

/**
 * With the consent check on: each row's Can email from the same inputs every send reads (their
 * record and their address's opt-out rows, 100 people per read), so the list never says yes to an
 * address a send stops. Rows with no address keep the record's own answer. Off: the rows as they are.
 */
export async function withConsentReach<R extends PeopleRow>(ctx: TenantContext, rows: R[], db?: FirestoreLike): Promise<R[]> {
  if (!isConsentCheckEnabled() || !rows.length) return rows;
  const inputs = await readConsentInputs(ctx, rows.map((r) => ({ email: r.email })), { db }).catch(() => null);
  if (!inputs) return rows;
  return rows.map((r, i) => {
    const got = inputs[i];
    return got ? { ...r, consent: personReachOf(got, r.products.map((p) => p.id)) } : r;
  });
}

/**
 * How many people carry one tag now, optionally only those we can email: one count() on the
 * memberOf index (with reach, the same index the list's Only people we can email uses). For the
 * Raise kit's deck numbers, so it refuses `all`: Everyone holds investors, partners and anyone
 * added by hand, never an audience to show. It takes the list's other groups and `active:<id>`,
 * and refuses anything else.
 */
export async function countTag(ctx: TenantContext, tag: string, opts: { canEmail?: boolean; db?: FirestoreLike } = {}): Promise<number> {
  if (tag === "all" || !(isPeopleTag(tag) || ACTIVE_TAG.test(tag))) throw new Error("countTag: not a group a deck may count");
  return forTenant(ctx, opts.db).contacts.count(whereOf({ tag, canEmail: opts.canEmail === true, q: "", cursor: null }));
}

/** A field the list can filter by, with its options in use (a ticked checkbox is the option "yes"). Counted on demand. */
export interface FilterField {
  id: string;
  label: string;
  type: FieldType;
  options: Array<{ id: string; label: string }>;
}

/** The People fields in use the list can filter by: select, multi select, status and checkbox. */
export function filterFields(items: readonly RecordField[]): FilterField[] {
  return items
    .filter((f) => !f.archivedAt && isFilterType(f.type))
    .map((f) => ({
      id: f.key,
      label: f.label,
      type: f.type,
      options: f.type === "checkbox" ? [{ id: CHECKED, label: "Yes" }] : liveOptions(f).map((o) => ({ id: o.id, label: o.label })),
    }));
}

export interface PeopleFilters {
  /** With field filters on: the fields the list can filter by, without counts. */
  fields?: FilterField[];
  everyone: number;
  canEmail: number;
  via: { form: number; site: number };
  launches: Array<{ id: string; name: string; count: number }>;
  /** With ideas on: how many people are in more than one launch (`launches:many`). */
  manyLaunches?: number;
  products: Array<{ id: string; name: string; count: number; stages: Record<"new" | "onboarding" | "stuck" | "activated" | "quiet", number> }>;
}

const STAGES = ["new", "onboarding", "stuck", "activated"] as const;

/**
 * The groups this brand's list can show, each with how many people are in it, with `fields` the
 * fields it can filter by, and with `manyLaunches` (ideas on) how many are in more than one launch.
 */
export async function peopleFilters(ctx: TenantContext, db?: FirestoreLike, opts: { fields?: boolean; manyLaunches?: boolean } = {}): Promise<PeopleFilters> {
  const repo = forTenant(ctx, db);
  const names = await sourceNames(ctx, db);
  const count = (tag: string, canEmail = false) => repo.contacts.count(whereOf({ tag, canEmail, q: "", cursor: null }));
  const [everyone, canEmail, form, site, launches, products, fieldList, manyLaunches] = await Promise.all([
    count("all"),
    count("all", true),
    count("via:form"),
    count("via:site"),
    Promise.all([...names.launches].map(async ([id, name]) => ({ id, name, count: await count(`launch:${id}`) }))),
    Promise.all(
      [...names.products].map(async ([id, name]) => {
        const [total, quiet, ...stages] = await Promise.all([count(`product:${id}`), count(`quiet:${id}`), ...STAGES.map((s) => count(`stage:${id}:${s}`))]);
        return {
          id,
          name,
          count: total,
          stages: { ...(Object.fromEntries(STAGES.map((s, i) => [s, stages[i]!])) as Record<(typeof STAGES)[number], number>), quiet },
        };
      }),
    ),
    opts.fields ? readFieldList(ctx, "person", db) : Promise.resolve(null),
    opts.manyLaunches ? count(MANY_LAUNCHES_TAG) : Promise.resolve(null),
  ]);
  return {
    ...(fieldList ? { fields: filterFields(fieldList.items) } : {}),
    everyone,
    canEmail,
    via: { form, site },
    launches,
    ...(manyLaunches !== null ? { manyLaunches } : {}),
    products,
  };
}

/**
 * How many people have each option of one field, counted when its menu opens so a page load
 * never runs one count per option. Null for a field the list can't filter by.
 */
export async function fieldOptionCounts(ctx: TenantContext, fieldId: string, db?: FirestoreLike): Promise<Record<string, number> | null> {
  const list = await readFieldList(ctx, "person", db);
  const field = filterFields(list.items).find((f) => f.id === fieldId);
  if (!field) return null;
  const repo = forTenant(ctx, db);
  const counts = await Promise.all(field.options.map((o) => repo.contacts.count([["memberOf", "array-contains", fieldTag(field.id, o.id)]])));
  return Object.fromEntries(field.options.map((o, i) => [o.id, counts[i]!]));
}

/** The fields the list shows values for: those it can filter by. */
export async function filterFieldIds(ctx: TenantContext, db?: FirestoreLike): Promise<Set<string>> {
  return new Set(filterFields((await readFieldList(ctx, "person", db)).items).map((f) => f.id));
}

/**
 * A product group's name, for its pill: read from one person in it (the first by the list's order,
 * through the memberOf index) and their user in that product. Null when nobody is in it.
 */
export async function groupLabel(ctx: TenantContext, tag: string, db?: FirestoreLike): Promise<string | null> {
  const g = parseGroupTag(tag);
  if (!g) return null;
  const repo = forTenant(ctx, db);
  const [someone] = await repo.contacts.find({ where: [["memberOf", "array-contains", tag]], orderBy: [["sortKey", "desc"]], limit: 1 });
  const link = someone?.products?.find((p) => p.connectionId === g.connectionId && p.groups.includes(g.entityId));
  if (!link) return null;
  const [user, connection] = await Promise.all([repo.productUsers.getById(link.productUserId), repo.productConnections.getById(g.connectionId)]);
  const entity = user?.entities?.[g.entityId];
  if (!entity?.name) return null;
  const kind = connection?.catalog?.entityKinds?.find((k) => k.kind === entity.kind)?.label ?? null;
  return kind ? `${kind.charAt(0).toUpperCase()}${kind.slice(1)} ${entity.name}` : entity.name;
}
