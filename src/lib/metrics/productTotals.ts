import { RESERVED_EVENTS } from "@/lib/connect/protocol";
import { productNameOf } from "@/lib/connect/environments";
import { liveProductConnections } from "@/lib/insights/overview";
import { forTenant } from "@/lib/tenant";
import type { WhereClause } from "@/lib/tenant/repository";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandFigureKind, FigurePeriod } from "@/lib/types/brandFigure";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";
import { countProductEventsExact } from "@/lib/work/counted";
import { measureReader, readMeasure, type MeasureReader } from "./measureReader";
import type { MeasureKey } from "./measures";

/**
 * Totals of what a connected product sent YouGrow, for figures a brand may publish (Your figures,
 * BRAND_FIGURES_ENABLED). Server only; every read goes through forTenant, so it reads the brand's
 * own regional database.
 *
 * - The floor lives here, so no caller can skip it: every total has at least FIGURE_FLOOR different
 *   people behind it, and no count in it is under FIGURE_FLOOR (both parts of a share). Under it the
 *   answer is a gap with why, never a number to publish.
 * - Totals only. No answer holds a name, an email or a user id.
 * - Months are whole calendar months in UTC, read once the month is over and its last events have
 *   had LATE_DAYS to arrive. An event or step nothing shows from before the period began is not
 *   counted: it may have started arriving part way through, and the total would be too low.
 * - who and often come from the month's events (kept 90 days). An event YouGrow got in the month but
 *   that happened in another one is left out. Past EVENT_ROWS events the people can't be counted,
 *   so only often is given, by an exact count of what arrived in the month, once a sample of
 *   EVENT_ROWS shows the floor is met and that the events weren't an old batch sent late.
 * - first_week comes from the product's users: those who signed up in the 2 newest whole months in
 *   which everyone has had their 7 days, and when each first did the thing.
 * - signed_up and active are the counts decks read (measureReader.ts), so an article and a deck
 *   never disagree.
 */

/** The fewest different people, and the smallest count, a figure may have. */
export const FIGURE_FLOOR = 10;

export const TOTAL_LIMITS = {
  /** The most events of one name whose people are counted for a month. */
  EVENT_ROWS: 2000,
  /** The most product users read for a first week. */
  USERS: 10_000,
  USER_PAGE: 1000,
  /** Days an event may arrive after it happened and still count in its month. */
  LATE_DAYS: 2,
  FIRST_DAYS: 7,
  COHORT_MONTHS: 2,
  /** Past this share of a sample having happened outside the month, a big count is an old batch. */
  LATE_SHARE: 0.1,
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
  /** Mostly events that happened outside the month and were sent late. */
  | "sent_late"
  /** More events or people than are read to count who is behind them. */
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
  /** `people` came from a sample: there are at least that many. */
  atLeast: boolean;
  clockDays: number | null;
  period: FigurePeriod;
}

/** What a gap's count is of. */
export type SeenOf = "events" | "people" | "things" | "sign_ups";

export interface NoTotal extends Named {
  ok: false;
  gap: TotalGap;
  /** too_few: how many there were, and of what. */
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
  /** Every event was read, so the people are all of them. */
  complete: boolean;
}

/** What the cohort's users came to, per event and step. */
interface FirstWeeks {
  period: FigurePeriod;
  gap?: TotalGap;
  signedUp: number;
  /** By `e:<event>` and `s:<step>`: how many did it in time, and the first time anyone read did it. */
  did: Map<string, { part: number; earliest: number }>;
}

type UserField = "status" | "signedUpAt" | "milestones" | "steps" | "lastSeenAt" | "entities";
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
  let weeks: Promise<FirstWeeks> | null = null;
  let measures: MeasureReader | null = null;

  async function readMonth(event: string): Promise<EventMonth> {
    const period = wholeMonths(now, 1, TOTAL_LIMITS.LATE_DAYS);
    const none = (gap: TotalGap, seen: number | null = null): EventMonth => ({ period, gap: { gap, seen, seenOf: seen === null ? null : "events" }, times: 0, people: 0, things: null, complete: true });
    const from = startOf(period.from);
    const to = endOf(period.to);
    const settled = endOf(isoDay(Date.parse(startOf(period.to)) + TOTAL_LIMITS.LATE_DAYS * DAY_MS));
    const ofEvent: WhereClause[] = [["connectionId", "==", product.id], ["event", "==", event]];
    const arrived: WhereClause[] = [...ofEvent, ["receivedAt", ">=", from], ["receivedAt", "<=", settled]];
    // Fewer events than the floor can't have the floor's people behind them: no rows are read.
    const n = await repo.productEvents.count(arrived);
    if (n < FIGURE_FLOOR) return none("too_few", n);
    const [earlier, rows] = await Promise.all([
      repo.productEvents.findFields(["receivedAt"], {
        where: [...ofEvent, ["receivedAt", "<", from]],
        orderBy: [["receivedAt", "asc"]],
        limit: 1,
      }),
      repo.productEvents.findFields(["productUserId", "entityId", "timestamp"], {
        where: arrived,
        orderBy: [["receivedAt", "asc"]],
        limit: TOTAL_LIMITS.EVENT_ROWS + 1,
      }),
    ]);
    if (!earlier.length) return none("not_whole");
    const complete = rows.length <= TOTAL_LIMITS.EVENT_ROWS;
    const [first, last] = [Date.parse(from), Date.parse(to)];
    const mine = rows.filter((r) => {
      const at = Date.parse(r.timestamp);
      return at >= first && at <= last;
    });
    if (!complete && rows.length - mine.length > rows.length * TOTAL_LIMITS.LATE_SHARE) return none("sent_late");
    return {
      period,
      times: complete ? mine.length : await countProductEventsExact(ctx, { connectionId: product.id, event, from, to }, deps.db),
      people: new Set(mine.map((r) => r.productUserId)).size,
      things: mine.length > 0 && mine.every((r) => !!r.entityId) ? new Set(mine.map((r) => r.entityId)).size : null,
      complete,
    };
  }

  async function readFirstWeeks(): Promise<FirstWeeks> {
    const period = wholeMonths(now, TOTAL_LIMITS.COHORT_MONTHS, TOTAL_LIMITS.FIRST_DAYS + TOTAL_LIMITS.LATE_DAYS);
    const out: FirstWeeks = { period, signedUp: 0, did: new Map() };
    const from = startOf(period.from);
    const [first, last] = [Date.parse(from), Date.parse(endOf(period.to))];
    const events = (catalog?.events ?? []).map((e) => e.name).filter((e) => !STATE_EVENTS.has(e));
    const steps = (catalog?.onboardingSteps ?? []).map((s) => s.id);
    const perThing = (catalog?.onboardingSteps ?? []).some((s) => s.kind);
    const fields: UserField[] = ["status", "signedUpAt", "milestones", "steps", "lastSeenAt", ...(perThing ? (["entities"] as const) : [])];
    let dated = false;
    let read = 0;
    let after: [string, string] | null = null;
    // Counted page by page, so ten thousand people are never held at once. Someone who signed up in
    // the cohort was seen in it or since, so no one in it is missed.
    for (;;) {
      const page: Array<Pick<ProductUser, UserField | "id">> = await repo.productUsers.findFields(fields, {
        where: [["connectionId", "==", product.id], ["lastSeenAt", ">=", from]],
        orderBy: [["lastSeenAt", "desc"], ["__name__", "desc"]],
        ...(after ? { startAfter: after } : {}),
        limit: TOTAL_LIMITS.USER_PAGE,
      });
      read += page.length;
      if (read > TOTAL_LIMITS.USERS) return { ...out, gap: "too_many" };
      for (const u of page) {
        if (u.status === "deleted") continue;
        const signedUp = Date.parse(u.signedUpAt ?? u.milestones?.[RESERVED_EVENTS.signedUp]?.firstAt ?? "");
        if (Number.isFinite(signedUp)) dated = true;
        const inCohort = signedUp >= first && signedUp <= last;
        if (inCohort) out.signedUp += 1;
        const note = (key: string, at: number) => {
          if (!Number.isFinite(at)) return;
          const d = out.did.get(key) ?? { part: 0, earliest: Infinity };
          d.earliest = Math.min(d.earliest, at);
          if (inCohort && at <= signedUp + TOTAL_LIMITS.FIRST_DAYS * DAY_MS) d.part += 1;
          out.did.set(key, d);
        };
        for (const e of events) note(`e:${e}`, Date.parse(u.milestones?.[e]?.firstAt ?? ""));
        for (const s of steps) {
          // A step done per clinic or workspace: the first of theirs to have it done.
          const times = [u.steps as Dated, ...Object.values(u.entities ?? {}).map((x) => x.steps as Dated)].map((m) => Date.parse(m?.[s]?.doneAt ?? "")).filter(Number.isFinite);
          note(`s:${s}`, times.length ? Math.min(...times) : NaN);
        }
      }
      if (page.length < TOTAL_LIMITS.USER_PAGE) break;
      const end = page[page.length - 1]!;
      after = [end.lastSeenAt, end.id];
    }
    return dated ? out : { ...out, gap: "no_sign_up_date" };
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
      return { ok: true, ...named, value: v.value, unit: "count", part: null, base: null, people: v.value, atLeast: false, clockDays: v.clockDays ?? null, period };
    }

    if (ask.kind === "first_week") {
      // One or the other: an event done, or a step finished.
      if (!!event === !!step || (ask.event && !event) || (ask.step && !step)) return none("not_named");
      const w = await (weeks ??= readFirstWeeks());
      if (w.gap) return none(w.gap, null, w.period);
      if (w.signedUp < FIGURE_FLOOR) return none("too_few", w.signedUp, w.period, "sign_ups");
      const did = w.did.get(step ? `s:${step.id}` : `e:${event!.name}`);
      const part = did?.part ?? 0;
      if (part < FIGURE_FLOOR) return none("too_few", part, w.period);
      if (did!.earliest >= Date.parse(startOf(w.period.from))) return none("not_whole", null, w.period);
      // 299 of 300 is not everyone.
      const percent = part === w.signedUp ? 100 : Math.min(99, Math.round((part / w.signedUp) * 100));
      return { ok: true, ...named, value: percent, unit: "percent", part, base: w.signedUp, people: part, atLeast: false, clockDays: null, period: w.period };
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
      return { ok: true, ...named, value: m.times, unit: "count", part: null, base: null, people: m.people, atLeast: !m.complete, clockDays: null, period: m.period };
    }
    if (!m.complete) return none("too_many", null, m.period);
    const value = thing ? m.things! : m.people;
    if (value < FIGURE_FLOOR) return none("too_few", value, m.period, thing ? "things" : "people", thing);
    return { ok: true, ...named, thing, value, unit: "count", part: null, base: null, people: m.people, atLeast: false, clockDays: null, period: m.period };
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
