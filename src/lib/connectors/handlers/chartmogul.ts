import { currencyDigits } from "@/lib/types/recordField";
import type { ConnectorErrorCode } from "../messages";
import { addDays, cappedNote, isDay, isTimeZone, monthEnd, monthStart, nothingYetNote, resolveWindow, todayIn, wholeMonths, wholeMonthsNote } from "../period";
import { connectorFetch, type ConnectorFetchDeps, type ConnectorResponse } from "../safeFetch";
import type { HookFailure, HookInput, LiveHook, LiveRow, VerifyHook } from "./types";

/**
 * ChartMogul's hooks, over its API (dev.chartmogul.com/reference), with the key sent as a Basic
 * sign in (src/lib/connectors/manifests/chartmogul.ts says what is read and why).
 *
 * - accountCheck proves the key: GET /v1/account names the one account it reads, and one finished
 *   month of GET /v1/metrics/all proves it reads metrics too, so a key or a plan that can't is
 *   refused at Connect, not later inside a deck.
 * - metrics reads the totals, by day or by month, in the account's own time zone and only for days
 *   and months that are over there. A read by month asks for 12 months more than it was asked, for
 *   each month's start (churn is a share of the customers it started with) and for the year before
 *   net retention's; those extra months are never in the answer.
 *
 * ChartMogul answers 401 for a key it doesn't know and 403 for a plan with no API. A Read-only key
 * may read everything asked for here, so a 403 is told as the plan. A row holds what ChartMogul
 * gave, or null with a note: never a zero for something that wasn't there.
 */

const API = "https://api.chartmogul.com";
const NAME = "ChartMogul";
/** Fewer paying customers than this a year before, and net retention is left out: the floor a deck's shares keep (SMALL_BASE, src/lib/metrics/measures.ts). */
export const RETENTION_BASE = 10;

export const NO_ZONE_NOTE = "ChartMogul didn't name this account's time zone, so the days here are worked out in UTC.";
export const NO_CURRENCY_NOTE = "ChartMogul didn't name this account's currency, so recurring revenue is left out.";
export const noCentsNote = (currency: string) => `ChartMogul doesn't say how it writes amounts in ${currency}, so recurring revenue is left out rather than guessed.`;
export const RETENTION_UNREAD_NOTE = "ChartMogul didn't give net revenue retention this time, so it is left out.";
export const RETENTION_SMALL_NOTE = `Net revenue retention is left out for months with fewer than ${RETENTION_BASE} paying customers a year before.`;

const failed = (code: ConnectorErrorCode, retryAfterSec: number | null = null): HookFailure => ({ ok: false, code, retryAfterSec });

/** A refusal as this connector reads it: 403 is the plan, and 404 an address ChartMogul no longer answers at, since no id is ever sent. */
function failure(res: Extract<ConnectorResponse, { ok: false }>): HookFailure {
  return failed(res.status === 403 ? "plan_refused" : res.status === 404 ? "tool_missing" : res.code, res.retryAfterSec);
}

const get = (input: Pick<HookInput, "manifest" | "connection" | "token">, path: string, query: Record<string, string>, deps: ConnectorFetchDeps) => {
  const search = new URLSearchParams(query).toString();
  return connectorFetch({ manifest: input.manifest, connection: input.connection, url: `${API}${path}${search ? `?${search}` : ""}`, method: "GET", token: input.token, scheme: "Basic" }, deps);
};

/** Every total for each day or month between two days, both included. */
const readMetrics = (input: HookInput, from: string, to: string, interval: "day" | "month", deps: ConnectorFetchDeps) =>
  get(input, "/v1/metrics/all", { "start-date": from, "end-date": to, interval }, deps);

interface Account {
  id: string;
  name: string | null;
  /** ISO 4217, or null when it isn't one. */
  currency: string | null;
  /** An IANA time zone, or null when it isn't one. */
  timeZone: string | null;
}

/** The account the key reads: refused when it isn't the one this connection reads. */
async function readAccount(input: HookInput, deps: ConnectorFetchDeps): Promise<{ ok: true; account: Account } | HookFailure> {
  const res = await get(input, "/v1/account", {}, deps);
  if (!res.ok) return failure(res);
  const b = (res.body && typeof res.body === "object" ? res.body : {}) as { id?: unknown; name?: unknown; currency?: unknown; time_zone?: unknown };
  if (typeof b.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(b.id)) return failed("bad_response");
  if (input.account && input.account !== b.id) return failed("account_refused");
  return {
    ok: true,
    account: {
      id: b.id,
      name: typeof b.name === "string" && b.name.trim() ? b.name.trim() : null,
      currency: typeof b.currency === "string" && /^[A-Z]{3}$/.test(b.currency) ? b.currency : null,
      timeZone: isTimeZone(b.time_zone) ? b.time_zone : null,
    },
  };
}

type Entry = Record<string, unknown>;

/**
 * An answer's entries by the day their row is keyed by: the day itself, or a month's first day for
 * one dated its last. Null when the answer isn't one YouGrow reads: no list, or a list with nothing
 * dated inside the days asked for.
 */
function entriesOf(body: unknown, from: string, to: string, interval: "day" | "month"): Map<string, Entry> | null {
  const list = (body as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(list)) return null;
  const out = new Map<string, Entry>();
  for (const e of list as unknown[]) {
    if (!e || typeof e !== "object") continue;
    const { date } = e as { date?: unknown };
    const day = typeof date === "string" ? date.slice(0, 10) : null;
    if (!isDay(day) || day < from || day > to || (interval === "month" && day !== monthEnd(day))) continue;
    out.set(interval === "month" ? monthStart(day) : day, e as Entry);
  }
  return list.length && !out.size ? null : out;
}

const numberOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const countOf = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/** The first day of the month n months before a day's. */
function monthsBefore(day: string, n: number): string {
  const d = new Date(`${monthStart(day)}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1)).toISOString().slice(0, 10);
}

export const accountCheck: VerifyHook = async (input, deps) => {
  const a = await readAccount(input, deps);
  if (!a.ok) return a;
  const lastMonth = addDays(monthStart(todayIn(deps.now ?? new Date(), a.account.timeZone ?? "UTC")), -1);
  const res = await readMetrics(input, monthStart(lastMonth), lastMonth, "month", deps);
  if (!res.ok) return failure(res);
  if (!entriesOf(res.body, monthStart(lastMonth), lastMonth, "month")) return failed("bad_response");
  return { ok: true, account: a.account.id, ...(a.account.name ? { label: a.account.name } : {}) };
};

/** A month's churn: ChartMogul's own share, or null for a month that started with no customers, or with a number not known. */
function churnOf(entry: Entry, before: Entry | undefined): number | null {
  const started = countOf(before?.customers);
  const share = numberOf(entry["customer-churn-rate"]);
  return started && share !== null && share >= 0 && share <= 100 ? share : null;
}

/**
 * Net retention over the 12 months to a month's end, or null with why. ChartMogul doesn't say what
 * it gives an account less than a year old, so the year before is checked here: recurring revenue
 * then, at least RETENTION_BASE paying customers, and a span that is the whole 12 months.
 */
function retentionOf(entry: Entry | undefined, month: string, yearBefore: Entry | undefined): { value: number | null; small: boolean } {
  const mrr = numberOf(yearBefore?.mrr);
  const customers = countOf(yearBefore?.customers);
  if (!mrr || mrr < 0 || customers === null || customers < RETENTION_BASE) return { value: null, small: true };
  const from = entry?.YoY_interval_start;
  if (typeof from === "string" && from.slice(0, 10) !== monthsBefore(month, 11)) return { value: null, small: false };
  const share = numberOf(entry?.YoY_net_mrr_retention);
  return { value: share !== null && share >= 0 ? share : null, small: false };
}

export const metrics: LiveHook = async (input, deps) => {
  const { query } = input;
  const interval = query.stream === "recurring_daily" && query.by === "day" ? "day" : query.stream === "recurring_monthly" && query.by === "month" ? "month" : null;
  if (!interval) return failed("query_refused");
  const a = await readAccount(input, deps);
  if (!a.ok) return a;
  const { currency } = a.account;
  const timeZone = a.account.timeZone ?? "UTC";
  const lastComplete = addDays(todayIn(deps.now ?? new Date(), timeZone), -1);
  const byMonth = interval === "month";

  const asked = resolveWindow(query, lastComplete);
  const months = byMonth && !asked.empty ? wholeMonths(asked.from, asked.to, lastComplete) : null;
  if (asked.empty || months?.empty) {
    const from = byMonth ? monthStart(asked.from) : asked.from;
    const to = byMonth ? monthEnd(asked.to) : asked.to;
    return { ok: true, rows: [], notes: [nothingYetNote(NAME, from, to, lastComplete)], period: { from, to, timeZone, finalThrough: null }, more: false };
  }
  const { from, to } = months ?? asked;
  const notes = new Set<string>();
  if (months?.changed) notes.add(wholeMonthsNote(NAME, from, to));
  else if (asked.capped) notes.add(cappedNote(NAME, lastComplete));
  if (!a.account.timeZone) notes.add(NO_ZONE_NOTE);

  // The 12 months before the first one asked for come too, for each month's start and its year before.
  const start = byMonth ? monthsBefore(from, 12) : from;
  const [totals, kept] = await Promise.all([
    readMetrics(input, start, to, interval, deps),
    byMonth ? get(input, "/v2/metrics/net_mrr_retention", { start: from, end: to, interval }, deps) : Promise.resolve(null),
  ]);
  if (!totals.ok) return failure(totals);
  const entries = entriesOf(totals.body, start, to, interval);
  if (!entries) return failed("bad_response");
  // Net retention is one number of five: when only it can't be read, the rest still are.
  const retention = kept?.ok ? entriesOf(kept.body, from, to, interval) : null;
  if (byMonth && !retention) notes.add(RETENTION_UNREAD_NOTE);

  // Whole cents only where the currency has them; anywhere else the amounts are left out, never guessed.
  const cents = currency !== null && currencyDigits(currency) === 2;
  const amountOf = (v: unknown): number | null => {
    const n = numberOf(v);
    return cents && n !== null ? n / 100 : null;
  };
  const rows: LiveRow[] = [];
  for (const [day, e] of [...entries].sort(([x], [y]) => x.localeCompare(y))) {
    if (day < from) continue;
    const row: LiveRow = { day, currency, mrr: amountOf(e.mrr), arr: amountOf(e.arr), payingCustomers: countOf(e.customers) };
    if (byMonth) {
      row.customerChurn = churnOf(e, entries.get(monthsBefore(day, 1)));
      const r = retention ? retentionOf(retention.get(day), day, entries.get(monthsBefore(day, 12))) : { value: null, small: false };
      row.netRevenueRetention = r.value;
      if (r.small) notes.add(RETENTION_SMALL_NOTE);
    }
    rows.push(row);
  }
  if (rows.length && !cents) notes.add(currency ? noCentsNote(currency) : NO_CURRENCY_NOTE);
  return { ok: true, rows, notes: [...notes], period: { from, to, timeZone, finalThrough: to }, more: false, ...(rows.length && !cents ? { unpriced: true as const } : {}) };
};
