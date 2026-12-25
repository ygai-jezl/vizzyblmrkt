import type { TenantContext } from "@/lib/tenant/types";
import type { WeekPoint } from "@/lib/insights/overview";
import {
  availableMeasures,
  launchPeople,
  liveProducts,
  measureReader,
  readMeasure,
  signupWeeks,
  type AvailableMeasure,
  type LaunchCount,
  type MeasureDeps,
  type MeasureGap,
  type MeasureReader,
  type MeasureValue,
} from "@/lib/metrics/measureReader";
import { measureOf, monthOnly, ownSource, type MeasureEntry, type MeasureKey } from "@/lib/metrics/measures";
import { SMALL_BASE, bandOf, trendOf, type Band, type Trend } from "./claims";
import { kindOf, menuOf, resolveEvidence, type BusinessKind, type EvidenceResult, type MenuLine } from "./evidence";
import { allowedCurrencies, deckCurrencies, isCurrency } from "./currencies";
import { isConnectorMonthsEnabled, isConnectorsEnabled } from "@/lib/connectors/flags";
import { isRaiseMoreCurrenciesEnabled, isRaiseNumbersEnabled } from "./flags";
import { asOfWords, dayWords, formatValue, lastFullMonth, monthLabel, monthOfLabel, monthWords, periodWordsFor, typedPeriodWords } from "./text";
import { MONTH_AMOUNTS, RAISE_DOC_LIMITS as L, isServerMeaning, newId, type Currency, type MetricBlock, type OutlineId, type Slide } from "./types";
import { blockName, measurePeriodWords } from "./numberWords";
import { isEnglishDeck } from "./language";
import { BLOCK_NAME, BLOCK_SHORT, CHANGE_WARNINGS, MISSING_WORDS, MONEY_WORDS, MONTH_NUMBER_WORDS } from "./words";

export { blockName, heldWords, measurePeriodWords } from "./numberWords";

/**
 * Metric blocks: the numbers on a slide. The server fills YouGrow's own numbers by meaning key
 * (src/lib/metrics/meanings.ts), each with where it came from and when, so a figure is never the
 * model's or a guess. Sign-ups come from loadWeeklySignups, the same windows Insights and Vizzy's
 * get_insights_summary read, with removed sign-ups left out as the invite funnel leaves them out (so
 * a deck can show fewer than Insights). Growth needs at least 10 sign-ups in the first half, since a
 * tiny base makes a big percent. People on a launch count one launch's list as of now
 * (AUDIENCE_ONE_VIEW_ENABLED), never everyone in People, which can hold investors and partners. No
 * data gives a value of null and a Needs callout, never 0. A number a person types is a typed block,
 * stamped with who typed it and when. Every read goes through the measure reader
 * (src/lib/metrics/measureReader.ts), so one draft, save or refresh reads each source once.
 *
 * With RAISE_NUMBERS_ENABLED every number in the measure registry fills the same way, with its
 * noun, its scope and its period; a tool's number keeps the connection it came from, and a refresh
 * reads that one again or keeps the figure. When that connection is gone or no longer shared, the
 * refresh reads the tool that gives the number now, and says so. Off, a block for a number outside
 * S1's three stays frozen as it was saved, and a typed amount with no currency is pounds, as in S1.
 */

/** A server block a slide asks for. */
export interface BlockRequest {
  id?: string;
  meaning: MeasureKey;
  grain: "total" | "week" | "month";
  weeks?: 4 | 8 | 12;
  months?: 3 | 6 | 12;
  days?: 28 | 90;
  launchId?: string;
  productId?: string;
  connectionId?: string;
  /**
   * The number's name in the deck's language, from the model or kept from the block it fills again
   * (RAISE_DECK_LANGUAGES_ENABLED). Read only for a deck in another language: English names come
   * from BLOCK_NAME, as always.
   */
  name?: string;
}

/** One of S1's three numbers, asked for as S1 asked: filled exactly as S1 filled it, switch or not. */
const isS1 = (r: Pick<BlockRequest, "meaning" | "grain" | "months" | "days">) => isServerMeaning(r.meaning) && r.grain !== "month" && r.months === undefined && r.days === undefined;

export type { LaunchCount } from "@/lib/metrics/measureReader";
export { launchCounts } from "@/lib/metrics/measureReader";

/** The deck's reads: the measure reader's, so tests' `weekly` and `launches` stand ins keep working. */
export type MetricDeps = MeasureDeps;

/** The reads one draft, save or refresh shares: each made at most once. */
export interface MetricReader {
  now: Date;
  /** The measure reader underneath, for every number in the registry. */
  measures: MeasureReader;
  weekly(): Promise<WeekPoint[]>;
  launches(): Promise<LaunchCount[] | null>;
}

/**
 * The tool each number shown comes from, by number, for MeasureDeps.prefer: a number already on a
 * deck keeps its tool, so another figure of it never comes from one that counts it its own way. Pure.
 */
export function toolsOf(blocks: Iterable<Pick<MetricBlock, "meaning" | "connectionId">>): NonNullable<MeasureDeps["prefer"]> {
  const out: NonNullable<MeasureDeps["prefer"]> = {};
  for (const b of blocks) if (b.meaning !== "typed" && b.connectionId) out[b.meaning] ??= b.connectionId;
  return out;
}

/** The same for every slide of a deck. Pure. */
export const deckTools = (slides: readonly Slide[]) => toolsOf(slides.flatMap((s) => s.blocks));

/** A thin wrapper over measureReader: the S1 deck code reads its weeks and launches through it. */
export function metricReader(ctx: TenantContext, deps: MetricDeps = {}): MetricReader {
  const measures = measureReader(ctx, deps);
  return { now: measures.now, measures, weekly: () => signupWeeks(measures), launches: () => launchPeople(measures) };
}

const sum = (pts: WeekPoint[]): number | null => (pts.length && pts.every((p) => p.signups !== null) ? pts.reduce((n, p) => n + (p.signups ?? 0), 0) : null);

function compact<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

export interface Filled {
  block: MetricBlock;
  /** What the slide still needs when there was no number: the Needs callout's words. */
  need: string | null;
  warning?: string;
  /** No figure only because the months asked for need a tool's month rows, which are off (CONNECTOR_MONTHS_ENABLED). */
  monthsOff?: true;
  /** A number only a whole month has that its tool, read just now, gave none of: why, in words, before what happens to it. */
  why?: string;
  /** Why there is no figure, as the reader says it. */
  gap?: MeasureGap;
}

/**
 * How a fill may show money: `held`, the currencies the deck or update already holds, which it keeps
 * with RAISE_MORE_CURRENCIES_ENABLED off. `language`, the deck's (language.ts): left out or English,
 * the block is filled exactly as before; another language gets its figure, period and chart labels
 * from Intl and its name from the request (empty when it has none: never an English name).
 */
export interface FillOptions {
  held?: Iterable<Currency>;
  language?: string;
}

/** A block's name: BLOCK_NAME's in English, else the name the request carries in the deck's language. */
const nameFor = (english: string, req: Pick<BlockRequest, "name">, lang: string | undefined) =>
  (isEnglishDeck(lang) ? english : (req.name ?? "").replace(/\s+/g, " ").trim()).slice(0, 80);

/** Fill one server block from the brand's own data or a tool it shares, as of the reader's moment. */
export async function fillBlock(reader: MetricReader, req: BlockRequest, opts: FillOptions = {}): Promise<Filled> {
  return isS1(req) ? fillS1(reader, req, opts.language) : fillMeasure(reader, req, opts);
}

async function fillS1(reader: MetricReader, req: BlockRequest, lang?: string): Promise<Filled> {
  const now = reader.now;
  const asOf = now.toISOString();
  const id = req.id ?? newId("mb");
  const base = { id, meaning: req.meaning, grain: req.grain, asOf } as const;

  if (req.meaning === "waitlistSignups" || req.meaning === "signupGrowth") {
    const weeks = req.weeks ?? 12;
    const pts = (await reader.weekly()).slice(-weeks);
    const periodWords = periodWordsFor(weeks, asOf, now, lang);
    if (req.meaning === "waitlistSignups") {
      const total = pts.length === weeks ? sum(pts) : null;
      const value = total && total > 0 ? total : null;
      const block: MetricBlock = compact({
        ...base,
        weeks,
        name: nameFor(req.grain === "week" ? BLOCK_NAME.waitlistWeekly : BLOCK_NAME.waitlistSignups, req, lang),
        value,
        unit: "count" as const,
        series: value !== null && req.grain === "week" ? pts.map((p) => ({ label: dayWords(p.start, now, lang).slice(0, 24), start: p.start, value: p.signups ?? 0 })) : undefined,
        display: value === null ? "" : formatValue({ value, unit: "count" }, lang),
        periodWords,
        source: { kind: "insights" as const },
      });
      return { block, need: value === null ? MISSING_WORDS.demand : null };
    }
    const half = Math.floor(weeks / 2);
    const first = pts.length === weeks ? sum(pts.slice(0, half)) : null;
    const second = pts.length === weeks ? sum(pts.slice(half)) : null;
    const value = first !== null && first >= SMALL_BASE && second !== null ? Math.round(((second - first) / first) * 100) : null;
    const block: MetricBlock = compact({
      ...base,
      grain: "total" as const,
      weeks,
      name: nameFor(BLOCK_NAME.signupGrowth, req, lang),
      value,
      unit: "percent" as const,
      display: value === null ? "" : formatValue({ value, unit: "percent" }, lang),
      periodWords,
      source: { kind: "insights" as const },
    });
    return { block, need: value === null ? MISSING_WORDS.demand : null };
  }

  // launchSignups: one launch's people, only with the one People list.
  const launches = await reader.launches();
  const launch = launches?.find((l) => l.id === req.launchId) ?? null;
  const value = launch && launch.count > 0 ? launch.count : null;
  const block: MetricBlock = compact({
    ...base,
    grain: "total" as const,
    launchId: req.launchId ? req.launchId.slice(0, 64) : undefined,
    name: nameFor(launch ? BLOCK_NAME.launchSignups(launch.name).slice(0, 80) : BLOCK_NAME.launchSignups("a launch"), req, lang),
    value,
    unit: "count" as const,
    display: value === null ? "" : formatValue({ value, unit: "count" }, lang),
    periodWords: asOfWords(asOf, now, lang),
    source: { kind: "audience" as const },
  });
  const warning = launches === null ? "People on a launch needs the one People list, which is off here." : !launch ? "That launch wasn't found." : undefined;
  return { block, need: value === null ? MISSING_WORDS.demand : null, ...(warning ? { warning } : {}) };
}

/** Where a filled number came from, for its label. */
function sourceOf(e: MeasureEntry, v: MeasureValue): MetricBlock["source"] {
  if (v.source.kind === "connected") return { kind: "connected", connector: v.source.connector.slice(0, 60) };
  const own = ownSource(e)?.kind;
  if (own === "product") return { kind: "product" };
  return { kind: own === "signups" || own === undefined ? "insights" : "audience" };
}

/** Why a number only a whole month has (churn, net revenue retention) has no figure, when its tool was read; else null. */
function monthWhy(e: MeasureEntry, v: MeasureValue): string | null {
  if (v.value !== null || v.source.kind !== "connected" || !monthOnly(e)) return null;
  const month = v.period ? monthWords(v.period.to) : "";
  if (v.why === "small_base") return MONTH_NUMBER_WORDS.tooFew(blockName(e.key, "total"), SMALL_BASE, month, v.base ?? 0);
  if (v.why !== "nothing") return null;
  if (e.key === "netRevenueRetention") return MONTH_NUMBER_WORDS.noneOrFewYearAgo(v.source.connector, BLOCK_SHORT[e.key], month, SMALL_BASE);
  return MONTH_NUMBER_WORDS.none(v.source.connector, BLOCK_SHORT[e.key], month);
}

/** Any registry number, from the measure reader: its figure, noun, scope, period and source. */
async function fillMeasure(reader: MetricReader, req: BlockRequest, opts: FillOptions): Promise<Filled> {
  const now = reader.now;
  const lang = opts.language;
  const e = measureOf(req.meaning);
  const v = await readMeasure(reader.measures, {
    key: req.meaning,
    grain: req.grain,
    weeks: req.weeks,
    months: req.months,
    days: req.days,
    launchId: req.launchId,
    productId: req.productId,
    connectionId: req.connectionId,
  });
  const unit = e.unit === "change" ? ("percent" as const) : e.unit;
  // Money keeps the currency its tool gave it in, never converted; a deck shows only the currencies
  // offered (or already held), so another is no figure.
  const shown = allowedCurrencies(opts.held);
  const currency = unit === "money" && isCurrency(v.currency) && shown.includes(v.currency) ? v.currency : undefined;
  const otherCurrency = unit === "money" && v.value !== null && !currency;
  const value = otherCurrency ? null : v.value;
  const series =
    value !== null && req.grain !== "total" && v.series?.length
      ? v.series.slice(-L.series).map((p) => ({ label: (v.months !== undefined ? monthLabel(p.start, now, lang) : dayWords(p.start, now, lang)).slice(0, 24), start: p.start, value: p.value }))
      : undefined;
  const subject = v.subject;
  const block: MetricBlock = compact({
    id: req.id ?? newId("mb"),
    meaning: req.meaning,
    // A chart with nothing to draw yet stays a chart, so a later refresh draws it.
    grain: series || value === null ? req.grain : ("total" as const),
    weeks: v.weeks,
    months: v.months,
    days: v.days,
    launchId: e.scope === "launch" ? (subject?.id ?? req.launchId)?.slice(0, 64) : undefined,
    productId: e.scope === "product" ? (subject?.id ?? req.productId)?.slice(0, 64) : undefined,
    connectionId: v.source.kind === "connected" ? v.source.connectionId : req.connectionId,
    name: nameFor(blockName(req.meaning, req.grain, subject?.name), req, lang),
    noun: e.noun ?? undefined,
    value,
    unit,
    currency,
    series,
    // Cloudflare's visits are an estimate: English says so in its period words, another language with ≈.
    display: value === null ? "" : `${req.meaning === "cfVisits" && !isEnglishDeck(lang) ? "≈ " : ""}${formatValue({ value, unit, currency }, lang)}`,
    periodWords: measurePeriodWords(e, v, now, lang).slice(0, 80),
    source: sourceOf(e, v),
    asOf: now.toISOString(),
  });
  const tool = v.source.kind === "connected" ? v.source.connector : "";
  // The tool's one currency isn't one decks show, whether or not its amounts could be read in it.
  const inAnother = otherCurrency || (v.why === "currency" && v.currency !== undefined);
  const why = monthWhy(e, v);
  const warning =
    v.why === "not_found" && e.scope === "launch"
      ? "That launch wasn't found."
      : v.why === "not_found" && e.scope === "product"
        ? "That product wasn't found."
        : inAnother && tool
          ? isRaiseMoreCurrenciesEnabled()
            ? MONEY_WORDS.otherCurrencyOf(tool, BLOCK_SHORT[req.meaning], v.currency ?? "", shown)
            : MONEY_WORDS.otherCurrency(tool, BLOCK_SHORT[req.meaning], v.currency ?? "")
          : v.why === "currency" && tool
            ? MONEY_WORDS.noCurrency(tool, BLOCK_SHORT[req.meaning])
            : why
              ? MONTH_NUMBER_WORDS.leftOut(why)
              : v.failedTool
                ? CHANGE_WARNINGS.noFigure(v.failedTool, BLOCK_SHORT[req.meaning])
                : undefined;
  // Whole months past a daily read, and a number only a month has, are read only from month rows: with
  // those off, that is the one reason.
  const needsMonths = (v.why === "window" && req.months !== undefined && e.byMonth !== undefined) || (v.why === "off" && monthOnly(e));
  const monthsOff = value === null && needsMonths && isConnectorsEnabled() && !isConnectorMonthsEnabled();
  return {
    block,
    need: value === null ? (isServerMeaning(req.meaning) ? MISSING_WORDS.demand : BLOCK_SHORT[req.meaning]) : null,
    ...(warning ? { warning } : {}),
    ...(monthsOff ? { monthsOff } : {}),
    ...(why ? { why } : {}),
    ...(value === null && v.why ? { gap: v.why } : {}),
  };
}

/**
 * Fill a number again from the tool it came from. When that connection is gone, or is no longer
 * shared with the team and Vizzy, the tool that gives the number now fills it instead, if it has a
 * figure; a tool that couldn't be read just now is never swapped for another.
 */
export async function fillAgain(reader: MetricReader, req: BlockRequest, opts: FillOptions = {}): Promise<Filled> {
  const own = await fillBlock(reader, req, opts);
  if (own.block.value !== null || !req.connectionId || (own.gap !== "not_found" && own.gap !== "not_shared")) return own;
  const { connectionId: _gone, ...open } = req;
  const now = await fillBlock(reader, open, opts);
  return now.block.value !== null ? now : own;
}

/** The tools a number moved between when it was filled again (fillAgain), else null. Pure. */
export function movedTools(before: MetricBlock, after: MetricBlock): { from: string; to: string } | null {
  if (before.value === null || after.value === null || before.source.kind !== "connected" || after.source.kind !== "connected") return null;
  const [from, to] = [before.source.connector ?? "", after.source.connector ?? ""];
  return from && to && from !== to ? { from, to } : null;
}

const isS1Block = (b: MetricBlock) => b.meaning !== "typed" && isS1({ meaning: b.meaning, grain: b.grain, months: b.months, days: b.days });

/**
 * What a server block asked for, to fill it again. Off, a number outside S1's three is never filled
 * again: it stays frozen as it was saved.
 */
export function requestOf(b: MetricBlock, lang?: string): BlockRequest | null {
  // A deck in another language keeps the name the model wrote; English names come from BLOCK_NAME.
  const name = isEnglishDeck(lang) ? undefined : b.name;
  if (b.meaning === "typed") return null;
  // The block's own name goes with it, so a deck in another language keeps the name it was given.
  if (isS1Block(b)) return compact({ id: b.id, meaning: b.meaning, grain: b.grain === "week" ? "week" : "total", weeks: b.weeks, launchId: b.launchId, name }) as BlockRequest;
  if (!isRaiseNumbersEnabled()) return null;
  return compact({ id: b.id, meaning: b.meaning, grain: b.grain, weeks: b.weeks, months: b.months, days: b.days, launchId: b.launchId, productId: b.productId, connectionId: b.connectionId, name }) as BlockRequest;
}

/** Whether a stored block is the one this request asks for (so a save keeps its frozen value). */
export function sameRequest(b: MetricBlock, req: BlockRequest): boolean {
  if (b.meaning === "typed" || b.meaning !== req.meaning) return false;
  if (isS1Block(b) !== isS1(req)) return false;
  if (isS1Block(b)) {
    const grain = b.grain === "week" ? "week" : "total";
    const weeks = (m: string, w?: number) => (m === "launchSignups" ? undefined : (w ?? 12));
    return grain === req.grain && weeks(b.meaning, b.weeks) === weeks(req.meaning, req.weeks) && (b.launchId ?? "") === (req.launchId ?? "");
  }
  // A window or connection the request leaves out is the one the block was filled with.
  const asked = <T>(stored: T | undefined, want: T | undefined) => want === undefined || stored === want;
  return (
    b.grain === req.grain &&
    asked(b.weeks, req.weeks) &&
    asked(b.months, req.months) &&
    asked(b.days, req.days) &&
    asked(b.connectionId, req.connectionId) &&
    (b.launchId ?? "") === (req.launchId ?? "") &&
    (b.productId ?? "") === (req.productId ?? "")
  );
}

/** A number a person typed, or said in chat (`saidInChat`, with their words in `quote`). */
export interface TypedInput {
  id?: string;
  name: string;
  value: number;
  unit: MetricBlock["unit"];
  currency?: MetricBlock["currency"];
  per?: "month" | "year" | null;
  series?: Array<{ label: string; value: number }>;
  grain?: "week" | "month";
  from?: string;
  /** Which registry number it is (TYPED_ABOUT): MRR, sales by month, net burn. */
  about?: MeasureKey;
  /** The month it is for ("2026-10"); for profit, the last of its 12 months. */
  period?: string;
  /** "We have no loans": loan repayments only, shown as None. */
  none?: boolean;
}

/** The currency a deck's amounts are in: its last money block's. Null when it has none. */
export function deckCurrency(slides: readonly Slide[]): MetricBlock["currency"] | null {
  for (const s of [...slides].reverse()) for (const b of [...s.blocks].reverse()) if (b.unit === "money" && b.currency) return b.currency;
  return null;
}

/** The unit a typed number takes when it says what it is: its registry unit, or null when any will do. */
export function aboutUnit(about: MeasureKey): MetricBlock["unit"] | null {
  const u = measureOf(about).unit;
  return u === "change" ? null : u;
}

export { lastFullMonth };

/** A typed number's none: only loan repayments can be none. */
const isNone = (input: Pick<TypedInput, "none" | "about">) => input.none === true && input.about === "debtRepayments";

const clip = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const bounded = (v: number) => Math.max(-L.maxValue, Math.min(L.maxValue, v));

/** A typed number's name: the person's words, or "Number" in English and nothing in another language. */
const typedName = (name: string | undefined, lang?: string) => clip(name, L.typedName) || (isEnglishDeck(lang) ? "Number" : "");

export function typedBlock(
  input: TypedInput,
  by: { typedBy: string; saidInChat?: boolean; quote?: string },
  now: Date,
  /** The deck's language (FillOptions.language). */
  lang?: string,
): MetricBlock {
  const series = (input.series ?? []).slice(0, L.series).map((p) => ({ label: clip(p.label, 24), value: bounded(p.value) }));
  const none = isNone(input);
  const value = none ? 0 : bounded(input.value);
  // The caller works out the currency (the deck's, or asks); pounds only for an S1 caller.
  const currency = input.unit === "money" && !none ? (input.currency ?? "GBP") : undefined;
  const per = input.per ?? null;
  const from = clip(input.from, L.typedFrom);
  const about = input.about ? measureOf(input.about) : null;
  // RAISE_NUMBERS_ENABLED: an amount that is a month's, typed with no month, is for the last full one,
  // so the day it was typed never reads as its month.
  // A run of months is for its last label's month ("Jun 2026"), never the last full month by default.
  const period =
    input.period ??
    (series.length
      ? (monthOfLabel(series[series.length - 1]!.label) ?? undefined)
      : isRaiseNumbersEnabled() && !none && input.about && MONTH_AMOUNTS.has(input.about)
        ? lastFullMonth(now)
        : undefined);
  return compact({
    id: input.id ?? newId("mb"),
    meaning: "typed" as const,
    grain: series.length ? (input.grain ?? "month") : ("total" as const),
    name: typedName(input.name, lang),
    noun: about?.noun ?? undefined,
    about: about?.key,
    period,
    none: none ? (true as const) : undefined,
    value,
    unit: input.unit,
    currency,
    per,
    series: series.length ? series : undefined,
    display: formatValue({ value, unit: input.unit, currency, per, ...(none ? { none: true as const } : {}) }, lang),
    periodWords: period ? typedPeriodWords(period, input.about === "netProfit12m", lang) : undefined,
    source: compact({
      kind: "typed" as const,
      from: from || undefined,
      typedBy: by.typedBy.slice(0, 128),
      saidInChat: by.saidInChat ? true : undefined,
      quote: by.quote ? clip(by.quote, L.quote) : undefined,
    }),
    asOf: now.toISOString(),
  });
}

/** Whether a typed block says the same as this input (so a save keeps its stamps). */
export function sameTyped(b: MetricBlock, input: TypedInput, lang?: string): boolean {
  if (b.meaning !== "typed") return false;
  const series = (input.series ?? []).map((p) => `${clip(p.label, 24)}=${p.value}`).join("|");
  const stored = (b.series ?? []).map((p) => `${p.label}=${p.value}`).join("|");
  return (
    b.name === typedName(input.name, lang) &&
    b.value === input.value &&
    b.unit === input.unit &&
    (b.currency ?? null) === (input.unit === "money" && !isNone(input) ? (input.currency ?? "GBP") : null) &&
    (b.per ?? null) === (input.per ?? null) &&
    (b.about ?? null) === (input.about ?? null) &&
    (b.period ?? null) === (input.period ?? null) &&
    Boolean(b.none) === isNone(input) &&
    (b.source.from ?? "") === clip(input.from, L.typedFrom) &&
    stored === series
  );
}

/**
 * What the Insert a number dialog and the prompt may offer: which meanings have data, and for the
 * prompt how big each is and which way sign-ups go (claims.ts), never their values.
 */
export interface NumberOptions {
  waitlist: { weeks: number; hasData: boolean; band?: Band | null; trend?: Trend };
  growth: { hasData: boolean };
  /** Launches with people on them; null while the one People list is off. */
  launches: Array<{ id: string; name: string; band?: Band | null }> | null;
}

export async function numberOptions(reader: MetricReader): Promise<NumberOptions> {
  const pts = (await reader.weekly()).slice(-12);
  const total = pts.length === 12 ? sum(pts) : null;
  const first = pts.length === 12 ? sum(pts.slice(0, 6)) : null;
  const launches = await reader.launches();
  const hasData = Boolean(total && total > 0);
  return {
    waitlist: { weeks: 12, hasData, ...(hasData ? { band: bandOf(total), trend: trendOf(pts.map((p) => p.signups ?? 0)) } : {}) },
    growth: { hasData: first !== null && first >= SMALL_BASE },
    launches: launches ? launches.filter((l) => l.count > 0).map((l) => ({ id: l.id, name: l.name, band: bandOf(l.count) })) : null,
  };
}

/** The model's numbers (RAISE_NUMBERS_ENABLED): what this deck's readers look for, and what the brand holds of it. */
export interface NumberMenu {
  evidence: EvidenceResult;
  /** The numbers a draft may ask for, by N ref, slide by slide: at most 16. */
  lines: MenuLine[];
  /** Everything the brand holds or could, as read: the pick card's tools come from it. */
  measures: AvailableMeasure[];
}

/** The brand's kind of business: its profile's answer, else app with a live production product, else any. */
export async function businessKind(reader: MetricReader, run: string | null | undefined): Promise<BusinessKind> {
  if (run === "app" || run === "shop" || run === "service") return run;
  const products = await liveProducts(reader.measures);
  return kindOf({ run, liveProduct: Boolean(products?.length) });
}

/**
 * What this deck's readers look for and what the brand holds of it now (kept docs only for a tool,
 * so it never calls one), with the numbers a draft may ask for. `typed`: what the deck's typed
 * numbers say they are.
 */
export async function numberMenu(reader: MetricReader, ask: { outline: OutlineId; kind: BusinessKind; typed?: readonly MeasureKey[]; fresh?: boolean }): Promise<NumberMenu> {
  const measures = await availableMeasures(reader.measures, { fresh: ask.fresh });
  const evidence = resolveEvidence({ outline: ask.outline, kind: ask.kind, measures, typed: ask.typed });
  return { evidence, lines: menuOf(evidence), measures };
}

/** New deck: what each outline's readers look for, from one read of what the brand holds. */
export async function outlineMenus(reader: MetricReader, kind: BusinessKind, outlines: readonly OutlineId[], opts: { fresh?: boolean } = {}): Promise<{ measures: AvailableMeasure[]; evidence: EvidenceResult[] }> {
  const measures = await availableMeasures(reader.measures, { fresh: opts.fresh });
  return { measures, evidence: outlines.map((outline) => resolveEvidence({ outline, kind, measures })) };
}


/** What the deck's typed numbers say they are. */
export const typedAbouts = (slides: readonly Slide[]): MeasureKey[] => [...new Set(slides.flatMap((s) => s.blocks.flatMap((b) => (b.meaning === "typed" && b.about ? [b.about] : []))))];

export interface NumberChange {
  slideN: number;
  name: string;
  from: string;
  to: string;
}

/**
 * Every server block filled again as of now. Typed blocks are left as they are. `changed` lists the
 * blocks whose figure moved; with none, the caller saves no new version. A tool's number reads its
 * own connection again (another tool's only when that one is gone, which counts as a change); when
 * that can't be read it keeps its figure, with a warning (that month reads are off, when only they
 * could read it, or why the tool gave no figure for the month). One with no figure that still gets
 * none is no change, with the same reason. Each reason is said once, however many numbers it covers.
 */
export async function refreshBlocks(reader: MetricReader, slides: readonly Slide[], lang?: string): Promise<{ slides: Slide[]; changed: NumberChange[]; warnings: string[] }> {
  // A deck already in a currency keeps showing it, whatever is offered now.
  const held = deckCurrencies(slides);
  const changed: NumberChange[] = [];
  /** What the refresh says, in slide order: the words for one number and for several, and how many it is said for. */
  const said: Array<{ one: string; several: string; times: number }> = [];
  const say = (words: (many: boolean) => string) => {
    const one = words(false);
    const before = said.find((x) => x.one === one);
    if (before) before.times += 1;
    else said.push({ one, several: words(true), times: 1 });
  };
  const out: Slide[] = [];
  for (const [i, s] of slides.entries()) {
    const blocks: MetricBlock[] = [];
    for (const b of s.blocks) {
      const req = requestOf(b, lang);
      if (!req) {
        blocks.push(b);
        continue;
      }
      const { block, monthsOff, why, warning } = await fillAgain(reader, req, { held, language: lang });
      if (block.value === null && b.value === null) {
        blocks.push(b);
        if (warning) say(() => warning);
        continue;
      }
      if (block.value === null && b.value !== null && b.source.kind === "connected") {
        blocks.push(b);
        const day = dayWords(b.asOf, reader.now);
        const tool = b.source.connector || BLOCK_SHORT[b.meaning];
        say((many) => (monthsOff ? CHANGE_WARNINGS.keptMonthsOff(i + 1, day, many) : why ? CHANGE_WARNINGS.keptWhy(why, i + 1, day, many) : CHANGE_WARNINGS.keptFigure(tool, i + 1, day, many)));
        continue;
      }
      // A number only a whole month has is a new month's by now, even when it reads the same.
      const newMonth = block.value !== null && monthOnly(measureOf(req.meaning)) && block.periodWords !== b.periodWords;
      const moved = movedTools(b, block);
      if (moved) say(() => CHANGE_WARNINGS.movedTool(i + 1, BLOCK_SHORT[b.meaning], moved.to, moved.from));
      const same = !newMonth && !moved && block.value === b.value && block.display === b.display && JSON.stringify(block.series ?? []) === JSON.stringify(b.series ?? []);
      if (same) blocks.push(b);
      else {
        blocks.push(block);
        const figure = (x: MetricBlock) => `${x.display || "none"}${newMonth && x.value !== null && x.periodWords ? ` (${x.periodWords})` : ""}${moved ? ` from ${x.source.connector}` : ""}`;
        changed.push({ slideN: i + 1, name: BLOCK_SHORT[b.meaning], from: figure(b), to: figure(block) });
      }
    }
    out.push({ ...s, blocks });
  }
  return { slides: out, changed, warnings: said.map((x) => (x.times > 1 ? x.several : x.one)) };
}
