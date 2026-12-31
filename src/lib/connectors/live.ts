import { z } from "zod";
import { meaningsOf, type Meaning, type MeaningKey } from "@/lib/metrics/meanings";
import { SITE_ACTION_RE } from "@/lib/types/brandResult";
import { LIVE_BY, LIVE_LIMITS, needsAction, rowsCapOf, streamOf, type ConnectorManifest, type LiveBy, type ProducedStream } from "./manifest";
import { LIVE_HOOKS, LIVE_MANY_HOOKS } from "./handlers";
import { isConnectorMonthsEnabled } from "./flags";
import { needsId, needsPage } from "./mcp/result";
import type { HookFailure, HookInput, LiveHookResult, LiveQuery, LiveRow } from "./handlers/types";
import type { ConnectorErrorCode } from "./messages";
import type { ConnectorFetchDeps } from "./safeFetch";
import { cleanPagePath } from "./paths";
import { lagWords } from "./lag";
import { addDays, daysIn, isDay, LIVE_PERIODS, monthEnd, monthsIn, monthStart, periodAnswer, PERIOD_DAYS, resolveWindow, todayIn, type PeriodAnswer } from "./period";

/**
 * A live read of a connection's numbers, bounded (Connectors 1 plan, live reads):
 * - at most 93 days and 100 rows, whatever is asked; a read by month at most 13 whole months, or
 *   its stream's maxMonths, named period or dates alike (CONNECTOR_MONTHS_ENABLED offers those
 *   streams), whose days the hook moves to whole months; dates ending in a month still running end
 *   with the last finished month instead (checkLiveRequest). A month's row is keyed by its first day:
 *   that month's total for a flow (payments), where a level (recurring revenue) stood at its end;
 * - a 512 KB body at most (the manifest's cap, enforced in safe fetch);
 * - grouped only by a dimension from the fixed list the stream allows, and filtered only by one
 *   page path, one of the provider's own ids or one action on a site by its name, where the stream
 *   allows it;
 * - page paths without query strings or fragments (cleanPagePath);
 * - every number comes back with its meaning, and a number with no meaning is dropped.
 *
 * The days match the provider's own report (Connectors 1 follow-ups): a named `period` is
 * resolved by the connector's hook, in the provider's time zone and ending on its last complete
 * day; explicit days are capped there with a dated note. Every answer says which days it read.
 *
 * Who may read is decided before this (src/lib/connectors/grants.ts); this only reads.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A page path to filter on: a path, no query string, fragment, spaces or control characters. */
export const PagePathSchema = z
  .string()
  .max(512)
  .regex(/^\/[A-Za-z0-9\-._~%!$&'()*+,;=:@/]*$/, "a page path such as /pricing");

/** One of a provider's own ids (a link's, a view's), sent to its tool as it is: letters, digits and a few marks. */
export const ProviderIdSchema = z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/, "a provider's id, such as clx1a2b3c");

export const LiveRequestSchema = z
  .object({
    stream: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    period: z.enum(LIVE_PERIODS).optional(),
    from: z.string().regex(DATE).optional(),
    to: z.string().regex(DATE).optional(),
    by: z.enum(LIVE_BY).default("day"),
    // Up to maxListRows for a list in pages; every other stream is cut to maxRows below.
    limit: z.coerce.number().int().min(1).max(LIVE_LIMITS.maxListRows).default(LIVE_LIMITS.maxRows),
    page: PagePathSchema.optional(),
    id: ProviderIdSchema.optional(),
    action: z.string().regex(SITE_ACTION_RE).optional(),
  })
  .strict();
export type LiveRequest = z.input<typeof LiveRequestSchema>;

export type LiveRequestError = "invalid_input" | "unknown_stream" | "bad_dates" | "too_many_days" | "too_many_months" | "by_not_allowed" | "page_not_allowed" | "page_needed" | "id_not_allowed" | "id_needed" | "action_not_allowed" | "action_needed";

/** Check a request against the manifest and the hard caps. A period, or both from and to: never both. */
export function checkLiveRequest(manifest: ConnectorManifest, raw: unknown, now: Date): { ok: true; query: LiveQuery } | { ok: false; error: LiveRequestError } {
  const parsed = LiveRequestSchema.safeParse(raw);
  // A read by month exists only with CONNECTOR_MONTHS_ENABLED: off, it is an unknown grouping, as before.
  if (!parsed.success || (parsed.data.by === "month" && !isConnectorMonthsEnabled())) return { ok: false, error: "invalid_input" };
  const q = parsed.data;
  const dated = q.from !== undefined || q.to !== undefined;
  if (q.period ? dated : q.from === undefined || q.to === undefined) return { ok: false, error: "invalid_input" };
  const stream = streamOf(manifest, q.stream);
  if (!stream) return { ok: false, error: "unknown_stream" };
  if (!stream.liveBy.includes(q.by)) return { ok: false, error: "by_not_allowed" };
  if (q.page !== undefined && !(stream.liveFilters ?? []).includes("page")) return { ok: false, error: "page_not_allowed" };
  // An MCP stream whose call takes a page is read for one page only (ADR-0019).
  if (q.page === undefined && needsPage(stream.mcp)) return { ok: false, error: "page_needed" };
  // An MCP stream whose call takes one of the provider's ids is read for that one thing only.
  if (q.id !== undefined && !(stream.liveFilters ?? []).includes("id")) return { ok: false, error: "id_not_allowed" };
  if (q.id === undefined && needsId(stream.mcp)) return { ok: false, error: "id_needed" };
  // A site's actions are read for one of them by its name, or for them all grouped by action.
  if ((q.action !== undefined) !== needsAction(stream, q.by)) return { ok: false, error: q.action !== undefined ? "action_not_allowed" : "action_needed" };
  const base = {
    stream: q.stream,
    by: q.by,
    limit: Math.min(q.limit, rowsCapOf(stream)),
    ...(q.page !== undefined ? { page: q.page } : {}),
    ...(q.id !== undefined ? { id: q.id } : {}),
    ...(q.action !== undefined ? { action: q.action } : {}),
  };
  // A read by month is capped in whole months, a named period by the months its days touch today.
  const byMonth = q.by === "month";
  const maxMonths = Math.min(LIVE_LIMITS.maxMonths, stream.maxMonths ?? LIVE_LIMITS.maxMonths);
  // A stream's provider may allow fewer days a read than YouGrow's cap (Stripe's daily metrics: 92).
  const maxDays = Math.min(LIVE_LIMITS.maxDays, stream.maxDays ?? LIVE_LIMITS.maxDays);
  if (q.period) {
    if (byMonth) {
      const span = resolveWindow({ period: q.period }, addDays(todayIn(now, stream.timeZone ?? "UTC"), -Math.max(1, stream.lagDays)));
      return monthsIn(span.from, span.to) > maxMonths ? { ok: false, error: "too_many_months" } : { ok: true, query: { ...base, period: q.period } };
    }
    if (PERIOD_DAYS[q.period] > maxDays) return { ok: false, error: "too_many_days" };
    return { ok: true, query: { ...base, period: q.period } };
  }
  const from = q.from!;
  // Today in the provider's zone where it is fixed; UTC otherwise (a later day is never complete anywhere).
  const today = todayIn(now, stream.timeZone ?? "UTC");
  // Months named by their first and last days ("each month this year") may end in one still
  // running: a read by month ends with the last finished month instead, whose rows the hook reads
  // and whose days the answer's period says. Days are never moved.
  const to = byMonth && isDay(from) && isDay(q.to) ? lastFinishedTo(from, q.to!, addDays(today, -Math.max(1, stream.lagDays))) : q.to!;
  if (!isDay(from) || !isDay(to) || from > to || to > today) return { ok: false, error: "bad_dates" };
  if (byMonth) return monthsIn(from, to) > maxMonths ? { ok: false, error: "too_many_months" } : { ok: true, query: { ...base, from, to } };
  if (daysIn(from, to) > maxDays) return { ok: false, error: "too_many_days" };
  return { ok: true, query: { ...base, from, to } };
}

/**
 * The last day of a read by month: `to`, or the last day of the last month finished by
 * `lastComplete` when `to` is later and that month ends on or after `from`; else `to` as asked.
 */
function lastFinishedTo(from: string, to: string, lastComplete: string): string {
  const finished = monthEnd(lastComplete) === lastComplete ? lastComplete : addDays(monthStart(lastComplete), -1);
  return to > finished && from <= finished ? finished : to;
}

export { cleanPagePath };

export { lagWords };

export interface LiveAnswer {
  connectorId: string;
  /** The connector's name, for a source line under an answer. */
  connector: string;
  stream: string;
  by: LiveBy;
  /** The days read, in the provider's time zone, with the words to say them. */
  period: PeriodAnswer;
  rows: LiveRow[];
  /** The provider's own totals for the period, by measure, where it gives them; null otherwise. */
  totals: Partial<Record<MeaningKey, number | null>> | null;
  /** True when the provider has rows this answer leaves out. */
  more: boolean;
  /** The meaning of every number in rows and totals. */
  meanings: Partial<Record<MeaningKey, Meaning>>;
  /** Each said once. */
  notes: string[];
  asOf: string;
  /**
   * For a stream about people: how many people in the provider's rows aren't in this brand. Their
   * rows are left out and their emails never kept or shown (service.ts, matchPeople).
   */
  unmatchedPeople?: number;
  /**
   * True when a row gave an amount of money with no currency it could be read in, so the amount was
   * left out (its note says so in words): the answer isn't whole. Absent otherwise.
   */
  unpriced?: true;
  /** Beside unpriced: what went wrong when the account's own currency was asked for, so nobody knows that the provider names none (see LiveHookResult). */
  currencyFailed?: ConnectorErrorCode;
  /**
   * True when the provider answered in a shape this connector doesn't read, so no number in it was
   * read (see LiveHookResult): the answer isn't whole. Absent otherwise.
   */
  unreadShape?: true;
  /** The measures no row reads, each judged on its own, when the shape as a whole is read (see LiveHookResult): the answer isn't whole for them. Absent when there are none. */
  unreadMeasures?: string[];
  /** True when the provider's own numbers aren't exact (see LiveHookResult). Absent otherwise. */
  inexact?: true;
}

const numberOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Numbers about how YouGrow read the provider's rows rather than the provider's own (merged: how
 * many of its addresses a row adds up). Kept on any stream's rows and explained by their meaning,
 * but never a measure a manifest lists, collects or shows on its Listing.
 */
export const READ_COUNTS: readonly MeaningKey[] = ["merged"];

/**
 * Read live through the connector's hook. Rows keep only the stream's keys and measures, page
 * values are cleaned, and at most `limit` rows come back: the latest days or months for a read by
 * day or month, the first rows (the hook's most important) otherwise.
 */
export async function readLive(
  input: HookInput & { query: LiveQuery },
  deps: ConnectorFetchDeps = {},
): Promise<{ ok: true; answer: LiveAnswer } | HookFailure> {
  const { manifest, query } = input;
  const stream = streamOf(manifest, query.stream);
  const hook = manifest.hooks.live ? LIVE_HOOKS[manifest.hooks.live] : undefined;
  if (!stream || !hook) return { ok: false, code: "query_refused", retryAfterSec: null };
  const now = deps.now ?? new Date();
  const r = await hook({ ...input, today: todayIn(now, stream.timeZone ?? "UTC") }, deps);
  return answerOf(manifest, stream, query, r, now, input.whole === true);
}

/**
 * Several live reads of one connection, each its own answer in the order asked. A connector whose
 * live hook can read them over one connection to the provider (LIVE_MANY_HOOKS: one MCP session)
 * does; any other reads each through its own hook, at once. A query for a stream the connector
 * doesn't have is refused on its own.
 */
export async function readLiveMany(
  input: HookInput & { queries: readonly LiveQuery[] },
  deps: ConnectorFetchDeps = {},
): Promise<Array<{ ok: true; answer: LiveAnswer } | HookFailure>> {
  const { manifest, queries, ...rest } = input;
  const many = manifest.hooks.live ? LIVE_MANY_HOOKS[manifest.hooks.live] : undefined;
  if (!many) return Promise.all(queries.map((query) => readLive({ manifest, ...rest, query }, deps)));
  const now = deps.now ?? new Date();
  const refused: HookFailure = { ok: false, code: "query_refused", retryAfterSec: null };
  const asked = queries.map((query) => ({ query, stream: streamOf(manifest, query.stream) }));
  const known = asked.filter((a) => a.stream);
  const read = known.length ? await many(known.map((a) => ({ manifest, ...rest, query: a.query, today: todayIn(now, a.stream!.timeZone ?? "UTC") })), deps) : [];
  let next = 0;
  return asked.map((a) => (a.stream ? answerOf(manifest, a.stream, a.query, read[next++] ?? refused, now, rest.whole === true) : refused));
}

/** A hook's answer as a live answer: only the stream's keys and measures, at most `limit` rows (a list read whole, its whole cap: HookInput.whole). */
function answerOf(manifest: ConnectorManifest, stream: ProducedStream, query: LiveQuery, r: LiveHookResult, now: Date, whole = false): { ok: true; answer: LiveAnswer } | HookFailure {
  if (!r.ok) return r;
  const measures = new Set<string>(stream.measures);
  const counts = new Set<string>(READ_COUNTS);
  const keys = new Set<string>(stream.keys);
  const pageKeys = new Set(Object.entries(stream.joins).filter(([, shared]) => shared === "page").map(([k]) => k));
  const limit = whole ? rowsCapOf(stream, true) : Math.min(query.limit, rowsCapOf(stream));
  const cut = r.rows.length > limit;
  // By day or month the latest are kept; otherwise the hook's first (most important) rows.
  const kept = cut ? (query.by === "day" || query.by === "month" ? r.rows.slice(-limit) : r.rows.slice(0, limit)) : r.rows;
  const present = new Set<string>();
  const rows = kept.map((row) => {
    const out: LiveRow = {};
    for (const [k, v] of Object.entries(row)) {
      if (measures.has(k) || counts.has(k)) {
        out[k] = numberOrNull(v);
        present.add(k);
      } else if (keys.has(k)) out[k] = typeof v === "string" ? (pageKeys.has(k) ? cleanPagePath(v) : v) : null;
    }
    return out;
  });
  let totals: Partial<Record<MeaningKey, number | null>> | null = null;
  if (r.totals) {
    totals = {};
    for (const [k, v] of Object.entries(r.totals)) {
      if (!measures.has(k)) continue;
      totals[k as MeaningKey] = numberOrNull(v);
      present.add(k);
    }
  }
  return {
    ok: true,
    answer: {
      connectorId: manifest.id,
      connector: manifest.name,
      stream: stream.stream,
      by: query.by,
      period: periodAnswer(r.period),
      rows,
      totals,
      more: cut || r.more === true,
      meanings: meaningsOf([...stream.measures, ...READ_COUNTS].filter((k) => present.has(k))),
      notes: [...new Set(r.notes)],
      asOf: now.toISOString(),
      ...(r.unpriced ? { unpriced: true as const } : {}),
      ...(r.currencyFailed ? { currencyFailed: r.currencyFailed } : {}),
      ...(r.unreadShape ? { unreadShape: true as const } : {}),
      ...(r.unreadMeasures?.length ? { unreadMeasures: [...r.unreadMeasures] } : {}),
      ...(r.inexact ? { inexact: true as const } : {}),
    },
  };
}
