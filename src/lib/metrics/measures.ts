import type { MeaningKey } from "./meanings";
import type { OutcomeSource } from "./outcomes";

/**
 * The measure registry: every number a Raise kit deck can show, by meaning key
 * (src/lib/metrics/meanings.ts holds its name, definition and caveat). Each entry says what the
 * number is about (the brand, one launch, one product or the whole site), whether it is a flow
 * (it adds up over days) or a level (it stands as of a day), the grains and windows it can be read
 * over, what it counts, and its ways in, best first: YouGrow's own records, a connected tool by the
 * kind of data it gives (USES, never a vendor), or typed by the brand, which is always last.
 *
 * A new number plugs in as one MEANINGS entry and one entry here; a new connector plugs in by
 * declaring a use its manifest gives. Neither touches the deck code. The reader is
 * src/lib/metrics/measureReader.ts (server). Pure and client safe, so the later Vizzy Brand
 * Analyst and the deck's screens read the same list.
 */

/** Literal, so a schema can take it as an enum. MEASURES has one entry for each, in this order. */
export const MEASURE_KEYS = [
  // YouGrow's own records.
  "waitlistSignups",
  "signupGrowth",
  "launchSignups",
  "waitlistPeople",
  "reachablePeople",
  "siteSignups",
  "activeProductUsers",
  "productUsers",
  "activationRate",
  "inviteSignupRate",
  // A connected tool, by the kind of data it gives.
  "ga4Sessions",
  "cfVisits",
  "searchClicks",
  "ga4KeyEvents",
  "mrr",
  "monthlyRevenue",
  "payingCustomers",
  "arr",
  "customerChurn",
  "netRevenueRetention",
  // Typed by the brand only.
  "retainedShare",
  "grossMargin",
  "netBurn",
  "runwayMonths",
  "netProfit12m",
  "debtRepayments",
  "cashFlowForecast",
  "salesForecast",
] as const satisfies readonly MeaningKey[];
export type MeasureKey = (typeof MEASURE_KEYS)[number];

export const MEASURE_GRAINS = ["total", "week", "month"] as const;
export type MeasureGrain = (typeof MEASURE_GRAINS)[number];

/** Rolling weeks ending now, whole calendar months in UTC, or days a tool reads. */
export const MEASURE_WINDOWS = { weeks: [4, 8, 12], months: [3, 6, 12], days: [28, 90] } as const;
export type MeasureWeeks = (typeof MEASURE_WINDOWS.weeks)[number];
export type MeasureMonths = (typeof MEASURE_WINDOWS.months)[number];
export type MeasureDays = (typeof MEASURE_WINDOWS.days)[number];

/**
 * One of YouGrow's own reads (measureReader.ts reads each once a reader):
 * - signups: sign-up records in each window, less the removed ones in it.
 * - launch: one launch's different people, its launch:<id> tag in People.
 * - tag: one People tag across the brand, optionally only people YouGrow may email. Never `all`,
 *   since Everyone holds investors, partners and anyone added by hand.
 * - product: one live production product's people: everyone (product:<id>), the active ones inside
 *   its quiet clock (active:<id>), or, as a share of everyone, those who finished getting started
 *   (stage:<id>:activated).
 * - invites: of the people invited, the share who signed up.
 */
export type OwnSource =
  | { kind: "signups" }
  | { kind: "launch" }
  | { kind: "tag"; tag: "launch:any" | "via:site"; canEmail?: boolean }
  | { kind: "product"; tag: "product" | "active" | "activated" }
  | { kind: "invites" };

/**
 * A way in: own records, a connected kind of data (read by day, or by month for a number only a
 * whole month has), or typed by the brand.
 */
export type MeasureFrom = { own: OwnSource } | { connected: OutcomeSource } | { typed: true };

/** A switch a way in needs, read through isOneViewEnabled(), isInvitesEnabled(), isConnectorsEnabled() and isConnectorMonthsEnabled(). */
export type MeasureGate = "oneView" | "invites" | "connectors" | "months";

export interface MeasureEntry {
  key: MeasureKey;
  /** brand: all the brand's launches or records; launch and product: one of them; site: the whole site a tool reads. */
  scope: "brand" | "launch" | "product" | "site";
  /** flow: adds up over days, so a period sums by day; level: stands as of a day, so a period takes its latest day. */
  kind: "flow" | "level";
  grains: readonly MeasureGrain[];
  /** The windows it can be read over; null: as of now only. */
  windows: { weeks?: readonly MeasureWeeks[]; months?: readonly MeasureMonths[]; days?: readonly MeasureDays[] } | null;
  /**
   * count; share: a percent with no sign, a part of a whole from 0 to 100 (net revenue retention, what
   * a year ago's customers pay now, can pass it); change: a signed percent; money: an amount in one
   * currency.
   */
  unit: "count" | "share" | "change" | "money";
  /**
   * The word that goes right after its figure ("people", "sign-ups"); for a share or a change, what
   * it is a share or change of. Null when nothing is counted (an amount of money, a margin).
   */
  noun: string | null;
  /** Other honest words for the same thing ("person", "signups"). */
  nouns?: readonly string[];
  /** Ways in, best first. Typed, when there, is last. */
  from: readonly MeasureFrom[];
  /** Switches YouGrow's own and connected reads need. Typing a number never needs one. */
  needs: readonly MeasureGate[];
  /**
   * A tool's month rows (CONNECTOR_MONTHS_ENABLED): the whole months and grains it can also be read
   * over, by month, past a daily read's 93 days. Read through readsOf with the switch, never alone.
   */
  byMonth?: { months: readonly MeasureMonths[]; grains: readonly MeasureGrain[] };
  /**
   * A tool's share of what a month started with (a month's churn): the number it is out of, from the
   * same read as it stood at the end of the month before. The share is shown with it, and never when
   * it is under SMALL_BASE.
   */
  base?: MeasureKey;
}

const SIGNUP_NOUNS = ["sign-up", "signups", "signup"] as const;
const PEOPLE_NOUNS = ["person"] as const;
/** People who use a product, so "users" is honest there and nowhere else. */
const USER_NOUNS = ["person", "users", "user"] as const;
const own = (source: OwnSource): MeasureFrom => ({ own: source });
const byDay = (use: OutcomeSource["use"], measure: MeaningKey, siteOnly = false): MeasureFrom => ({ connected: { use, measures: [measure], by: "day", siteOnly } });
/** A number only a whole month has: its last finished month, read by month (CONNECTOR_MONTHS_ENABLED). */
const byMonth = (use: OutcomeSource["use"], measure: MeaningKey): MeasureFrom => ({ connected: { use, measures: [measure], by: "month", siteOnly: false } });
const TYPED: MeasureFrom = { typed: true };
const NOW_ONLY = { grains: ["total"], windows: null } as const;
/** A tool's daily rows: 28 or 90 days, or 12 weeks from the 90 day rows. */
const TOOL_DAYS = { grains: ["total", "week"], windows: { days: [28, 90], weeks: [12] } } as const;
/** A tool's month rows for a level: as of the end of each of the last 3, 6 or 12 whole months, one figure or a chart. */
const TOOL_MONTHS = { months: [3, 6, 12], grains: ["total", "month"] } as const;
/** Typed only: nothing here reads it, and YouGrow never works it out. */
const typedOnly = (key: MeasureKey, over: Pick<MeasureEntry, "kind" | "unit" | "noun"> & Partial<MeasureEntry>): MeasureEntry => ({
  key,
  scope: "brand",
  grains: ["total"],
  windows: null,
  from: [TYPED],
  needs: [],
  ...over,
});

export const MEASURES: readonly MeasureEntry[] = [
  {
    key: "waitlistSignups",
    scope: "brand",
    kind: "flow",
    grains: ["total", "week", "month"],
    windows: { weeks: [4, 8, 12], months: [3, 6, 12] },
    unit: "count",
    noun: "sign-ups",
    nouns: SIGNUP_NOUNS,
    from: [own({ kind: "signups" })],
    needs: [],
  },
  {
    key: "signupGrowth",
    scope: "brand",
    kind: "flow",
    grains: ["total"],
    windows: { weeks: [4, 8, 12] },
    unit: "change",
    noun: "sign-ups",
    nouns: SIGNUP_NOUNS,
    from: [own({ kind: "signups" })],
    needs: [],
  },
  { key: "launchSignups", scope: "launch", kind: "level", ...NOW_ONLY, unit: "count", noun: "people", nouns: PEOPLE_NOUNS, from: [own({ kind: "launch" })], needs: ["oneView"] },
  { key: "waitlistPeople", scope: "brand", kind: "level", ...NOW_ONLY, unit: "count", noun: "people", nouns: PEOPLE_NOUNS, from: [own({ kind: "tag", tag: "launch:any" })], needs: ["oneView"] },
  {
    key: "reachablePeople",
    scope: "brand",
    kind: "level",
    ...NOW_ONLY,
    unit: "count",
    noun: "people",
    nouns: PEOPLE_NOUNS,
    from: [own({ kind: "tag", tag: "launch:any", canEmail: true })],
    needs: ["oneView"],
  },
  { key: "siteSignups", scope: "brand", kind: "level", ...NOW_ONLY, unit: "count", noun: "people", nouns: PEOPLE_NOUNS, from: [own({ kind: "tag", tag: "via:site" })], needs: ["oneView"] },
  { key: "activeProductUsers", scope: "product", kind: "level", ...NOW_ONLY, unit: "count", noun: "people", nouns: USER_NOUNS, from: [own({ kind: "product", tag: "active" })], needs: ["oneView"] },
  // Everyone ever signed up to a product, active or not: people, never users, which says they use it.
  { key: "productUsers", scope: "product", kind: "level", ...NOW_ONLY, unit: "count", noun: "people", nouns: PEOPLE_NOUNS, from: [own({ kind: "product", tag: "product" })], needs: ["oneView"] },
  { key: "activationRate", scope: "product", kind: "level", ...NOW_ONLY, unit: "share", noun: "people", nouns: USER_NOUNS, from: [own({ kind: "product", tag: "activated" })], needs: ["oneView"] },
  { key: "inviteSignupRate", scope: "brand", kind: "level", ...NOW_ONLY, unit: "share", noun: "people", nouns: PEOPLE_NOUNS, from: [own({ kind: "invites" })], needs: ["invites"] },
  { key: "ga4Sessions", scope: "site", kind: "flow", ...TOOL_DAYS, unit: "count", noun: "visits", nouns: ["visit", "sessions", "session"], from: [byDay("signals.traffic", "ga4Sessions")], needs: ["connectors"] },
  // Cloudflare keeps visits by people for about 31 days, so 28 days only, and it is a whole site estimate.
  { key: "cfVisits", scope: "site", kind: "flow", grains: ["total"], windows: { days: [28] }, unit: "count", noun: "visits", nouns: ["visit"], from: [byDay("signals.bots", "cfVisits", true)], needs: ["connectors"] },
  { key: "searchClicks", scope: "site", kind: "flow", ...TOOL_DAYS, unit: "count", noun: "clicks", nouns: ["click"], from: [byDay("signals.search", "searchClicks")], needs: ["connectors"] },
  { key: "ga4KeyEvents", scope: "site", kind: "flow", ...TOOL_DAYS, unit: "count", noun: "key actions", nouns: ["key action", "actions", "action"], from: [byDay("signals.traffic", "ga4KeyEvents")], needs: ["connectors"] },
  // As of now from a tool's days; with month rows on, as of each whole month's end too (a chart by month).
  { key: "mrr", scope: "brand", kind: "level", ...NOW_ONLY, unit: "money", noun: null, from: [byDay("signals.revenue", "mrr"), TYPED], needs: ["connectors"], byMonth: TOOL_MONTHS },
  // A daily read reaches 93 days, so 3 whole months; with month rows on, 6 and 12 too. Older months are typed.
  {
    key: "monthlyRevenue",
    scope: "brand",
    kind: "flow",
    grains: ["total", "month"],
    windows: { months: [3] },
    unit: "money",
    noun: null,
    from: [byDay("signals.revenue", "monthlyRevenue"), TYPED],
    needs: ["connectors"],
    byMonth: { months: [6, 12], grains: ["total", "month"] },
  },
  {
    key: "payingCustomers",
    scope: "brand",
    kind: "level",
    ...NOW_ONLY,
    unit: "count",
    noun: "customers",
    nouns: ["customer"],
    from: [byDay("signals.revenue", "payingCustomers"), TYPED],
    needs: ["connectors"],
    byMonth: TOOL_MONTHS,
  },
  // A tool's own annual figure, or typed: never worked out from a month's.
  { key: "arr", scope: "brand", kind: "level", ...NOW_ONLY, unit: "money", noun: null, from: [byDay("signals.revenue", "arr"), TYPED], needs: ["connectors"], byMonth: TOOL_MONTHS },
  // One figure each, for the last finished month: one month's churn jumps about, so neither is a chart.
  { key: "customerChurn", scope: "brand", kind: "level", ...NOW_ONLY, unit: "share", noun: "customers", nouns: ["customer"], from: [byMonth("signals.revenue", "customerChurn")], needs: ["connectors", "months"], base: "payingCustomers" },
  { key: "netRevenueRetention", scope: "brand", kind: "level", ...NOW_ONLY, unit: "share", noun: null, nouns: ["customers", "customer"], from: [byMonth("signals.revenue", "netRevenueRetention")], needs: ["connectors", "months"] },
  typedOnly("retainedShare", { kind: "level", unit: "share", noun: "people", nouns: ["person", "customers", "customer"] }),
  typedOnly("grossMargin", { kind: "level", unit: "share", noun: null }),
  typedOnly("netBurn", { kind: "flow", unit: "money", noun: null }),
  typedOnly("runwayMonths", { kind: "level", unit: "count", noun: "months", nouns: ["month"] }),
  typedOnly("netProfit12m", { kind: "flow", unit: "money", noun: null }),
  typedOnly("debtRepayments", { kind: "flow", unit: "money", noun: null }),
  typedOnly("cashFlowForecast", { kind: "level", unit: "money", noun: null, grains: ["month"] }),
  typedOnly("salesForecast", { kind: "flow", unit: "money", noun: null, grains: ["month"] }),
];

const BY_KEY = new Map<string, MeasureEntry>(MEASURES.map((m) => [m.key, m]));

export function isMeasureKey(key: unknown): key is MeasureKey {
  return typeof key === "string" && BY_KEY.has(key);
}

/** A measure's entry. */
export function measureOf(key: MeasureKey): MeasureEntry {
  return BY_KEY.get(key)!;
}

/**
 * The grains and windows a number can be read over on this copy: with a tool's month rows on
 * (CONNECTOR_MONTHS_ENABLED, which the caller passes, as this file is pure), its byMonth months and
 * grains are added to its own. Its own windows still give every default.
 */
export function readsOf(e: MeasureEntry, monthRows: boolean): Pick<MeasureEntry, "grains" | "windows"> {
  if (!monthRows || !e.byMonth) return { grains: e.grains, windows: e.windows };
  const extra = e.byMonth;
  const months = [...new Set([...(e.windows?.months ?? []), ...extra.months])].sort((a, b) => a - b);
  return { grains: MEASURE_GRAINS.filter((g) => e.grains.includes(g) || extra.grains.includes(g)), windows: { ...(e.windows ?? {}), months } };
}

/**
 * The windows a read at one grain may name on this copy: readsOf's, except that a level stands as
 * of a day, so its months come only as a chart month by month. One figure over months would be one
 * month's end called a total, so at any other grain a level keeps no months.
 */
export function windowsAt(e: MeasureEntry, monthRows: boolean, grain: MeasureGrain): MeasureEntry["windows"] {
  const { windows } = readsOf(e, monthRows);
  if (e.kind !== "level" || grain === "month" || !windows?.months) return windows;
  const { months: _months, ...rest } = windows;
  return Object.keys(rest).length ? rest : null;
}

/** Its connected way in, when it has one. */
export function connectedSource(e: MeasureEntry): OutcomeSource | null {
  for (const f of e.from) if ("connected" in f) return f.connected;
  return null;
}

/** Whether only a whole month has it (a month's churn): read from a tool's months, for its last finished one. */
export const monthOnly = (e: MeasureEntry): boolean => connectedSource(e)?.by === "month";

/** Its own way in, when it has one. */
export function ownSource(e: MeasureEntry): OwnSource | null {
  for (const f of e.from) if ("own" in f) return f.own;
  return null;
}

/** Whether a person can type it. */
export const canType = (e: MeasureEntry): boolean => e.from.some((f) => "typed" in f);

/** Typed only: nothing in YouGrow reads it. */
export const typedOnlyMeasure = (e: MeasureEntry): boolean => e.from.every((f) => "typed" in f);

// ----- Size and trend, for the model and the checks ---------------------------------------------

/** A base this small makes a percent or a trend say more than it holds. */
export const SMALL_BASE = 10;

export type Band = "under_10" | "tens" | "hundreds" | "thousands";
export type Trend = "rising" | "falling" | "flat" | "too_few";

/** How big a figure is, for the model and the checks: never the figure itself. */
export function bandOf(value: number | null | undefined): Band | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const v = Math.abs(value);
  if (v < 10) return "under_10";
  if (v < 100) return "tens";
  if (v < 1000) return "hundreds";
  return "thousands";
}

/**
 * Whether a run of counts rises, falls or holds: the second half against the first, past 10% either
 * way. Too few when the first half is under 10, or there are fewer than 2 points. With an odd count
 * the middle point sits in neither half.
 */
export function trendOf(values: readonly number[]): Trend {
  const half = Math.floor(values.length / 2);
  if (half < 1) return "too_few";
  const sum = (xs: readonly number[]) => xs.reduce((n, x) => n + x, 0);
  const first = sum(values.slice(0, half));
  const second = sum(values.slice(values.length - half));
  if (first < SMALL_BASE) return "too_few";
  const change = (second - first) / first;
  if (change > 0.1) return "rising";
  if (change < -0.1) return "falling";
  return "flat";
}
