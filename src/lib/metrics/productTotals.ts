import { RESERVED_EVENTS } from "@/lib/connect/protocol";
import { productNameOf } from "@/lib/connect/environments";
import { liveProductConnections } from "@/lib/insights/overview";
import { entitiesFor } from "@/lib/lifecycle/entities";
import { forTenant } from "@/lib/tenant";
import type { WhereClause } from "@/lib/tenant/repository";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandFigureKind, FigurePeriod } from "@/lib/types/brandFigure";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ProductEvent } from "@/lib/types/productEvent";
import type { ProductUser } from "@/lib/types/productUser";
import { measureReader, readMeasure, type MeasureReader } from "./measureReader";
import type { MeasureKey } from "./measures";

/**
 * Totals of what a connected product sent YouGrow, for figures a brand may publish (Your figures,
 * BRAND_FIGURES_ENABLED). Server only; every read goes through forTenant, so it reads the brand's
 * own regional database.
 *
 * - The floor lives here, so no caller can skip it: every total has at least FIGURE_FLOOR different
 *   people behind it, and no count in it is under FIGURE_FLOOR. A share has that many on each side,
 *   those who did it and those who didn't, since its two counts give the rest away. Under it the
 *   answer is a gap with why, never a number to publish.
 * - Totals only. No answer holds a name, an email or a user id.
 * - Months are whole calendar months in UTC, read once the month is over and its last events have
 *   had LATE_DAYS to arrive. An event or step nothing shows from before the period began is not
 *   counted: it may have started arriving part way through, and the total would be too low.
 * - who and often read every one of the month's events (kept 90 days), by when each happened. Past
 *   EVENT_ROWS there is no figure: a sample can't tell a busy month from an old batch sent late.
 * - first_week comes from the product's users: those who signed up in the 2 newest whole months in
 *   which everyone has had their 7 days, and when each first did the thing. It is given only when
 *   YouGrow heard of those sign ups as they happened: a product connected later sends the people
 *   who came back, and a share of those says nothing about everyone.
 * - Someone the product marks as excluded (staff, test accounts, invited teammates) is in none of
 *   the three. signed_up and active are the counts decks read (measureReader.ts), so an article and
 *   a deck never disagree, and they leave nobody out: countedLine says so.
 */

/** The fewest different people, and the smallest count, a figure may have. */
export const FIGURE_FLOOR = 10;

export const TOTAL_LIMITS = {
  /** The most events of one name that are counted for a month. */
  EVENT_ROWS: 10_000,
  EVENT_PAGE: 1000,
  /** The most product users read for a first week. */
  USERS: 10_000,
  USER_PAGE: 1000,
  /** Days an event may arrive after it happened and still count in its month. */
  LATE_DAYS: 2,
  FIRST_DAYS: 7,
  COHORT_MONTHS: 2,
  /** Past this share of a cohort's sign ups heard of late, or with no date, the cohort isn't whole. */
  LATE_SHARE: 0.1,
  /** The people looked up in one read, the most ids Firestore takes. */
  IDS: 30,
  /** Reads again for people seen while everyone was being read, before it gives up. */
  CATCH_UPS: 5,
  /** The events offered, most frequent first. */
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
  /** Too few people outside a share; `seen` says how many. */
  | "few_left"
  /** A share that rounds to nothing. */
  | "under_1"
  /** Too many of the months' sign ups reached YouGrow long after they happened, or with no date. */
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
export type SeenOf = "events" | "people" | "things" | "sign_ups";

export interface NoTotal extends Named {
  ok: false;
  gap: TotalGap;
  /** too_few and few_left: how many there were, and for too_few of what. */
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

/** The newest `months` whole calendar months (UTC) that ended at least `wait` days ago. */
export function wholeMonths(now: Date, months: number, wait: number): FigurePeriod {
  const d = new Date(now.getTime() - wait * DAY_MS);
  const [y, m] = [d.getUTCFullYear(), d.getUTCMonth()];
  return { from: isoDay(Date.UTC(y, m - months, 1)), to: isoDay(Date.UTC(y, m, 1) - DAY_MS) };
}

/** Events that say a state changed, not something a person did. Finishing getting started is one they did. */
const STATE_EVENTS: ReadonlySet<string> = new Set(Object.values(RESERVED_EVENTS).filter((e) => e !== RESERVED_EVENTS.onboardingCompleted));

type Product = Pick<ProductConnection, "id" | "name" | "kind" | "status" | "environment" | "catalog">;

/** The Catalog's events people did, most frequent first by what has arrived, at most EVENTS. */
export function countableEvents(product: Pick<Product, "catalog">, observed: Record<string, { count: number }>): string[] {
  return (product.catalog?.events ?? [])
    .filter((e) => !STATE_EVENTS.has(e.name) && (observed[e.name]?.count ?? 0) > 0)
    .sort((a, b) => observed[b.name]!.count - observed[a.name]!.count || a.name.localeCompare(b.name))
    .slice(0, TOTAL_LIMITS.EVENTS)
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
  signedUp: number;
  /** By `e:<event>` and `s:<step>`: how many did it in time, and the first time anyone read did it. */
  did: Map<string, { part: number; earliest: number }>;
}

type UserField = "status" | "excluded" | "signedUpAt" | "createdAt" | "milestones" | "steps" | "lastSeenAt" | "entities";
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
  /** Person to the read that says whether they are excluded. */
  const marked = new Map<string, Promise<Set<string>>>();
  let weeks: Promise<FirstWeeks> | null = null;
  let measures: MeasureReader | null = null;

  async function readMonth(event: string): Promise<EventMonth> {
    const period = wholeMonths(now, 1, TOTAL_LIMITS.LATE_DAYS);
    const none = (gap: TotalGap, seen: number | null = null): EventMonth => ({ period, gap: { gap, seen, seenOf: seen === null ? null : "events" }, times: 0, people: 0, things: null });
    const from = startOf(period.from);
    const to = endOf(period.to);
    const settled = endOf(isoDay(Date.parse(startOf(period.to)) + TOTAL_LIMITS.LATE_DAYS * DAY_MS));
    const ofEvent: WhereClause[] = [["connectionId", "==", product.id], ["event", "==", event]];
    const arrived: WhereClause[] = [...ofEvent, ["receivedAt", ">=", from], ["receivedAt", "<=", settled]];
    // Fewer events than the floor can't have the floor's people behind them: no rows are read.
    const n = await repo.productEvents.count(arrived);
    if (n < FIGURE_FLOOR) return none("too_few", n);
    if (n > TOTAL_LIMITS.EVENT_ROWS) return none("too_many");
    const [earlier, rows] = await Promise.all([
      repo.productEvents.findFields(["receivedAt"], {
        where: [...ofEvent, ["receivedAt", "<", from]],
        orderBy: [["receivedAt", "asc"]],
        limit: 1,
      }),
      allEvents(arrived),
    ]);
    if (!earlier.length) return none("not_whole");
    const [first, last] = [Date.parse(from), Date.parse(to)];
    const inMonth = rows.filter((r) => {
      const at = Date.parse(r.timestamp);
      return at >= first && at <= last;
    });
    const out = await leftOut(new Set(inMonth.map((r) => r.productUserId)));
    const mine = inMonth.filter((r) => !out.has(r.productUserId));
    return {
      period,
      times: mine.length,
      people: new Set(mine.map((r) => r.productUserId)).size,
      things: mine.length > 0 && mine.every((r) => !!r.entityId) ? new Set(mine.map((r) => r.entityId)).size : null,
    };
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

  /** Of these people, the ones the product marks as excluded. Each is looked up once, whatever is asked. */
  async function leftOut(ids: ReadonlySet<string>): Promise<Set<string>> {
    const ask = [...ids].filter((id) => !marked.has(id));
    for (let i = 0; i < ask.length; i += TOTAL_LIMITS.IDS) {
      const some = ask.slice(i, i + TOTAL_LIMITS.IDS);
      const found = repo.productUsers.findFields(["excluded"], { where: [["__name__", "in", some]] }).then((rows) => new Set(rows.filter((u) => u.excluded).map((u) => u.id)));
      for (const id of some) marked.set(id, found);
    }
    const out = new Set<string>();
    for (const id of ids) if ((await marked.get(id)!).has(id)) out.add(id);
    return out;
  }

  async function readFirstWeeks(): Promise<FirstWeeks> {
    const period = wholeMonths(now, TOTAL_LIMITS.COHORT_MONTHS, TOTAL_LIMITS.FIRST_DAYS + TOTAL_LIMITS.LATE_DAYS);
    const out: FirstWeeks = { period, signedUp: 0, did: new Map() };
    const from = startOf(period.from);
    const [first, last] = [Date.parse(from), Date.parse(endOf(period.to))];
    const events = (catalog?.events ?? []).map((e) => e.name).filter((e) => !STATE_EVENTS.has(e));
    const steps = catalog?.onboardingSteps ?? [];
    const fields: UserField[] = ["status", "excluded", "signedUpAt", "createdAt", "milestones", "steps", "lastSeenAt", ...(steps.some((s) => s.kind) ? (["entities"] as const) : [])];
    let dated = false;
    /** Sign ups of these months YouGrow heard of long after, and people first heard of in them with no sign up date. */
    let late = 0;
    let undated = 0;
    const count = (u: Pick<ProductUser, UserField>) => {
      if (u.status === "deleted" || u.excluded) return;
      const signedUp = Date.parse(u.signedUpAt ?? u.milestones?.[RESERVED_EVENTS.signedUp]?.firstAt ?? "");
      const heard = Date.parse(u.createdAt);
      if (Number.isFinite(signedUp)) dated = true;
      else if (heard >= first && heard <= last) undated += 1;
      const inCohort = signedUp >= first && signedUp <= last;
      if (inCohort) out.signedUp += 1;
      if (inCohort && heard > signedUp + TOTAL_LIMITS.LATE_DAYS * DAY_MS) late += 1;
      const note = (key: string, at: number) => {
        if (!Number.isFinite(at)) return;
        const d = out.did.get(key) ?? { part: 0, earliest: Infinity };
        d.earliest = Math.min(d.earliest, at);
        // A day's grace before, for a sign up sent as a date with no time. Earlier than that, it was done before they joined.
        if (inCohort && at >= signedUp - DAY_MS && at <= signedUp + TOTAL_LIMITS.FIRST_DAYS * DAY_MS) d.part += 1;
        out.did.set(key, d);
      };
      for (const e of events) note(`e:${e}`, Date.parse(u.milestones?.[e]?.firstAt ?? ""));
      for (const s of steps) {
        // A step done per clinic or workspace: the first of their own to have it done, never one they were invited to.
        const own = entitiesFor(u, { kind: s.kind ?? null, includeJoined: false }).map((x) => x.entity.steps as Dated);
        const times = [u.steps as Dated, ...own].map((m) => Date.parse(m?.[s.id]?.doneAt ?? "")).filter(Number.isFinite);
        note(`s:${s.id}`, times.length ? Math.min(...times) : NaN);
      }
    };
    // Someone who signed up in the cohort was seen in it or since. Newest first, so anyone the product
    // writes during the read moves ahead of it: they are read again from where it began, until nobody is new.
    const read = new Set<string>();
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
        newest ??= page[0]?.lastSeenAt ?? null;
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
    if (!dated) return { ...out, gap: "no_sign_up_date" };
    return late + undated > (out.signedUp + undated) * TOTAL_LIMITS.LATE_SHARE ? { ...out, gap: "sign_ups_late" } : out;
  }

  async function answer(ask: TotalAsk): Promise<TotalAnswer> {
    const event = eventOf(ask.event);
    const step = stepOf(ask.step);
    const named: Named = { kind: ask.kind, event: ask.event, step: ask.step, label: step?.label ?? (event ? event.label || event.name : ""), thing: null, productName };
    const none = (gap: TotalGap, seen: number | null = null, period: FigurePeriod | null = null, seenOf: SeenOf | null = seen === null ? null : "people", thing: string | null = null): NoTotal => ({ ok: false, ...named, thing, gap, seen, seenOf, period });
    if (!live) return none("not_live");

    if (ask.kind === "signed_up" || ask.kind === "active") {
      if (ask.event || ask.step) return none("not_named");
      measures ??= measureReader(ctx, { db: deps.db, now: () => now });
      const key: MeasureKey = ask.kind === "active" ? "activeProductUsers" : "productUsers";
      const v = await readMeasure(measures, { key, productId: product.id });
      const day = isoDay(now.getTime());
      const period = { from: day, to: day };
      if (v.value === null) {
        if (v.why === "nothing") return none("too_few", 0, period);
        return none(v.why === "off" || v.why === "no_activity_date" ? v.why : "unreadable", null, period);
      }
      if (v.value < FIGURE_FLOOR) return none("too_few", v.value, period);
      return { ok: true, ...named, value: v.value, unit: "count", part: null, base: null, people: v.value, clockDays: v.clockDays ?? null, period };
    }

    if (ask.kind === "first_week") {
      // One or the other: an event done, or a step finished.
      if (!!event === !!step || (ask.event && !event) || (ask.step && !step)) return none("not_named");
      const w = await (weeks ??= readFirstWeeks());
      if (w.gap && w.gap !== "sign_ups_late") return none(w.gap, null, w.period);
      if (w.signedUp < FIGURE_FLOOR) return none("too_few", w.signedUp, w.period, "sign_ups");
      if (w.gap) return none(w.gap, null, w.period);
      const did = w.did.get(step ? `s:${step.id}` : `e:${event!.name}`);
      const part = did?.part ?? 0;
      if (part < FIGURE_FLOOR) return none("too_few", part, w.period);
      if (did!.earliest >= Date.parse(startOf(w.period.from))) return none("not_whole", null, w.period);
      if (w.signedUp - part < FIGURE_FLOOR) return none("few_left", w.signedUp - part, w.period);
      const percent = Math.round((part / w.signedUp) * 100);
      if (percent < 1) return none("under_1", null, w.period);
      // 2,990 of 3,000 is not everyone.
      return { ok: true, ...named, value: Math.min(99, percent), unit: "percent", part, base: w.signedUp, people: part, clockDays: null, period: w.period };
    }

    if (!event || ask.step) return none("not_named");
    let month = months.get(event.name);
    if (!month) months.set(event.name, (month = readMonth(event.name)));
    const m = await month;
    const kind = event.kind ? catalog?.entityKinds.find((k) => k.kind === event.kind) : undefined;
    const thing = ask.kind === "who" && kind && m.things !== null ? kind.plural : null;
    if (m.gap) return none(m.gap.gap, m.gap.seen, m.period, m.gap.seenOf);
    if (m.people < FIGURE_FLOOR) return none("too_few", m.people, m.period);
    if (ask.kind === "often") {
      if (m.times < FIGURE_FLOOR) return none("too_few", m.times, m.period, "events");
      return { ok: true, ...named, value: m.times, unit: "count", part: null, base: null, people: m.people, clockDays: null, period: m.period };
    }
    const value = thing ? m.things! : m.people;
    if (value < FIGURE_FLOOR) return none("too_few", value, m.period, thing ? "things" : "people", thing);
    return { ok: true, ...named, thing, value, unit: "count", part: null, base: null, people: m.people, clockDays: null, period: m.period };
  }

  return {
    async read(ask) {
      try {
        return await answer(ask);
      } catch {
        // A failed read is said as one, never as nothing there. The next reader tries again.
        const label = stepOf(ask.step)?.label ?? eventOf(ask.event)?.label ?? "";
        return { ok: false, kind: ask.kind, event: ask.event, step: ask.step, label: label || (ask.event ?? ""), thing: null, productName, gap: "unreadable", seen: null, seenOf: null, period: null };
      }
    },
  };
}
