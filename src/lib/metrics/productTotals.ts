import { ARRIVED_FROM, eventKey, keepArrival, stepKey, stepsSent } from "@/lib/connect/arrivals";
import { RESERVED_EVENTS } from "@/lib/connect/protocol";
import { productNameOf } from "@/lib/connect/environments";
import { liveProductConnections } from "@/lib/insights/overview";
import { entitiesFor } from "@/lib/lifecycle/entities";
import { forTenant, getTenantById } from "@/lib/tenant";
import type { WhereClause } from "@/lib/tenant/repository";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandFigureKind, FigurePeriod } from "@/lib/types/brandFigure";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ConnectionDiagnostics, ProductEvent } from "@/lib/types/productEvent";
import type { ProductUser } from "@/lib/types/productUser";
import { measureReader, readMeasure, type MeasureReader } from "./measureReader";
import type { MeasureKey } from "./measures";

/**
 * Totals of what a connected product sent YouGrow, for figures a brand may publish (Your figures,
 * BRAND_FIGURES_ENABLED). Server only; every read goes through forTenant, so it reads the brand's
 * own regional database.
 *
 * - The floor lives here, so no caller can skip it: every total has at least FIGURE_FLOOR different
 *   people behind it, and no count in it is under FIGURE_FLOOR. Two accounts with one email address
 *   are one person. A share has that many on each side, those who did it and those who didn't, since
 *   its two counts give the rest away, and so do two figures of the same people: who is signed up
 *   and who is active, who did it and how often. Under it the answer is a gap with why, never a
 *   number to publish. What a total gives away beside one the brand has already said is beside.ts's.
 * - Totals only. No answer holds a name, an email or a user id.
 * - Months are whole calendar months in UTC, offered LATE_DAYS after they end, with what arrives up
 *   to SETTLE_DAYS after. An event or step with nothing from before the period, or nothing since, is
 *   not counted: it may have started or stopped arriving part way through, and the total would be
 *   too low. Only people who count can show it, never staff trying it out, and one that only
 *   arrived after the month shows nothing: it has to have happened after it. A stop of the brand
 *   leaves a gap no event shows, since what its app sent meanwhile was refused: with one in the
 *   period, or as its last events were still to arrive, there is no figure. UTC because nothing
 *   says where a business is: a product's own time zone setting is for its emails, and starts as one
 *   for everybody. countedLine says UTC.
 * - who and often read every one of the month's events (kept 90 days), by when each happened. Past
 *   EVENT_ROWS there is no figure: a sample can't tell a busy month from an old batch sent late.
 * - first_week comes from the product's users: those who signed up in the 2 newest whole months in
 *   which everyone has had their 7 days, and when each first did the thing. It is given only when
 *   YouGrow heard of those sign ups as they happened, and of somebody before those months: a product
 *   connected later sends the people who came back, and a share of those says nothing about everyone.
 *   A step or event the product began to send later is the same: whoever did it and never came back
 *   would count as someone who didn't, so it must have reached YouGrow from ARRIVED_FROM people before
 *   the months began. Each product keeps the day each one had (connect/arrivals.ts). For one that sent
 *   it before that was kept, the day is found from when records that hold it were last written and
 *   from what the product sent, while it is held. Accounts deleted since are missing too, so
 *   past LATE_SHARE of them there is no share either. Their records go 30 days after they do, so each
 *   product keeps how many of a month's accounts are gone (connect/erase.ts).
 * - Someone the product marks as excluded (staff, test accounts, invited teammates) is in none of
 *   the three, nor is another account of theirs that is read with it. signed_up and active are the
 *   counts decks read (measureReader.ts), so an article and a deck never disagree, and they count
 *   staff too: countedLine says so.
 */

/** The fewest different people, and the smallest count, a figure may have. */
export const FIGURE_FLOOR = 10;

export const TOTAL_LIMITS = {
  /** The most events of one name read for a month: those that arrived in it and in the days after. */
  EVENT_ROWS: 15_000,
  EVENT_PAGE: 1000,
  /** The most product users read for a first week. */
  USERS: 10_000,
  /** Of the people last seen before the months, how many are read for what was arriving by then. */
  EARLIER: 500,
  /** Of what the product sent and is still held, how many rows are read, the earliest first, for since when an event or its steps have been arriving. */
  SENT: 500,
  USER_PAGE: 1000,
  /** Days after a month ends before it is offered. */
  LATE_DAYS: 2,
  /** Days after a month ends in which what happened in it may still arrive and be counted. */
  SETTLE_DAYS: 14,
  FIRST_DAYS: 7,
  COHORT_MONTHS: 2,
  /** Past this share of a cohort's sign ups heard of late, with no date or deleted since, the cohort isn't whole. */
  LATE_SHARE: 0.1,
  /** The people looked up in one read, the most ids Firestore takes. */
  IDS: 30,
  /** Reads again for people seen while everyone was being read, before it gives up. */
  CATCH_UPS: 5,
  /** Reads of IDS events for one by someone who counts, in each stretch before or after a month. */
  LOOKS: 5,
  /** How many days before a month each look for one begins, before it starts from the first ever: a launch's tests aren't all it sees. */
  BEFORE_DAYS: [7, 31],
  /** The events offered, most frequent first, beside any with an approved figure. */
  EVENTS: 12,
} as const;

/** Which total: an event for who and often, an event or an onboarding step for first_week, neither for the rest. */
export interface TotalAsk {
  kind: BrandFigureKind;
  event: string | null;
  step: string | null;
}

/** Why there is no total. */
export type TotalGap =
  /** Under the floor; `seen` says how many there were. */
  | "too_few"
  /** Nothing of it from before the period, so the period may not be whole. */
  | "not_whole"
  /** Nothing of it since the period, so the period may not be whole. */
  | "stopped"
  /** The brand was stopped in the period or just after, so the period isn't whole. */
  | "brand_stopped"
  /** Too few people on the other side of it: who didn't, who isn't active, or who did it again. How many is never said. */
  | "few_left"
  /** A share that rounds to nothing. */
  | "under_1"
  /** YouGrow heard of nobody before the months began, so it can't tell who signed up before it did. */
  | "heard_since"
  /** Too many of the months' sign ups reached YouGrow long after they happened, with no date, or are deleted. */
  | "sign_ups_late"
  /** More events or people than are read. */
  | "too_many"
  /** The product sends no sign up date. */
  | "no_sign_up_date"
  /** The product sends no last active date. */
  | "no_activity_date"
  /** The Catalog doesn't name it, or it isn't something people did. */
  | "not_named"
  /** A sandbox, staging or revoked product. */
  | "not_live"
  /** A switch the count needs is off. */
  | "off"
  /** The read failed this time. */
  | "unreadable";

interface Named extends TotalAsk {
  /** The event's or step's name in the Catalog, or "" for the kinds with neither. */
  label: string;
  /** The Catalog's plural of what the event happens to, when that is what is counted. */
  thing: string | null;
  /** That thing's id in the Catalog, which stays when its plural is said another way. */
  thingKind: string | null;
  productName: string;
}

export interface ProductTotal extends Named {
  ok: true;
  value: number;
  unit: "count" | "percent";
  part: number | null;
  base: number | null;
  people: number;
  clockDays: number | null;
  period: FigurePeriod;
}

/** What a gap's count is of. */
export type SeenOf = "events" | "people" | "sign_ups";

export interface NoTotal extends Named {
  ok: false;
  gap: TotalGap;
  /** too_few only: how many there were, and of what. */
  seen: number | null;
  seenOf: SeenOf | null;
  period: FigurePeriod | null;
}

export type TotalAnswer = ProductTotal | NoTotal;

export interface TotalDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const startOf = (day: string) => `${day}T00:00:00.000Z`;
const endOf = (day: string) => `${day}T23:59:59.999Z`;
/** Before this a date a product sent is a mistake, such as an empty one read as 1970. */
const FIRST_REAL_DATE = Date.UTC(2000, 0, 1);

/** The newest `months` whole calendar months (UTC) that ended at least `wait` days ago. */
export function wholeMonths(now: Date, months: number, wait: number): FigurePeriod {
  const d = new Date(now.getTime() - wait * DAY_MS);
  const [y, m] = [d.getUTCFullYear(), d.getUTCMonth()];
  return { from: isoDay(Date.UTC(y, m - months, 1)), to: isoDay(Date.UTC(y, m, 1) - DAY_MS) };
}

/** Events that say a state changed, not something a person did. Finishing getting started is one they did. */
const STATE_EVENTS: ReadonlySet<string> = new Set(Object.values(RESERVED_EVENTS).filter((e) => e !== RESERVED_EVENTS.onboardingCompleted));

type Product = Pick<ProductConnection, "id" | "name" | "kind" | "status" | "environment" | "catalog">;

/** The Catalog's events people did that have arrived, most frequent first. */
export function countableEvents(product: Pick<Product, "catalog">, observed: Record<string, { count: number }>): string[] {
  return (product.catalog?.events ?? [])
    .filter((e) => !STATE_EVENTS.has(e.name) && (observed[e.name]?.count ?? 0) > 0)
    .sort((a, b) => observed[b.name]!.count - observed[a.name]!.count || a.name.localeCompare(b.name))
    .map((e) => e.name);
}

/** What the month's events of one name came to. */
interface EventMonth {
  period: FigurePeriod;
  gap?: { gap: TotalGap; seen: number | null; seenOf: SeenOf | null };
  times: number;
  people: number;
  /** Different entities, when every event names one. */
  things: number | null;
}

/** What the cohort's users came to, per event and step. */
interface FirstWeeks {
  period: FigurePeriod;
  gap?: TotalGap;
  signedUp: Set<string>;
  /** By eventKey and stepKey: who did it in time, when each person's record that says so was last written, and the last time anyone read did it. */
  did: Map<string, { part: Set<string>; sent: Map<string, number>; latest: number }>;
  /** Since when each has been arriving, as kept beside the product. */
  arrivals: NonNullable<ConnectionDiagnostics["arrivals"]>;
}

/** Who an account is: two accounts with one email address are one person. */
const personOf = (u: Pick<ProductUser, "id" | "emailNormalized">): string => u.emailNormalized || u.id;

interface Someone {
  person: string;
  /** The product leaves this account out. */
  excluded: boolean;
}

/** Somebody who sent something, and when it had reached YouGrow. */
interface Sent {
  person: string;
  at: number;
}

type UserField = "status" | "excluded" | "emailNormalized" | "signedUpAt" | "createdAt" | "updatedAt" | "milestones" | "steps" | "lastSeenAt" | "entities";
type Dated = Record<string, { doneAt?: string }> | undefined;

export interface ProductTotals {
  /** One total. Never throws: a failed read is the gap "unreadable". */
  read(ask: TotalAsk): Promise<TotalAnswer>;
}

/** One product's totals as of one moment. Each read behind them is made once, whatever is asked. */
export function productTotals(ctx: TenantContext, product: Product, deps: TotalDeps = {}): ProductTotals {
  const now = deps.now?.() ?? new Date();
  const repo = forTenant(ctx, deps.db);
  const live = liveProductConnections([product]).length === 1;
  const productName = productNameOf(product).slice(0, 120);
  const catalog = product.catalog;
  const eventOf = (name: string | null) => (name && !STATE_EVENTS.has(name) ? catalog?.events.find((e) => e.name === name) : undefined);
  const stepOf = (id: string | null) => (id ? catalog?.onboardingSteps.find((s) => s.id === id) : undefined);

  const months = new Map<string, Promise<EventMonth>>();
  /** Account to the read that says who each of its accounts is. */
  const known = new Map<string, Promise<Map<string, Someone>>>();
  let brand: ReturnType<typeof getTenantById> | null = null;
  let weeks: Promise<FirstWeeks> | null = null;
  let steps: Promise<ReadonlyMap<string, Sent[]>> | null = null;
  let measures: MeasureReader | null = null;

  /** A date the product sent, or NaN for one that can't be right. */
  const dateOf = (sent: string | null | undefined): number => {
    const at = Date.parse(sent ?? "");
    return at >= FIRST_REAL_DATE && at <= now.getTime() ? at : NaN;
  };

  /** Whether the brand was stopped in this period, or in as many days after it as what happened in it takes to arrive. */
  async function hadAStop(period: FigurePeriod, days: number): Promise<boolean> {
    const { stops = [] } = (await (brand ??= getTenantById(ctx.tenantId, deps.db))) ?? {};
    return stops.some((s) => s.from <= new Date(Date.parse(endOf(period.to)) + days * DAY_MS).toISOString() && s.to >= startOf(period.from));
  }

  async function readMonth(event: string): Promise<EventMonth> {
    const period = wholeMonths(now, 1, TOTAL_LIMITS.LATE_DAYS);
    const none = (gap: TotalGap, seen: number | null = null): EventMonth => ({ period, gap: { gap, seen, seenOf: seen === null ? null : "events" }, times: 0, people: 0, things: null });
    if (await hadAStop(period, TOTAL_LIMITS.LATE_DAYS)) return none("brand_stopped");
    const from = startOf(period.from);
    const to = endOf(period.to);
    const settled = endOf(isoDay(Date.parse(startOf(period.to)) + TOTAL_LIMITS.SETTLE_DAYS * DAY_MS));
    const ofEvent: WhereClause[] = [["connectionId", "==", product.id], ["event", "==", event]];
    const arrived: WhereClause[] = [...ofEvent, ["receivedAt", ">=", from], ["receivedAt", "<=", settled]];
    const n = await repo.productEvents.count(arrived);
    if (n > TOTAL_LIMITS.EVENT_ROWS) return none("too_many");
    const [first, last] = [Date.parse(from), Date.parse(to)];
    const rows = n ? await allEvents(arrived) : [];
    const inMonth = rows.filter((r) => {
      const at = Date.parse(r.timestamp);
      return at >= first && at <= last;
    });
    // Fewer than the floor can't have the floor's people behind them: nobody is looked up.
    if (inMonth.length < FIGURE_FLOOR) return none("too_few", inMonth.length);
    const before = (at: number) => at < first;
    const after = (at: number) => at > last && at <= now.getTime();
    const seenBefore = async () => {
      for (const days of TOTAL_LIMITS.BEFORE_DAYS) {
        if (await bySomeone([...ofEvent, ["receivedAt", ">=", new Date(first - days * DAY_MS).toISOString()], ["receivedAt", "<", from]], before)) return true;
      }
      return bySomeone([...ofEvent, ["receivedAt", "<", from]], before);
    };
    const [earlier, since] = await Promise.all([
      seenBefore(),
      // Most of what shows it still happens was read with the month, however the product batches what it sends.
      someoneCounts(rows.filter((r) => after(Date.parse(r.timestamp))).map((r) => r.productUserId)).then((found) => found || bySomeone([...ofEvent, ["receivedAt", ">", settled]], after)),
    ]);
    if (!earlier) return none("not_whole");
    if (!since) return none("stopped");
    const who = await peopleOf(inMonth.map((r) => r.productUserId));
    const staff = new Set([...who.values()].filter((w) => w.excluded).map((w) => w.person));
    const mine = inMonth.filter((r) => !staff.has(who.get(r.productUserId)!.person));
    return {
      period,
      times: mine.length,
      people: new Set(mine.map((r) => who.get(r.productUserId)!.person)).size,
      things: mine.length > 0 && mine.every((r) => !!r.entityId) ? new Set(mine.map((r) => r.entityId)).size : null,
    };
  }

  /** Whether any of these accounts is someone who isn't excluded. It stops at the first. */
  async function someoneCounts(accounts: readonly string[]): Promise<boolean> {
    const ids = [...new Set(accounts)];
    for (let i = 0; i < ids.length; i += TOTAL_LIMITS.IDS) {
      if ([...(await peopleOf(ids.slice(i, i + TOTAL_LIMITS.IDS))).values()].some((who) => !who.excluded)) return true;
    }
    return false;
  }

  /** Who sent an event and when it reached YouGrow, the earliest still held first. Events are held for 90 days. */
  async function sendersOf(event: string): Promise<Sent[]> {
    const rows: Array<Pick<ProductEvent, "id" | "productUserId" | "receivedAt">> = await repo.productEvents.findFields(["productUserId", "receivedAt"], {
      where: [["connectionId", "==", product.id], ["event", "==", event]],
      orderBy: [["receivedAt", "asc"], ["__name__", "asc"]],
      limit: TOTAL_LIMITS.SENT,
    });
    const who = await peopleOf(rows.map((r) => r.productUserId));
    return rows.map((r) => ({ ...who.get(r.productUserId)!, at: Date.parse(r.receivedAt) })).filter((r) => !r.excluded);
  }

  /** The same for each step, in what the product sent about people. One at a clinic or a workspace counts for whoever owns it. */
  async function stepSenders(): Promise<ReadonlyMap<string, Sent[]>> {
    const rows: Array<Pick<ProductEvent, "id" | "productUserId" | "payload" | "receivedAt">> = await repo.productEvents.findFields(["productUserId", "payload", "receivedAt"], {
      // A write about a person names no event.
      where: [["connectionId", "==", product.id], ["event", "==", null]],
      orderBy: [["receivedAt", "asc"], ["__name__", "asc"]],
      limit: TOTAL_LIMITS.SENT,
    });
    const sent = rows.flatMap((r) => (r.productUserId ? stepsSent(r.payload).map((s) => ({ ...s, by: r.productUserId, at: Date.parse(r.receivedAt) })) : []));
    // A write needn't say again whose clinic it is: their record does.
    const at = [...new Set(sent.filter((s) => s.entityId).map((s) => s.by))];
    const some = Array.from({ length: Math.ceil(at.length / TOTAL_LIMITS.IDS) }, (_, i) => at.slice(i * TOTAL_LIMITS.IDS, (i + 1) * TOTAL_LIMITS.IDS));
    const [who, held] = await Promise.all([
      peopleOf(sent.map((s) => s.by)),
      Promise.all(some.map((ids) => repo.productUsers.findFields(["entities"], { where: [["__name__", "in", ids]] }))),
    ]);
    const own = new Map(held.flat().map((u) => [u.id, new Set(entitiesFor(u, { kind: null, includeJoined: false }).map((x) => x.id))]));
    const out = new Map<string, Sent[]>();
    for (const s of sent) {
      const { person, excluded } = who.get(s.by)!;
      if (!excluded && (!s.entityId || own.get(s.by)?.has(s.entityId))) out.set(s.step, [...(out.get(s.step) ?? []), { person, at: s.at }]);
    }
    return out;
  }

  /**
   * Whether a step or an event was arriving before the cohort's months: by the day kept for it, or by
   * the day ARRIVED_FROM people are known to have sent it, from what is held. That goes in time, so
   * the day it says is kept.
   */
  async function arrivedBefore(w: FirstWeeks, ask: { step: string } | { event: string }): Promise<boolean> {
    const key = "step" in ask ? stepKey(ask.step) : eventKey(ask.event);
    const day = w.arrivals[key]?.day;
    if (day && day < w.period.from) return true;
    const by = new Map(w.did.get(key)?.sent);
    const sent = "step" in ask ? ((await (steps ??= stepSenders())).get(ask.step) ?? []) : await sendersOf(ask.event);
    for (const { person, at } of sent) by.set(person, Math.min(at, by.get(person) ?? Infinity));
    const last = [...by.values()].sort((a, b) => a - b)[ARRIVED_FROM - 1];
    if (last === undefined) return false;
    const found = isoDay(last);
    if (!day || found < day) await keepArrival(ctx, product.id, key, found, { db: deps.db, now: now.toISOString() });
    return found < w.period.from;
  }

  /** Whether one of these events happened then and is by someone who isn't excluded, the first to arrive first. */
  async function bySomeone(where: WhereClause[], then: (at: number) => boolean): Promise<boolean> {
    let after: [string, string] | null = null;
    for (let look = 0; look < TOTAL_LIMITS.LOOKS; look++) {
      const page: Array<Pick<ProductEvent, "id" | "productUserId" | "timestamp" | "receivedAt">> = await repo.productEvents.findFields(["productUserId", "timestamp", "receivedAt"], {
        where,
        orderBy: [["receivedAt", "asc"], ["__name__", "asc"]],
        ...(after ? { startAfter: after } : {}),
        limit: TOTAL_LIMITS.IDS,
      });
      if (await someoneCounts(page.filter((r) => then(Date.parse(r.timestamp))).map((r) => r.productUserId))) return true;
      if (page.length < TOTAL_LIMITS.IDS) return false;
      const end = page[page.length - 1]!;
      after = [end.receivedAt, end.id];
    }
    return false;
  }

  /** Every event these match, page by page. */
  async function allEvents(where: WhereClause[]) {
    const rows: Array<Pick<ProductEvent, "id" | "productUserId" | "entityId" | "timestamp">> = [];
    let after: [string, string] | null = null;
    for (;;) {
      const page: Array<Pick<ProductEvent, "id" | "productUserId" | "entityId" | "timestamp" | "receivedAt">> = await repo.productEvents.findFields(["productUserId", "entityId", "timestamp", "receivedAt"], {
        where,
        orderBy: [["receivedAt", "asc"], ["__name__", "asc"]],
        ...(after ? { startAfter: after } : {}),
        limit: TOTAL_LIMITS.EVENT_PAGE,
      });
      rows.push(...page);
      if (page.length < TOTAL_LIMITS.EVENT_PAGE) return rows;
      const end = page[page.length - 1]!;
      after = [end.receivedAt, end.id];
    }
  }

  /** Who each of these accounts is. Each is looked up once, whatever is asked. */
  async function peopleOf(accounts: readonly string[]): Promise<Map<string, Someone>> {
    const ids = [...new Set(accounts)];
    const ask = ids.filter((id) => !known.has(id));
    for (let i = 0; i < ask.length; i += TOTAL_LIMITS.IDS) {
      const some = ask.slice(i, i + TOTAL_LIMITS.IDS);
      const found = repo.productUsers
        .findFields(["excluded", "emailNormalized"], { where: [["__name__", "in", some]] })
        .then((rows) => new Map(rows.map((u) => [u.id, { person: personOf(u), excluded: Boolean(u.excluded) }])));
      for (const id of some) known.set(id, found);
    }
    // All at once, so a read that fails is always waited for.
    const found = await Promise.all(ids.map((id) => known.get(id)!));
    return new Map(ids.map((id, i) => [id, found[i]!.get(id) ?? { person: id, excluded: false }]));
  }

  async function readFirstWeeks(): Promise<FirstWeeks> {
    const period = wholeMonths(now, TOTAL_LIMITS.COHORT_MONTHS, TOTAL_LIMITS.FIRST_DAYS + TOTAL_LIMITS.LATE_DAYS);
    const out: FirstWeeks = { period, signedUp: new Set(), did: new Map(), arrivals: {} };
    if (await hadAStop(period, TOTAL_LIMITS.FIRST_DAYS + TOTAL_LIMITS.LATE_DAYS)) return { ...out, gap: "brand_stopped" };
    const from = startOf(period.from);
    const [first, last] = [Date.parse(from), Date.parse(endOf(period.to))];
    const events = (catalog?.events ?? []).map((e) => e.name).filter((e) => !STATE_EVENTS.has(e));
    const steps = catalog?.onboardingSteps ?? [];
    const fields: UserField[] = ["status", "excluded", "emailNormalized", "signedUpAt", "createdAt", "updatedAt", "milestones", "steps", "lastSeenAt", ...(steps.some((s) => s.kind) ? (["entities"] as const) : [])];
    let dated = false;
    /** Somebody who counts was heard of before these months, so it was listening when they began. */
    let listening = false;
    /** The accounts that signed up in these months. */
    let accounts = 0;
    /** Of them, the ones YouGrow heard of long after. */
    let late = 0;
    /** Accounts first heard of in these months with no sign up date. */
    let undated = 0;
    /** Accounts first heard of in these months and deleted since, as far as their records are still there. */
    let deleted = 0;
    const staff = new Set<string>();
    const count = (u: Pick<ProductUser, UserField | "id">) => {
      const heard = Date.parse(u.createdAt);
      const lastHeard = Date.parse(u.updatedAt);
      const heardThen = heard >= first && heard <= last;
      if (u.status === "deleted") {
        if (heardThen) deleted += 1;
        return;
      }
      if (u.excluded) return void staff.add(personOf(u));
      if (heard < first) listening = true;
      const signedUp = dateOf(u.signedUpAt ?? u.milestones?.[RESERVED_EVENTS.signedUp]?.firstAt);
      if (Number.isFinite(signedUp)) dated = true;
      else if (heardThen) undated += 1;
      const inCohort = signedUp >= first && signedUp <= last;
      if (inCohort) {
        accounts += 1;
        out.signedUp.add(personOf(u));
        if (heard > signedUp + TOTAL_LIMITS.LATE_DAYS * DAY_MS) late += 1;
      }
      const note = (key: string, times: readonly number[]) => {
        // A day's grace before, for a sign up sent as a date with no time. Earlier than that, it was done before they joined.
        const real = times.filter((at) => Number.isFinite(at) && !(at < signedUp - DAY_MS));
        const d = out.did.get(key) ?? { part: new Set<string>(), sent: new Map<string, number>(), latest: -Infinity };
        d.latest = Math.max(d.latest, ...real);
        // Their record holds it and was last written then, so it had arrived. The time it was done says less: a product takes that from its own database.
        if (real.length) d.sent.set(personOf(u), Math.min(lastHeard, d.sent.get(personOf(u)) ?? Infinity));
        // The first time they did it at all, so what they did before they joined isn't done again after.
        const at = Math.min(...times.filter(Number.isFinite));
        if (inCohort && at >= signedUp - DAY_MS && at <= signedUp + TOTAL_LIMITS.FIRST_DAYS * DAY_MS) d.part.add(personOf(u));
        out.did.set(key, d);
      };
      for (const e of events) note(eventKey(e), [dateOf(u.milestones?.[e]?.firstAt), dateOf(u.milestones?.[e]?.lastAt)]);
      for (const s of steps) {
        // A step done per clinic or workspace: the first of their own to have it done, never one they were invited to.
        const own = entitiesFor(u, { kind: s.kind ?? null, includeJoined: false }).map((x) => x.entity.steps as Dated);
        note(stepKey(s.id), [u.steps as Dated, ...own].map((m) => dateOf(m?.[s.id]?.doneAt)));
      }
    };
    // Someone who signed up in the cohort was seen in it or since. Newest first, so anyone the product
    // writes during the read moves ahead of it: they are read again from where it began, until nobody is new.
    // A product can send a date ahead of now, which would skip everyone behind it: only one that has passed is a place to begin.
    const read = new Set<string>();
    const asOf = now.toISOString();
    let since = from;
    for (let again = 0; ; again++) {
      if (again > TOTAL_LIMITS.CATCH_UPS) throw new Error("people kept changing while they were read");
      const had = read.size;
      let newest: string | null = null;
      let after: [string, string] | null = null;
      for (;;) {
        const page: Array<Pick<ProductUser, UserField | "id">> = await repo.productUsers.findFields(fields, {
          where: [["connectionId", "==", product.id], ["lastSeenAt", ">=", since]],
          orderBy: [["lastSeenAt", "desc"], ["__name__", "desc"]],
          ...(after ? { startAfter: after } : {}),
          limit: TOTAL_LIMITS.USER_PAGE,
        });
        newest ??= page.find((u) => u.lastSeenAt <= asOf)?.lastSeenAt ?? null;
        for (const u of page) {
          if (read.has(u.id)) continue;
          read.add(u.id);
          count(u);
        }
        if (read.size > TOTAL_LIMITS.USERS) return { ...out, gap: "too_many" };
        if (page.length < TOTAL_LIMITS.USER_PAGE) break;
        const end = page[page.length - 1]!;
        after = [end.lastSeenAt, end.id];
      }
      if (read.size === had || !newest) break;
      since = newest;
    }
    // Customers who come once are last seen before these months: they too show somebody was heard of by then, and what was arriving.
    const earlier: Array<Pick<ProductUser, UserField | "id">> = await repo.productUsers.findFields(fields, {
      where: [["connectionId", "==", product.id], ["lastSeenAt", "<", from]],
      orderBy: [["lastSeenAt", "desc"], ["__name__", "desc"]],
      limit: TOTAL_LIMITS.EARLIER,
    });
    for (const u of earlier) if (!read.has(u.id)) count(u);
    if (!dated) return { ...out, gap: "no_sign_up_date" };
    if (!listening) return { ...out, gap: "heard_since" };
    for (const who of [out.signedUp, ...[...out.did.values()].flatMap((d) => [d.part, d.sent])]) for (const person of staff) who.delete(person);
    // Their records go in time, so how many of these months' accounts are gone is kept beside the product.
    const { deletedByMonth: gone = {}, arrivals = {} } = (await repo.connectionDiagnostics.getById(product.id)) ?? {};
    out.arrivals = arrivals;
    const kept = Object.entries(gone).reduce((n, [month, count]) => (month >= period.from.slice(0, 7) && month <= period.to.slice(0, 7) ? n + count : n), 0);
    const unknown = undated + Math.max(deleted, kept);
    return late + unknown > (accounts + unknown) * TOTAL_LIMITS.LATE_SHARE ? { ...out, gap: "sign_ups_late" } : out;
  }

  async function answer(ask: TotalAsk): Promise<TotalAnswer> {
    const event = eventOf(ask.event);
    const step = stepOf(ask.step);
    const named: Named = { kind: ask.kind, event: ask.event, step: ask.step, label: step?.label ?? (event ? event.label || event.name : ""), thing: null, thingKind: null, productName };
    const none = (gap: TotalGap, seen: number | null = null, period: FigurePeriod | null = null, seenOf: SeenOf | null = seen === null ? null : "people"): NoTotal => ({ ok: false, ...named, gap, seen, seenOf, period });
    if (!live) return none("not_live");

    if (ask.kind === "signed_up" || ask.kind === "active") {
      if (ask.event || ask.step) return none("not_named");
      const reader = (measures ??= measureReader(ctx, { db: deps.db, now: () => now }));
      const measure = (key: MeasureKey) => readMeasure(reader, { key, productId: product.id });
      const v = await measure(ask.kind === "active" ? "activeProductUsers" : "productUsers");
      const day = isoDay(now.getTime());
      const period = { from: day, to: day };
      if (v.value === null) {
        if (v.why === "nothing") return none("too_few", 0, period);
        return none(v.why === "off" || v.why === "no_activity_date" ? v.why : "unreadable", null, period);
      }
      // Whoever was active while the brand was stopped looks quiet until the app sends them again, so the count could be too low.
      if (ask.kind === "active" && (await hadAStop({ from: isoDay(now.getTime() - (v.clockDays ?? 0) * DAY_MS), to: day }, 0))) return none("brand_stopped", null, period);
      if (v.value < FIGURE_FLOOR) return none("too_few", v.value, period);
      if (ask.kind === "active") {
        const everyone = await measure("productUsers");
        if (everyone.value === null) return none("unreadable", null, period);
        if (everyone.value - v.value < FIGURE_FLOOR) return none("few_left", null, period);
      }
      return { ok: true, ...named, value: v.value, unit: "count", part: null, base: null, people: v.value, clockDays: v.clockDays ?? null, period };
    }

    if (ask.kind === "first_week") {
      // One or the other: an event done, or a step finished.
      if (!!event === !!step || (ask.event && !event) || (ask.step && !step)) return none("not_named");
      const w = await (weeks ??= readFirstWeeks());
      if (w.gap && w.gap !== "sign_ups_late") return none(w.gap, null, w.period);
      const base = w.signedUp.size;
      if (base < FIGURE_FLOOR) return none("too_few", base, w.period, "sign_ups");
      if (w.gap) return none(w.gap, null, w.period);
      const did = w.did.get(step ? stepKey(step.id) : eventKey(event!.name));
      const part = did?.part.size ?? 0;
      if (part < FIGURE_FLOOR) return none("too_few", part, w.period);
      if (!(await arrivedBefore(w, step ? { step: step.id } : { event: event!.name }))) return none("not_whole", null, w.period);
      if (did!.latest <= Date.parse(endOf(w.period.to))) return none("stopped", null, w.period);
      if (base - part < FIGURE_FLOOR) return none("few_left", null, w.period);
      const percent = Math.round((part / base) * 100);
      if (percent < 1) return none("under_1", null, w.period);
      // 2,990 of 3,000 is not everyone.
      return { ok: true, ...named, value: Math.min(99, percent), unit: "percent", part, base, people: part, clockDays: null, period: w.period };
    }

    if (!event || ask.step) return none("not_named");
    let month = months.get(event.name);
    if (!month) months.set(event.name, (month = readMonth(event.name)));
    const m = await month;
    const kind = event.kind ? catalog?.entityKinds.find((k) => k.kind === event.kind) : undefined;
    // A chain of 3 gyms says how many people booked, not how many gyms.
    const things = kind && (m.things ?? 0) >= FIGURE_FLOOR ? m.things : null;
    const thing = ask.kind === "who" && things !== null ? kind!.plural : null;
    if (m.gap) return none(m.gap.gap, m.gap.seen, m.period, m.gap.seenOf);
    if (m.people < FIGURE_FLOOR) return none("too_few", m.people, m.period);
    if (ask.kind === "often") {
      // Beside how many people or clinics did it, this says how many times it was done again. None at all says nothing of anyone.
      if ([m.people, things ?? m.people].some((n) => m.times > n && m.times - n < FIGURE_FLOOR)) return none("few_left", null, m.period);
      return { ok: true, ...named, value: m.times, unit: "count", part: null, base: null, people: m.people, clockDays: null, period: m.period };
    }
    const value = thing ? things! : m.people;
    return { ok: true, ...named, thing, thingKind: thing ? kind!.kind : null, value, unit: "count", part: null, base: null, people: m.people, clockDays: null, period: m.period };
  }

  return {
    async read(ask) {
      try {
        return await answer(ask);
      } catch {
        // A failed read is said as one, never as nothing there. The next reader tries again.
        const label = stepOf(ask.step)?.label ?? eventOf(ask.event)?.label ?? "";
        return { ok: false, kind: ask.kind, event: ask.event, step: ask.step, label: label || (ask.event ?? ""), thing: null, thingKind: null, productName, gap: "unreadable", seen: null, seenOf: null, period: null };
      }
    },
  };
}
