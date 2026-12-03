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
  type MeasureReader,
  type MeasureValue,
} from "@/lib/metrics/measureReader";
import { measureOf, ownSource, type MeasureEntry, type MeasureKey } from "@/lib/metrics/measures";
import { SMALL_BASE, bandOf, trendOf, type Band, type Trend } from "./claims";
import { kindOf, menuOf, resolveEvidence, type BusinessKind, type EvidenceResult, type MenuLine } from "./evidence";
import { isRaiseNumbersEnabled } from "./flags";
import { asOfWords, dayWords, daysWordsFor, formatNumber, formatValue, monthLabel, monthsWordsFor, periodWordsFor, typedPeriodWords } from "./text";
import { RAISE_DOC_LIMITS as L, isServerMeaning, newId, type MetricBlock, type OutlineId, type Slide } from "./types";
import { BASE_WHO, BLOCK_NAME, BLOCK_SHORT, CHANGE_WARNINGS, EVIDENCE_WORDS, MISSING_WORDS, PERIOD_WORDS } from "./words";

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
 * reads that one again or keeps the figure. Off, a block for a number outside S1's three stays
 * frozen as it was saved, and a typed amount with no currency is pounds, as in S1.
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
}

/** Fill one server block from the brand's own data or a tool it shares, as of the reader's moment. */
export async function fillBlock(reader: MetricReader, req: BlockRequest): Promise<Filled> {
  return isS1(req) ? fillS1(reader, req) : fillMeasure(reader, req);
}

async function fillS1(reader: MetricReader, req: BlockRequest): Promise<Filled> {
  const now = reader.now;
  const asOf = now.toISOString();
  const id = req.id ?? newId("mb");
  const base = { id, meaning: req.meaning, grain: req.grain, asOf } as const;

  if (req.meaning === "waitlistSignups" || req.meaning === "signupGrowth") {
    const weeks = req.weeks ?? 12;
    const pts = (await reader.weekly()).slice(-weeks);
    const periodWords = periodWordsFor(weeks, asOf, now);
    if (req.meaning === "waitlistSignups") {
      const total = pts.length === weeks ? sum(pts) : null;
      const value = total && total > 0 ? total : null;
      const block: MetricBlock = compact({
        ...base,
        weeks,
        name: req.grain === "week" ? BLOCK_NAME.waitlistWeekly : BLOCK_NAME.waitlistSignups,
        value,
        unit: "count" as const,
        series: value !== null && req.grain === "week" ? pts.map((p) => ({ label: dayWords(p.start, now), start: p.start, value: p.signups ?? 0 })) : undefined,
        display: value === null ? "" : formatValue({ value, unit: "count" }),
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
      name: BLOCK_NAME.signupGrowth,
      value,
      unit: "percent" as const,
      display: value === null ? "" : formatValue({ value, unit: "percent" }),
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
    name: launch ? BLOCK_NAME.launchSignups(launch.name).slice(0, 80) : BLOCK_NAME.launchSignups("a launch"),
    value,
    unit: "count" as const,
    display: value === null ? "" : formatValue({ value, unit: "count" }),
    periodWords: asOfWords(asOf, now),
    source: { kind: "audience" as const },
  });
  const warning = launches === null ? "People on a launch needs the one People list, which is off here." : !launch ? "That launch wasn't found." : undefined;
  return { block, need: value === null ? MISSING_WORDS.demand : null, ...(warning ? { warning } : {}) };
}

/** A number's name on its slide: a launch's or a product's carries its name. */
export function blockName(key: MeasureKey, grain: BlockRequest["grain"], subject?: string): string {
  if (key === "waitlistSignups") return grain === "week" ? BLOCK_NAME.waitlistWeekly : grain === "month" ? BLOCK_NAME.waitlistMonthly : BLOCK_NAME.waitlistSignups;
  if (key === "launchSignups") return BLOCK_NAME.launchSignups(subject ?? "a launch");
  if (key === "activeProductUsers" || key === "productUsers" || key === "activationRate") return BLOCK_NAME[key](subject ?? "your product");
  return BLOCK_NAME[key];
}

/** Where a filled number came from, for its label. */
function sourceOf(e: MeasureEntry, v: MeasureValue): MetricBlock["source"] {
  if (v.source.kind === "connected") return { kind: "connected", connector: v.source.connector.slice(0, 60) };
  const own = ownSource(e)?.kind;
  if (own === "product") return { kind: "product" };
  return { kind: own === "signups" || own === undefined ? "insights" : "audience" };
}

/**
 * "12 weeks to 26 Nov", "3 months to Oct 2026", "28 days to 24 Nov, Cloudflare estimate", "in the
 * last 14 days", "as of 26 Nov"; a share says what it is out of first: "of 312 people, as of 26 Nov".
 */
export function measurePeriodWords(e: MeasureEntry, v: MeasureValue, now: Date): string {
  const words = periodOnly(e, v, now);
  const who = BASE_WHO[e.key];
  return e.unit === "share" && v.value !== null && v.base !== undefined && who ? `${PERIOD_WORDS.ofBase(formatNumber(v.base), who)}, ${words}` : words;
}

function periodOnly(e: MeasureEntry, v: MeasureValue, now: Date): string {
  const to = v.period?.to;
  if (v.weeks !== undefined && to) return periodWordsFor(v.weeks, to, now);
  if (v.months !== undefined && to) return monthsWordsFor(v.months, to);
  if (v.days !== undefined && to) return e.key === "cfVisits" ? `${daysWordsFor(v.days, to, now)}, ${PERIOD_WORDS.estimate}` : daysWordsFor(v.days, to, now);
  if (e.key === "activeProductUsers" && v.clockDays) return PERIOD_WORDS.lastDays(v.clockDays);
  if (e.key === "productUsers") return PERIOD_WORDS.allTime;
  return asOfWords(to ?? v.asOf, now);
}

/** Any registry number, from the measure reader: its figure, noun, scope, period and source. */
async function fillMeasure(reader: MetricReader, req: BlockRequest): Promise<Filled> {
  const now = reader.now;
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
  const series =
    v.value !== null && req.grain !== "total" && v.series?.length
      ? v.series.slice(-L.series).map((p) => ({ label: (v.months !== undefined ? monthLabel(p.start, now) : dayWords(p.start, now)).slice(0, 24), start: p.start, value: p.value }))
      : undefined;
  const subject = v.subject;
  const block: MetricBlock = compact({
    id: req.id ?? newId("mb"),
    meaning: req.meaning,
    grain: series ? req.grain : ("total" as const),
    weeks: v.weeks,
    months: v.months,
    days: v.days,
    launchId: e.scope === "launch" ? (subject?.id ?? req.launchId)?.slice(0, 64) : undefined,
    productId: e.scope === "product" ? (subject?.id ?? req.productId)?.slice(0, 64) : undefined,
    connectionId: v.source.kind === "connected" ? v.source.connectionId : req.connectionId,
    name: blockName(req.meaning, req.grain, subject?.name).slice(0, 80),
    noun: e.noun ?? undefined,
    value: v.value,
    unit,
    series,
    display: v.value === null ? "" : formatValue({ value: v.value, unit }),
    periodWords: measurePeriodWords(e, v, now).slice(0, 80),
    source: sourceOf(e, v),
    asOf: now.toISOString(),
  });
  const warning = v.why === "not_found" && e.scope === "launch" ? "That launch wasn't found." : v.why === "not_found" && e.scope === "product" ? "That product wasn't found." : undefined;
  return { block, need: v.value === null ? (isServerMeaning(req.meaning) ? MISSING_WORDS.demand : BLOCK_SHORT[req.meaning]) : null, ...(warning ? { warning } : {}) };
}

const isS1Block = (b: MetricBlock) => b.meaning !== "typed" && isS1({ meaning: b.meaning, grain: b.grain, months: b.months, days: b.days });

/**
 * What a server block asked for, to fill it again. Off, a number outside S1's three is never filled
 * again: it stays frozen as it was saved.
 */
export function requestOf(b: MetricBlock): BlockRequest | null {
  if (b.meaning === "typed") return null;
  if (isS1Block(b)) return compact({ id: b.id, meaning: b.meaning, grain: b.grain === "week" ? "week" : "total", weeks: b.weeks, launchId: b.launchId }) as BlockRequest;
  if (!isRaiseNumbersEnabled()) return null;
  return compact({ id: b.id, meaning: b.meaning, grain: b.grain, weeks: b.weeks, months: b.months, days: b.days, launchId: b.launchId, productId: b.productId, connectionId: b.connectionId }) as BlockRequest;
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

/** Amounts that are a month's, or 12 months' (profit): typed with no month, they are for the last full one. */
const MONTH_AMOUNTS: ReadonlySet<MeasureKey> = new Set(["mrr", "monthlyRevenue", "netBurn", "debtRepayments", "netProfit12m"]);

/** The last full calendar month before `now`, in UTC: "2026-10" on 26 Nov 2026. */
export function lastFullMonth(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** A typed number's none: only loan repayments can be none. */
const isNone = (input: Pick<TypedInput, "none" | "about">) => input.none === true && input.about === "debtRepayments";

const clip = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const bounded = (v: number) => Math.max(-L.maxValue, Math.min(L.maxValue, v));

export function typedBlock(
  input: TypedInput,
  by: { typedBy: string; saidInChat?: boolean; quote?: string },
  now: Date,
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
  const period = input.period ?? (isRaiseNumbersEnabled() && !none && input.about && MONTH_AMOUNTS.has(input.about) ? lastFullMonth(now) : undefined);
  return compact({
    id: input.id ?? newId("mb"),
    meaning: "typed" as const,
    grain: series.length ? (input.grain ?? "month") : ("total" as const),
    name: clip(input.name, L.typedName) || "Number",
    noun: about?.noun ?? undefined,
    about: about?.key,
    period,
    none: none ? (true as const) : undefined,
    value,
    unit: input.unit,
    currency,
    per,
    series: series.length ? series : undefined,
    display: formatValue({ value, unit: input.unit, currency, per, ...(none ? { none: true as const } : {}) }),
    periodWords: period ? typedPeriodWords(period, input.about === "netProfit12m") : undefined,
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
export function sameTyped(b: MetricBlock, input: TypedInput): boolean {
  if (b.meaning !== "typed") return false;
  const series = (input.series ?? []).map((p) => `${clip(p.label, 24)}=${p.value}`).join("|");
  const stored = (b.series ?? []).map((p) => `${p.label}=${p.value}`).join("|");
  return (
    b.name === (clip(input.name, L.typedName) || "Number") &&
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
export async function numberMenu(reader: MetricReader, ask: { outline: OutlineId; kind: BusinessKind; typed?: readonly MeasureKey[] }): Promise<NumberMenu> {
  const measures = await availableMeasures(reader.measures);
  const evidence = resolveEvidence({ outline: ask.outline, kind: ask.kind, measures, typed: ask.typed });
  return { evidence, lines: menuOf(evidence), measures };
}

/** New deck: what each outline's readers look for, from one read of what the brand holds. */
export async function outlineMenus(reader: MetricReader, kind: BusinessKind, outlines: readonly OutlineId[]): Promise<{ measures: AvailableMeasure[]; evidence: EvidenceResult[] }> {
  const measures = await availableMeasures(reader.measures);
  return { measures, evidence: outlines.map((outline) => resolveEvidence({ outline, kind, measures })) };
}

/**
 * A number the brand holds, in words, for New deck and the Needs: "Active people on Acme app: 188,
 * in the last 14 days", "Clicks from Google Search: 2,140, 28 days to 26 Nov, from Search Console".
 * A shared tool with nothing kept yet says it gives it when the deck is made.
 */
export function heldWords(a: AvailableMeasure, now: Date): string {
  const e = measureOf(a.key);
  const v = a.value;
  const name = blockName(a.key, "total", v.subject?.name);
  const tool = v.source.kind === "connected" ? v.source.connector : a.coverage?.state === "measured" ? a.coverage.connector : null;
  if (v.value === null) return tool ? `${name}, ${EVIDENCE_WORDS.readLive(tool)}` : name;
  const unit = e.unit === "change" ? ("percent" as const) : e.unit;
  const period = measurePeriodWords(e, v, now);
  const from = tool && !period.includes(tool) ? `, ${EVIDENCE_WORDS.from(tool)}` : "";
  return `${name}: ${formatValue({ value: v.value, unit })}, ${period}${from}`;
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
 * own connection again; when that can't be read it keeps its figure, with a warning.
 */
export async function refreshBlocks(reader: MetricReader, slides: readonly Slide[]): Promise<{ slides: Slide[]; changed: NumberChange[]; warnings: string[] }> {
  const changed: NumberChange[] = [];
  const warnings: string[] = [];
  const out: Slide[] = [];
  for (const [i, s] of slides.entries()) {
    const blocks: MetricBlock[] = [];
    for (const b of s.blocks) {
      const req = requestOf(b);
      if (!req) {
        blocks.push(b);
        continue;
      }
      const { block } = await fillBlock(reader, req);
      if (block.value === null && b.value !== null && b.source.kind === "connected") {
        blocks.push(b);
        warnings.push(CHANGE_WARNINGS.keptFigure(b.source.connector || BLOCK_SHORT[b.meaning], i + 1, dayWords(b.asOf, reader.now)));
        continue;
      }
      const same = block.value === b.value && block.display === b.display && JSON.stringify(block.series ?? []) === JSON.stringify(b.series ?? []);
      if (same) blocks.push(b);
      else {
        blocks.push(block);
        changed.push({ slideN: i + 1, name: BLOCK_SHORT[b.meaning], from: b.display || "none", to: block.display || "none" });
      }
    }
    out.push({ ...s, blocks });
  }
  return { slides: out, changed, warnings };
}
