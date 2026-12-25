import { isOneViewEnabled } from "@/lib/audience/flags";
import { countTag, sourceNames } from "@/lib/audience/peopleList";
import { clocksOf, sendsActivity } from "@/lib/audience/personStage";
import { readByUse, streamForUse, type UseDeps, type UseRead, type UseResult } from "@/lib/connectors/byUse";
import { isConnectorMonthsEnabled, isConnectorsCollectEnabled, isConnectorsEnabled } from "@/lib/connectors/flags";
import { feedsPlanning } from "@/lib/connectors/grants";
import { LIVE_LIMITS, type ConnectorManifest } from "@/lib/connectors/manifest";
import { coverageOf } from "@/lib/connectors/outcomes";
import { addDays, daysIn, monthEnd, type LivePeriod } from "@/lib/connectors/period";
import { listConnectors } from "@/lib/connectors/registry";
import { readableOnly } from "@/lib/connectors/sources";
import { liveProductConnections, loadMonthlySignups, loadWeeklySignups, type WeekPoint } from "@/lib/insights/overview";
import { isInvitesEnabled } from "@/lib/invites/flags";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { DataConnection } from "@/lib/types/dataConnection";
import type { ProductConnection } from "@/lib/types/productConnection";
import {
  MEASURES,
  SMALL_BASE,
  bandOf,
  connectedSource,
  measureOf,
  monthOnly,
  ownSource,
  readsOf,
  windowsAt,
  trendOf,
  typedOnlyMeasure,
  type Band,
  type MeasureDays,
  type MeasureEntry,
  type MeasureGate,
  type MeasureGrain,
  type MeasureKey,
  type MeasureMonths,
  type MeasureWeeks,
  type OwnSource,
  type Trend,
} from "./measures";
import { coverageFor, givesSource, type CoverageTable, type KindCoverage, type OutcomeSource } from "./outcomes";

/**
 * Reads the numbers in the measure registry (measures.ts) for one brand, as of one moment. Server
 * only. The brand comes only from ctx, and every own read goes through forTenant, so it reads the
 * brand's own regional database and never another brand's records.
 *
 * - Each source is read at most once a reader (`once`): the sign-up windows, each launch's people,
 *   a People tag, the live products, the invites, the brand's connections and each connection's
 *   stream for a period. Several measures share a read.
 * - Every read fails soft: a value of null with why, never 0 and never a throw. A count of nothing
 *   is no data too; a share keeps 0 when its base is big enough.
 * - Sign-ups are counted in 12 rolling weeks and in the 12 whole calendar months before this one
 *   (UTC), each window less its removed sign-ups. Growth needs 10 in the first half, a share 10 in
 *   its base.
 * - A connected number reads the one connection coverage picked (one source per kind, shared with
 *   the team and Vizzy), by day, as the raise_deck job: a flow sums its days, a level takes its
 *   latest day. availableMeasures reads kept docs only, so opening a deck never calls a provider.
 * - With a tool's month rows on (CONNECTOR_MONTHS_ENABLED), more whole months than a daily read
 *   reaches (6 or 12), and any months of a level (as of each month's end), are read by month: one
 *   row a whole month, every month asked there or no figure. A number only a month has (customer
 *   churn, net revenue retention) is its last finished month's own, or none: never an older month's.
 * - Band (how big) and trend (which way) come with every figure, for the model and the checks.
 */

/** availableMeasures is kept this long per brand, as Insights keeps its slices. */
const MEMO_MS = 60_000;
/** The most connections a brand's read looks at, as readByUse looks at. */
const MAX_CONNECTIONS = 50;

export interface LaunchCount {
  id: string;
  name: string;
  count: number;
}

export interface MeasureDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** Twelve rolling 7 day windows of sign-ups, removed ones left out, oldest first (loadWeeklySignups). */
  weekly?: (ctx: TenantContext, now: Date) => Promise<WeekPoint[]>;
  /** The 12 whole calendar months before this one in UTC, removed ones left out, oldest first (loadMonthlySignups). */
  monthly?: (ctx: TenantContext, now: Date) => Promise<WeekPoint[]>;
  /**
   * Each launch with how many different people are on it, or null while the one People list is
   * off. A test's stand in replaces the read and its switch alike.
   */
  launches?: (ctx: TenantContext) => Promise<LaunchCount[] | null>;
  /** The connectors offered in this build (registry.ts listConnectors; tests pass their own). */
  catalog?: () => readonly ConnectorManifest[];
  /** The manifest for a connector id (tests pass their own). */
  manifestOf?: UseDeps["manifestOf"];
  /** The live read (tests pass their own). */
  live?: UseDeps["live"];
  /**
   * The connection a number is already shown from, by number: a deck keeps one tool for each number
   * it holds, so a second MRR on it never comes from another tool that counts it its own way.
   */
  prefer?: Partial<Record<MeasureKey, string>>;
}

/** One brand's reads as of one moment. */
export interface MeasureReader {
  now: Date;
  ctx: TenantContext;
  deps: MeasureDeps;
  /** A read made once for this reader, whoever asks for it again. */
  once<T>(id: string, read: () => Promise<T>): Promise<T>;
}

export interface MeasureAsk {
  key: MeasureKey;
  grain?: MeasureGrain;
  weeks?: MeasureWeeks;
  months?: MeasureMonths;
  days?: MeasureDays;
  /** A launch's number: which launch (the only one when there is one). */
  launchId?: string;
  /** A product's number: which product connection (the only live one when there is one). */
  productId?: string;
  /** A tool's number: the connection a block was filled from, else the one coverage picks. */
  connectionId?: string;
}

/** Why a number has no value. */
export type MeasureGap =
  /** A switch it needs is off. */
  | "off"
  /** A read failed this time. */
  | "unreadable"
  /** The read worked and counted nothing. */
  | "nothing"
  /** A share's or a growth's base is under 10. */
  | "small_base"
  /** The data doesn't reach the window asked for. */
  | "short"
  /** A grain or window this number can't be read over. */
  | "window"
  | "no_launch"
  | "no_product"
  /** The product doesn't send last_active_at, so nobody can be active. */
  | "no_activity_date"
  /** The product's catalog has no onboarding steps, so nobody finishes getting started. */
  | "no_steps"
  /** The launch, product or connection named isn't there. */
  | "not_found"
  /** Only the brand can type it. */
  | "typed_only"
  /** Money the tool gave in no currency, or in more than one across the days asked for. */
  | "currency"
  /** A tool gives it, but not one members and Vizzy can both read. */
  | "not_shared"
  /** The tool that gives it is broken, or its read failed. */
  | "failed"
  /** No connection gives it. */
  | "not_connected"
  /** Kept docs only, and nothing is kept for it: a fill reads it live. */
  | "not_kept";

export type MeasureSource =
  | { kind: "own" }
  | { kind: "connected"; connectionId: string; connectorId: string; connector: string; from: "collected" | "live"; more: boolean }
  | { kind: "typed" };

export interface MeasureValue {
  key: MeasureKey;
  /** null: no data (why says which), never 0 for nothing counted. */
  value: number | null;
  grain: MeasureGrain;
  weeks?: MeasureWeeks;
  months?: MeasureMonths;
  days?: MeasureDays;
  /** Oldest first: by week or by month when the grain asks for it. */
  series?: Array<{ start: string; value: number }>;
  /** A share's or a growth's base: what it is out of. */
  base?: number;
  /** How big the figure is; for a share or a change, how big its base is. */
  band: Band | null;
  /** Money's currency, as ISO 4217 writes it (GBP), from the tool that gave it. */
  currency?: string;
  /** Which way a run of days, weeks or months goes. */
  trend?: Trend;
  /** The days it covers, both included; null for a level as of now. */
  period: { from: string; to: string } | null;
  /** The launch or product it is about. */
  subject?: { id: string; name: string };
  /** Active people: the product's quiet clock, in days. */
  clockDays?: number;
  source: MeasureSource;
  why?: MeasureGap;
  /** The tool that couldn't be read, by name (why is "failed"). It gave nothing, so it is never the `source`. */
  failedTool?: string;
  asOf: string;
}

/**
 * held: a figure now; readable: a shared connection gives it, nothing is kept for its window, and a
 * fill reads it live; not_set_up: nothing to show yet (why says which: no launch, no product, no
 * last_active_at, nothing counted, or a tool's days short of the window); unreadable: a read failed;
 * off: a switch is off; not_shared, failed, not_connected: coverage's states; typed_only: only typed.
 */
export type AvailableState = "held" | "readable" | "not_set_up" | "unreadable" | "off" | "not_shared" | "failed" | "not_connected" | "typed_only";

export interface AvailableMeasure {
  key: MeasureKey;
  state: AvailableState;
  /** What a read gave, kept docs only for a tool: the figure with its size, trend, period and source, or why there is none. */
  value: MeasureValue;
  /** A tool's number: which connection gives it, or why none does, with the tools that could. */
  coverage?: KindCoverage<MeasureKey>;
}

// ----- The reader ---------------------------------------------------------------------------------

export function measureReader(ctx: TenantContext, deps: MeasureDeps = {}): MeasureReader {
  const now = deps.now?.() ?? new Date();
  const reads = new Map<string, Promise<unknown>>();
  return {
    now,
    ctx,
    deps,
    once<T>(id: string, read: () => Promise<T>): Promise<T> {
      let p = reads.get(id) as Promise<T> | undefined;
      if (!p) {
        p = read();
        reads.set(id, p);
      }
      return p;
    },
  };
}

/** Each launch's people: one count per launch tag, the count People shows for that launch. Never the total. */
export async function launchCounts(ctx: TenantContext, db?: FirestoreLike): Promise<LaunchCount[] | null> {
  if (!isOneViewEnabled()) return null;
  const names = await sourceNames(ctx, db);
  const repo = forTenant(ctx, db).contacts;
  return Promise.all([...names.launches].map(async ([id, name]) => ({ id, name, count: await repo.count([["memberOf", "array-contains", `launch:${id}`]]) })));
}

/** Twelve rolling weeks of sign-ups, removed ones left out, oldest first; [] when the read fails. */
export function signupWeeks(r: MeasureReader): Promise<WeekPoint[]> {
  const read = r.deps.weekly ?? ((c: TenantContext, n: Date) => loadWeeklySignups(c, n, r.deps.db, { withoutRemoved: true }));
  return r.once("signups:weeks", () => read(r.ctx, r.now).catch(() => []));
}

/** The 12 whole calendar months before this one (UTC), removed ones left out, oldest first; [] when the read fails. */
export function signupMonths(r: MeasureReader): Promise<WeekPoint[]> {
  const read = r.deps.monthly ?? ((c: TenantContext, n: Date) => loadMonthlySignups(c, n, r.deps.db));
  return r.once("signups:months", () => read(r.ctx, r.now).catch(() => []));
}

/** Each launch's people, or null while the one People list is off or the read fails. */
export function launchPeople(r: MeasureReader): Promise<LaunchCount[] | null> {
  const read = r.deps.launches ?? ((c: TenantContext) => launchCounts(c, r.deps.db));
  return r.once("launches", () => read(r.ctx).catch(() => null));
}

/** The brand's live production products, or null when the read fails. */
export function liveProducts(r: MeasureReader): Promise<ProductConnection[] | null> {
  return r.once("products", () =>
    forTenant(r.ctx, r.deps.db)
      .productConnections.find({ limit: 100 })
      .then((all) => liveProductConnections(all), () => null),
  );
}

/** One People tag's count (countTag refuses Everyone), or null when the read fails. */
function tagCount(r: MeasureReader, tag: string, canEmail = false): Promise<number | null> {
  return r.once(`tag:${tag}${canEmail ? ":email" : ""}`, () => countTag(r.ctx, tag, { canEmail, db: r.deps.db }).then((n) => n, () => null));
}

/** Invited and signed up: two counts, not the funnel's seven. */
function inviteCounts(r: MeasureReader): Promise<{ invited: number; signedUp: number } | null> {
  return r.once("invites", () => {
    const repo = forTenant(r.ctx, r.deps.db).invites;
    return Promise.all([repo.count([["invited", "==", true]]), repo.count([["signedUp", "==", true]])]).then(
      ([invited, signedUp]) => ({ invited, signedUp }),
      () => null,
    );
  });
}

/** The brand's connected connections every way out may read (readableOnly), or null when the read fails. */
function connections(r: MeasureReader): Promise<DataConnection[] | null> {
  return r.once("connections", () =>
    forTenant(r.ctx, r.deps.db)
      .dataConnections.find({ where: [["status", "==", "connected"]], limit: MAX_CONNECTIONS })
      .then((all) => readableOnly(r.ctx, all, { db: r.deps.db }))
      .then((list) => list, () => null),
  );
}

const catalogOf = (r: MeasureReader) => (r.deps.catalog ?? listConnectors)();
const manifestFor = (r: MeasureReader) => {
  if (r.deps.manifestOf) return r.deps.manifestOf;
  const byId = new Map(catalogOf(r).map((m) => [m.id, m] as const));
  return (id: string) => byId.get(id) ?? null;
};

/** Each tool's measure with its connected way in: coverage reads them in the registry's order. */
const MEASURE_SOURCES = Object.fromEntries(
  MEASURES.flatMap((e) => {
    const s = connectedSource(e);
    return s ? [[e.key, { sources: [s] }]] : [];
  }),
) as unknown as CoverageTable<MeasureKey>;

/** What each tool's measure can be read from now, one connection each, or null when the read fails. */
function coverage(r: MeasureReader): Promise<KindCoverage<MeasureKey>[] | null> {
  return r.once("coverage", async () => {
    const list = await connections(r);
    return list === null ? null : coverageFor(MEASURE_SOURCES, list.map((c) => coverageOf(c, r.now)), catalogOf(r), { prefer: r.deps.prefer });
  });
}

/**
 * Whether this copy can fill a number at all: from YouGrow's own records, or from a tool it offers,
 * connected or not. Otherwise it can only be typed here.
 */
export function canFill(r: MeasureReader, key: MeasureKey): boolean {
  const e = measureOf(key);
  const s = connectedSource(e);
  return ownSource(e) !== null || (s !== null && catalogOf(r).some((m) => givesSource(m, s)));
}

// ----- Gates and windows ----------------------------------------------------------------------------

const GATES: Readonly<Record<MeasureGate, () => boolean>> = { oneView: isOneViewEnabled, invites: isInvitesEnabled, connectors: isConnectorsEnabled, months: isConnectorMonthsEnabled };

/** Whether every switch its reads need is on. A test's stand in for the launch read stands in for its switch too. */
function gatesOn(r: MeasureReader, e: MeasureEntry): boolean {
  if (ownSource(e)?.kind === "launch" && r.deps.launches) return true;
  return e.needs.every((g) => GATES[g]());
}

type Window = Pick<MeasureValue, "grain" | "weeks" | "months" | "days">;

/**
 * The window an ask reads, with the registry's defaults; null when the measure can't be read so.
 * With a tool's month rows on, its byMonth months and grains may be asked for too, but the
 * defaults stay the registry's own, so turning them on never changes what a number reads unasked.
 */
function windowOf(e: MeasureEntry, ask: MeasureAsk): Window | null {
  const grain = ask.grain ?? "total";
  const monthRows = isConnectorMonthsEnabled();
  if (!readsOf(e, monthRows).grains.includes(grain)) return null;
  // A level's months are only a chart by month: one figure of it over months is never read.
  const w = windowsAt(e, monthRows, grain);
  const asked = [ask.weeks, ask.months, ask.days].filter((x) => x !== undefined).length;
  if (asked > 1) return null;
  if (!w) return asked ? null : { grain };
  // A level as of now stays as of now: its month rows are only for months asked, or a chart by month.
  if (!e.windows && grain === "total" && !asked) return { grain };
  const own = e.windows ?? w;
  const pick = <T extends number>(list: readonly T[] | undefined, first: readonly T[] | undefined, v: T | undefined): T | null => {
    if (!list?.length) return null;
    if (v === undefined) return first?.length ? first[first.length - 1]! : list[list.length - 1]!;
    return list.includes(v) ? v : null;
  };
  if (grain === "month" || ask.months !== undefined) {
    if (ask.weeks !== undefined || ask.days !== undefined) return null;
    const months = pick(w.months, own.months, ask.months);
    return months === null ? null : { grain, months };
  }
  if (grain === "week" || ask.weeks !== undefined) {
    const weeks = pick(w.weeks, own.weeks, ask.weeks);
    return weeks === null || ask.days !== undefined ? null : { grain, weeks };
  }
  if (ask.days !== undefined || w.days?.length) {
    const days = ask.days === undefined ? w.days![0]! : w.days?.includes(ask.days) ? ask.days : null;
    return days === null ? null : { grain, days };
  }
  if (own.weeks?.length) return { grain, weeks: own.weeks[own.weeks.length - 1]! };
  if (own.months?.length) return { grain, months: own.months[own.months.length - 1]! };
  return { grain };
}

// ----- Reading one number -----------------------------------------------------------------------------

const sum = (xs: readonly number[]) => xs.reduce((n, x) => n + x, 0);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Read one number as of the reader's moment. Never throws. */
export async function readMeasure(r: MeasureReader, ask: MeasureAsk): Promise<MeasureValue> {
  return measure(r, ask, false);
}

/** How a value is made: with no figure and why, or with one, its band from its base when it has one. */
interface Make {
  none(why: MeasureGap, more?: Partial<MeasureValue>): MeasureValue;
  held(value: number, more?: Partial<MeasureValue>): MeasureValue;
}

async function measure(r: MeasureReader, ask: MeasureAsk, keptOnly: boolean): Promise<MeasureValue> {
  const e = measureOf(ask.key);
  const win = windowOf(e, ask);
  const start = { key: e.key, ...(win ?? { grain: ask.grain ?? "total" }), band: null, period: null, source: { kind: "own" as const }, asOf: r.now.toISOString() };
  const make: Make = {
    none: (why, more = {}) => ({ ...start, value: null, why, ...more }),
    held: (value, more = {}) => ({ ...start, value, band: bandOf(more.base ?? value), ...more }),
  };
  if (typedOnlyMeasure(e)) return make.none("typed_only", { source: { kind: "typed" } });
  if (!win) return make.none("window");
  if (!gatesOn(r, e)) return make.none("off");
  try {
    const own = ownSource(e);
    if (own) return await ownValue(r, e, own, win, ask, make);
    return await connectedValue(r, e, connectedSource(e)!, win, ask, keptOnly, make);
  } catch {
    return make.none("unreadable");
  }
}

async function ownValue(r: MeasureReader, e: MeasureEntry, own: OwnSource, win: Window, ask: MeasureAsk, { none, held }: Make): Promise<MeasureValue> {
  const count = (n: number | null, more: Partial<MeasureValue> = {}) => (n === null ? none("unreadable", more) : n > 0 ? held(n, more) : none("nothing", more));
  /** A share of a base: none under SMALL_BASE, so a handful never reads as a big percent. */
  const share = (part: number | null, of: number | null, more: Partial<MeasureValue> = {}) =>
    part === null || of === null ? none("unreadable", more) : of < SMALL_BASE ? none("small_base", { ...more, base: of }) : held(Math.round((part / of) * 100), { ...more, base: of });

  switch (own.kind) {
    case "signups": {
      const monthly = win.months !== undefined;
      const n = win.months ?? win.weeks ?? 12;
      const pts = (await (monthly ? signupMonths(r) : signupWeeks(r))).slice(-n);
      if (pts.length < n || pts.some((p) => p.signups === null)) return none("unreadable");
      const values = pts.map((p) => p.signups!);
      // Weeks roll up to now; months end on the last day of the month before this one.
      const to = monthly ? addDays(`${r.now.toISOString().slice(0, 7)}-01`, -1) : isoDay(r.now);
      const period = { from: pts[0]!.start, to };
      const trend = trendOf(values);
      if (e.key === "signupGrowth") {
        const half = Math.floor(n / 2);
        const first = sum(values.slice(0, half));
        const second = sum(values.slice(half));
        if (first < SMALL_BASE) return none("small_base", { base: first, period, trend });
        return held(Math.round(((second - first) / first) * 100), { base: first, period, trend });
      }
      const total = sum(values);
      const series = win.grain === "total" ? {} : { series: pts.map((p) => ({ start: p.start, value: p.signups! })) };
      return total > 0 ? held(total, { period, trend, ...series }) : none("nothing", { period });
    }
    case "launch": {
      const launches = await launchPeople(r);
      // A stand in's null means the one People list is off, as the read's own does.
      if (launches === null) return none(isOneViewEnabled() ? "unreadable" : "off");
      if (!launches.length) return none("no_launch");
      const l = ask.launchId ? launches.find((x) => x.id === ask.launchId) : launches.length === 1 ? launches[0] : undefined;
      if (!l) return none("not_found");
      return count(l.count, { subject: { id: l.id, name: l.name } });
    }
    case "tag":
      return count(await tagCount(r, own.tag, own.canEmail === true));
    case "product": {
      const products = await liveProducts(r);
      if (products === null) return none("unreadable");
      if (!products.length) return none("no_product");
      const p = ask.productId ? products.find((x) => x.id === ask.productId) : products.length === 1 ? products[0] : undefined;
      if (!p) return none("not_found");
      const subject = { id: p.id, name: p.name };
      if (own.tag === "active") {
        const clockDays = clocksOf(p.stageClocks).quietAfterDays;
        if (!sendsActivity(p.catalog ?? {})) return none("no_activity_date", { subject, clockDays });
        return count(await tagCount(r, `active:${p.id}`), { subject, clockDays });
      }
      if (own.tag === "product") return count(await tagCount(r, `product:${p.id}`), { subject });
      // Without onboarding steps everyone is a member, so nobody can finish getting started.
      if (!p.catalog?.onboardingSteps?.length) return none("no_steps", { subject });
      const [activated, everyone] = await Promise.all([tagCount(r, `stage:${p.id}:activated`), tagCount(r, `product:${p.id}`)]);
      return share(activated, everyone, { subject });
    }
    case "invites": {
      const c = await inviteCounts(r);
      return c === null ? none("unreadable") : share(c.signedUp, c.invited);
    }
  }
}

/** The whole calendar months shown (UTC), ending on the last day of the month before this one. */
function wholeMonthsFor(months: number, now: Date): { from: string; to: string } {
  const to = addDays(`${now.toISOString().slice(0, 7)}-01`, -1);
  const d = new Date(`${to}T00:00:00Z`);
  return { from: isoDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - months + 1, 1))), to };
}

/**
 * The days a tool is read over: 28, else 90 (for 90 days or 12 weeks); for whole months, exactly the
 * calendar months shown (UTC), ending on the last day of the month before this one, since a rolling
 * 90 days holds 3 whole months on only a few days of the year. Null when they pass a live read's cap
 * (a read by month is capped in months, which 12 never pass). `spare` asks for one month more, when
 * the tool's own time zone may be behind UTC: on the 1st it hasn't finished UTC's last month, and
 * the months shown are then the ones it has.
 */
function periodFor(win: Window, now: Date, byMonth = false, spare = false): LivePeriod | { from: string; to: string } | null {
  if (win.months !== undefined) {
    if (byMonth) return wholeMonthsFor(win.months + (spare ? 1 : 0), now);
    const span = wholeMonthsFor(win.months, now);
    return daysIn(span.from, span.to) > LIVE_LIMITS.maxDays ? null : span;
  }
  return win.days === 28 || (win.days === undefined && win.weeks === undefined) ? "last_28_days" : "last_90_days";
}

/**
 * The months read for a number only a month has: the last finished one, the one before it (its base
 * stands at that month's end), and one more, since a tool whose time zone is behind UTC hasn't
 * finished UTC's last month on the 1st.
 */
const MONTH_ONLY_SPAN = 3;

/** The first days of the whole calendar months inside a read, oldest first. */
function monthsInside(period: { from: string; to: string }): string[] {
  const firsts: string[] = [];
  for (let m = `${period.from.slice(0, 7)}-01`; m <= period.to; m = nextMonth(m)) if (m >= period.from && monthEnd(m) <= period.to) firsts.push(m);
  return firsts;
}

/**
 * Whether a number is read from a tool's month rows: whole months past a daily read's 93 days, or
 * months of a level (as of each month's end), only with CONNECTOR_MONTHS_ENABLED and the registry's
 * byMonth. Three months of a flow keep their daily read, as before.
 */
function readsByMonth(e: MeasureEntry, win: Window, now: Date): boolean {
  if (win.months === undefined || !e.byMonth || !isConnectorMonthsEnabled()) return false;
  if (e.kind === "level") return true;
  const span = wholeMonthsFor(win.months, now);
  return daysIn(span.from, span.to) > LIVE_LIMITS.maxDays;
}

/**
 * A number only a month has (monthOnly): the last finished month's own, or none, never an older
 * month's. A share of what the month started with says how many that was: under SMALL_BASE it stays
 * out for that reason, whatever the tool gave for the month, and with enough a 0% is real.
 */
function lastMonthValue(e: MeasureEntry, read: UseRead, source: MeasureSource, { held, none }: Make): MeasureValue {
  const [before, month] = read.period ? monthsInside(read.period).slice(-2) : [];
  if (!before || !month) return none("nothing", { source });
  const at = (first: string, key: MeasureKey): number | null => {
    const v = read.rows.find((row) => row.keys.day === first)?.m[key];
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const period = { from: month, to: monthEnd(month) };
  const value = at(month, e.key);
  if (!e.base) return value ? held(value, { source, period, band: null }) : none("nothing", { source, period });
  const base = at(before, e.base);
  if (base !== null && base < SMALL_BASE) return none("small_base", { source, base, period });
  return value === null || base === null ? none("nothing", { source, period }) : held(value, { source, base, period });
}

async function connectedValue(r: MeasureReader, e: MeasureEntry, src: OutcomeSource, win: Window, ask: MeasureAsk, keptOnly: boolean, make: Make): Promise<MeasureValue> {
  const { none } = make;
  const cov = await coverage(r);
  if (cov === null) return none("unreadable");
  const kind = cov.find((c) => c.kind === e.key);
  const id = ask.connectionId ?? (kind?.state === "measured" ? kind.connectionId : null);
  if (!id) return kind?.state === "failed" ? none("failed", { failedTool: kind.connector }) : none(kind?.state === "not_shared" ? "not_shared" : "not_connected");
  const conn = (await connections(r))?.find((c) => c.id === id);
  const manifest = conn ? manifestFor(r)(conn.connectorId) : null;
  const onlyMonths = monthOnly(e);
  const byMonth = onlyMonths || readsByMonth(e, win, r.now);
  const by = byMonth ? "month" : src.by;
  const stream = manifest ? streamForUse(manifest, { measures: [e.key], by }) : null;
  // A tool connected but without month rows (its connector gives none) can't reach these months.
  if (conn && manifest && !stream && byMonth) return none("window");
  if (!conn || !stream) return none("not_found");
  // A block's own connection that members and Vizzy can no longer both read is never read.
  if (!feedsPlanning(conn.grants)) return none("not_shared");
  // One read of the stream gives every registry number of this kind it holds.
  const measures = MEASURES.filter((x) => connectedSource(x)?.use === src.use && stream.measures.includes(x.key)).map((x) => x.key);
  // One month more where the tool's zone isn't known to be UTC, while its stream still reads that many.
  const spare = !stream.timeZone && (win.months ?? 0) < Math.min(LIVE_LIMITS.maxMonths, stream.maxMonths ?? LIVE_LIMITS.maxMonths);
  const period = onlyMonths ? wholeMonthsFor(MONTH_ONLY_SPAN, r.now) : periodFor(win, r.now, byMonth, spare);
  if (period === null) return none("window");
  const useDeps: UseDeps = { db: r.deps.db, job: "raise_deck", manifestOf: manifestFor(r), keptOnly, ...(r.deps.live ? { live: r.deps.live } : {}) };
  const span = typeof period === "string" ? period : `${period.from}..${period.to}`;
  const result = await r.once(`use:${id}:${stream.stream}:${by}:${span}:${keptOnly ? "kept" : "live"}`, () =>
    readByUse(r.ctx, src.use, { measures, by, period, connectionIds: [id], limit: LIVE_LIMITS.maxRows }, useDeps).then(
      (x): UseResult | null => x,
      () => null,
    ),
  );
  if (result === null || result.failed.some((f) => f.connectionId === id)) return none("failed", { failedTool: manifest?.name });
  const read = result.reads.find((x) => x.connectionId === id);
  if (!read) return none(keptOnly ? "not_kept" : "nothing");
  const source: MeasureSource = { kind: "connected", connectionId: id, connectorId: read.connectorId, connector: read.connector, from: read.from, more: read.more };
  if (onlyMonths) return lastMonthValue(e, read, source, make);
  // The months shown, of the months read: a spare one before them counts for nothing, its currency included.
  const shownMonths = byMonth && win.months !== undefined && read.period ? monthsInside(read.period).slice(-win.months) : null;
  const dated = read.rows
    .map((row) => ({ day: row.keys.day ?? "", v: row.m[e.key], currency: row.keys.currency ?? null }))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.day) && (shownMonths === null || shownMonths.includes(d.day)))
    .sort((a, b) => a.day.localeCompare(b.day));
  // Money is a figure only in one currency, the tool's own: a day the tool gave none for (its
  // amount is no number then) leaves no figure, never an older day's or a total of the rest.
  const money = e.unit === "money";
  if (money && dated.some((d) => d.currency === null)) return none("currency", { source });
  const days = dated.filter((d): d is { day: string; v: number; currency: string | null } => typeof d.v === "number" && Number.isFinite(d.v));
  const currencyOf = (used: ReadonlyArray<{ currency: string | null }>): string | null => {
    const all = new Set(used.map((d) => d.currency));
    const only = all.size === 1 ? [...all][0]! : null;
    return only && /^[A-Z]{3}$/.test(only) ? only : null;
  };
  // Amounts left out because they can't be read in the tool's own currency (one with no cents): say which.
  const unread = money && !days.length && read.unpriced ? currencyOf(dated) : null;
  if (unread) return none("currency", { source, currency: unread });
  if (!days.length || !read.period) return none("nothing", { source });
  const held = (value: number, more: Partial<MeasureValue>, used: ReadonlyArray<{ currency: string | null }> = days): MeasureValue => {
    if (!money) return value === 0 ? none("nothing", { source, ...more }) : make.held(value, { source, ...more });
    const currency = currencyOf(used);
    if (!currency) return none("currency", { source });
    return value === 0 ? none("nothing", { source, ...more, currency }) : make.held(value, { source, ...more, currency });
  };

  // Month rows: one row a whole month, keyed by its first day. Every month asked must be there (a
  // month the tool didn't list is never a zero); a flow adds them up, a level stands as of the last.
  // A zero month is a real zero: a tool gives one both before an account existed and in a month
  // with no sales, and the two can't be told apart.
  if (shownMonths && win.months !== undefined) {
    const last = shownMonths;
    const byFirst = new Map(days.map((d) => [d.day, d] as const));
    if (last.length < win.months || last.some((m) => !byFirst.has(m))) return none("short", { source });
    const used = last.map((m) => byFirst.get(m)!);
    const series = used.map((d) => ({ start: d.day, value: d.v }));
    const values = series.map((p) => p.value);
    const value = e.kind === "level" ? values[values.length - 1]! : sum(values);
    // Money is in one currency over every month shown: a level's one figure is its last month, its chart every month.
    const shown = e.kind === "level" && win.grain !== "month" ? [used[used.length - 1]!] : used;
    return held(value, { period: { from: last[0]!, to: monthEnd(last[last.length - 1]!) }, trend: trendOf(values), ...(win.grain === "month" ? { series } : {}) }, shown);
  }
  // A level stands as of its latest day.
  if (e.kind === "level") {
    const last = days[days.length - 1]!;
    return held(last.v, { period: { from: last.day, to: last.day } }, [last]);
  }
  const inside = (from: string, to: string) => days.filter((d) => d.day >= from && d.day <= to);
  const between = (from: string, to: string) => sum(inside(from, to).map((d) => d.v));
  const { from, to } = read.period;
  // 12 weeks of 7 days, ending on the read's last day.
  if (win.weeks !== undefined) {
    const starts = Array.from({ length: win.weeks }, (_, i) => addDays(to, -(win.weeks! - i) * 7 + 1));
    if (starts[0]! < from) return none("short", { source });
    const series = starts.map((s) => ({ start: s, value: between(s, addDays(s, 6)) }));
    const total = sum(series.map((p) => p.value));
    return held(total, { period: { from: starts[0]!, to }, trend: trendOf(series.map((p) => p.value)), ...(win.grain === "week" ? { series } : {}) }, inside(starts[0]!, to));
  }
  // Whole calendar months inside the read, the latest ones.
  if (win.months !== undefined) {
    const last = monthsInside(read.period).slice(-win.months);
    if (last.length < win.months) return none("short", { source });
    const series = last.map((m) => ({ start: m, value: between(m, addDays(nextMonth(m), -1)) }));
    const total = sum(series.map((p) => p.value));
    const span = { from: last[0]!, to: addDays(nextMonth(last[last.length - 1]!), -1) };
    return held(total, { period: span, trend: trendOf(series.map((p) => p.value)), ...(win.grain === "month" ? { series } : {}) }, inside(span.from, span.to));
  }
  // A flow over its days sums them.
  const values = days.map((d) => d.v);
  return held(sum(values), { period: { from, to }, trend: trendOf(values) });
}

/** The first day of the month after one (YYYY-MM-01). */
function nextMonth(first: string): string {
  const d = new Date(`${first}T00:00:00Z`);
  return isoDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
}

// ----- What the brand holds now -------------------------------------------------------------------------

function stateOf(v: MeasureValue): AvailableState {
  if (v.value !== null) return "held";
  switch (v.why) {
    case "off":
    case "typed_only":
    case "unreadable":
    case "not_shared":
    case "failed":
    case "not_connected":
      return v.why;
    case "not_kept":
      // A shared tool with nothing kept for this window: a fill reads it live.
      return "readable";
    default:
      // Nothing to show yet: no launch, product or last_active_at, nothing counted, or a tool's
      // days that don't reach the window. Never held, so an expected number still becomes a Needs.
      return "not_set_up";
  }
}

/** The default ask for each measure: its total over its first window. */
const defaultAsk = (e: MeasureEntry): MeasureAsk => ({ key: e.key });

async function rowsOf(r: MeasureReader, e: MeasureEntry): Promise<AvailableMeasure[]> {
  const row = async (ask: MeasureAsk): Promise<AvailableMeasure> => {
    const value = await measure(r, ask, true);
    const cov = connectedSource(e) && gatesOn(r, e) ? (await coverage(r))?.find((c) => c.kind === e.key) : undefined;
    return { key: e.key, state: stateOf(value), value, ...(cov ? { coverage: cov } : {}) };
  };
  const own = ownSource(e);
  if (!own || !gatesOn(r, e) || (own.kind !== "launch" && own.kind !== "product")) return [await row(defaultAsk(e))];
  if (own.kind === "launch") {
    const launches = await launchPeople(r);
    return launches?.length ? Promise.all(launches.map((l) => row({ key: e.key, launchId: l.id }))) : [await row(defaultAsk(e))];
  }
  const products = await liveProducts(r);
  if (!products?.length) return [await row(defaultAsk(e))];
  const rows = await Promise.all(products.map((p) => row({ key: e.key, productId: p.id })));
  if (e.key !== "productUsers") return rows;
  // People signed up to a product, all time, only where its active people can't be counted.
  const active = await Promise.all(products.map((p) => measure(r, { key: "activeProductUsers", productId: p.id }, true)));
  return rows.filter((_, i) => active[i]!.value === null);
}

let memo = new WeakMap<object, Map<string, { at: number; list: AvailableMeasure[] }>>();
const NO_DB = {};

/** Tests only: forget every brand's kept answer. */
export function resetMeasureCache(): void {
  memo = new WeakMap();
}

/** The switches the answer depends on, so a change shows at once. */
const gatesKey = () => [isOneViewEnabled(), isInvitesEnabled(), isConnectorsEnabled(), isConnectorsCollectEnabled(), isConnectorMonthsEnabled()].map(Number).join("");

/**
 * Every measure the brand holds now, or why not: one row per measure, and per launch or product for
 * theirs. Kept docs only for a tool, so it never calls a provider. productUsers is listed only for a
 * product whose active people can't be counted. Kept per brand for 60 seconds (not when a read
 * failed, and not when a test passes its own reads); `fresh` reads again and keeps the new answer.
 */
export async function availableMeasures(r: MeasureReader, opts: { keys?: readonly MeasureKey[]; fresh?: boolean } = {}): Promise<AvailableMeasure[]> {
  const d = r.deps;
  let store: Map<string, { at: number; list: AvailableMeasure[] }> | null = null;
  if (!(d.weekly || d.monthly || d.launches || d.catalog || d.manifestOf || d.live)) {
    store = memo.get(d.db ?? NO_DB) ?? new Map();
    memo.set(d.db ?? NO_DB, store);
  }
  const prefer = Object.entries(d.prefer ?? {}).sort(([a], [b]) => a.localeCompare(b)).map((p) => p.join(":")).join(",");
  const key = `${r.ctx.tenantId}|${gatesKey()}|${prefer}`;
  const t = r.now.getTime();
  const hit = store?.get(key);
  let list: AvailableMeasure[];
  // `fresh`: read again now (a tool was just connected or shared in another tab), and keep that.
  if (hit && !opts.fresh && t >= hit.at && t - hit.at < MEMO_MS) list = hit.list;
  else {
    list = (await Promise.all(MEASURES.map((e) => rowsOf(r, e).catch((): AvailableMeasure[] => [])))).flat();
    if (store && !list.some((a) => a.state === "unreadable")) {
      for (const [k, v] of store) if (t - v.at >= MEMO_MS) store.delete(k);
      store.set(key, { at: t, list });
    }
  }
  return opts.keys ? list.filter((a) => opts.keys!.includes(a.key)) : list;
}
