import { isLinkCode } from "@/lib/linkTags/code";
import { SITE_ACTION_RE } from "@/lib/types/brandResult";
import { cleanPagePath } from "../paths";
import { addDays, resolveWindow, todayIn } from "../period";
import { connectorFetch } from "../safeFetch";
import { asidesOf, count, notFinalIn, PROPERTY_RE, reportOver, type DateRange, type ReportBody } from "./googleAnalytics";
import { googleFailure } from "./searchConsole";
import type { HookFailure, LiveHook, LiveHookResult, LiveRow } from "./types";

/**
 * What people do on a site, one action at a time by the name the site gives it (ADR-0064), such as a
 * booking or an order, from Google Analytics 4:
 *
 * - by action: every event the property marks as a key event (the Admin API's keyEvents.list), and how
 *   often each happened. Events nobody marked aren't read;
 * - by day: how often one of them happened each day. Google leaves out a day with none, so it is a 0;
 * - by tag: what brought one of them. A visit put down to a link YouGrow tagged is told by that tag,
 *   and any other by the page it began on. Google puts a visit straight to the site down to the link
 *   before it, for up to 90 days (support.google.com/analytics/answer/9191807). A tag somebody else
 *   made isn't read into an answer.
 *
 * How often is the Data API's eventCount for that eventName, a report its guide shows for one event by
 * date (developers.google.com/analytics/devguides/reporting/data/v1/basics). Each time counts, from
 * before the event was marked too: keyEvents would start on the day it was. Of the visit's own tag and
 * page (sessionManualAdContent, landingPage) the guide shows no example beside it.
 */

const BAD: HookFailure = { ok: false, code: "bad_response", retryAfterSec: null };
/** The most one page of the list gives. A property marks 50 at most. */
const keyEventsUrl = (property: string) => `https://analyticsadmin.googleapis.com/v1beta/${property}/keyEvents?pageSize=200`;
/** The most rows asked for of what brought an action: more links and pages than bring one in a week. */
export const PLACES_MAX = 500;

type Input = Parameters<LiveHook>[0];
type Deps = Parameters<LiveHook>[1];
type Asked = { dimensions: string[]; where: Record<string, unknown>; limit: number; mostFirst?: boolean };

/** One action exactly: Google Analytics tells Booking and booking apart. */
const named = (action: string) => ({ stringFilter: { matchType: "EXACT", value: action, caseSensitive: true } });

const reportFor = (ask: Asked) => (range: DateRange) => ({
  dateRanges: [range],
  dimensions: ask.dimensions.map((name) => ({ name })),
  metrics: [{ name: "eventCount" }],
  dimensionFilter: { filter: { fieldName: "eventName", ...ask.where } },
  ...(ask.mostFirst ? { orderBys: [{ metric: { metricName: "eventCount" }, desc: true }] } : {}),
  limit: ask.limit,
  returnPropertyQuota: true,
});

/** Each row's dimensions, as Google wrote them, and how often. Null when any can't be read: a count left out would read as none. */
function rowsOf(body: ReportBody): Array<{ at: string[]; n: number }> | null {
  if (body.rows === undefined) return [];
  if (!Array.isArray(body.rows)) return null;
  const rows = (body.rows as Array<{ dimensionValues?: Array<{ value?: unknown }>; metricValues?: Array<{ value?: unknown }> } | null>).map((r) => ({
    at: Array.isArray(r?.dimensionValues) ? r.dimensionValues.map((d) => String(d?.value ?? "")) : [],
    n: Array.isArray(r?.metricValues) ? count(r.metricValues[0]?.value) : null,
  }));
  return rows.every((r): r is { at: string[]; n: number } => r.n !== null && r.at.length > 0) ? rows : null;
}

/** A report asked for and read: its rows as this gives them, with what Google said of them. */
async function counted(input: Input, deps: Deps, ask: Asked, rowsFrom: (rows: Array<{ at: string[]; n: number }>, days: { from: string; to: string }) => { rows: LiveRow[]; more?: boolean } | null): Promise<LiveHookResult> {
  const read = await reportOver(input, deps, reportFor(ask));
  if (!read.ok) return read;
  const { body, period } = read;
  if (!body) return { ok: true, rows: [], notes: read.notes, period, more: false };
  const listed = rowsOf(body);
  const made = listed && rowsFrom(listed, period);
  if (!listed || !made) return BAD;
  const { notes, inexact } = asidesOf(body);
  return {
    ok: true,
    rows: made.rows,
    notes: [...read.notes, ...notes, ...notFinalIn(period)],
    period,
    more: made.more === true || (count(body.rowCount) ?? 0) > listed.length,
    ...(inexact ? { inexact: true as const } : {}),
  };
}

async function byAction(input: Input, deps: Deps): Promise<LiveHookResult> {
  const res = await connectorFetch({ manifest: input.manifest, connection: input.connection, url: keyEventsUrl(input.account), method: "GET", token: input.token }, deps);
  if (!res.ok) return googleFailure(res);
  // Google sends {} for none.
  const listed = res.body && typeof res.body === "object" ? ((res.body as { keyEvents?: unknown }).keyEvents ?? []) : null;
  if (!Array.isArray(listed)) return BAD;
  const names = [...new Set((listed as Array<{ eventName?: unknown } | null>).map((k) => k?.eventName).filter((n): n is string => typeof n === "string" && SITE_ACTION_RE.test(n)))];
  if (!names.length) {
    const { query } = input;
    const { from, to } = resolveWindow(query.period ? { period: query.period } : { from: query.from!, to: query.to! }, addDays(todayIn(deps.now ?? new Date(), "UTC"), -1));
    return { ok: true, rows: [], notes: [], period: { from, to, timeZone: null, finalThrough: null }, more: false };
  }
  const ask: Asked = { dimensions: ["eventName"], where: { inListFilter: { values: names, caseSensitive: true } }, limit: names.length };
  return counted(input, deps, ask, (rows) => {
    const often = new Map(rows.map(({ at, n }) => [at[0]!, n]));
    const all = names.map((action) => ({ action, ga4Actions: often.get(action) ?? 0 }));
    return { rows: all.sort((a, b) => b.ga4Actions - a.ga4Actions || a.action.localeCompare(b.action)) };
  });
}

function byDay(input: Input, deps: Deps, action: string): Promise<LiveHookResult> {
  return counted(input, deps, { dimensions: ["date"], where: named(action), limit: 100 }, (rows, { from, to }) => {
    if (!rows.every(({ at }) => /^\d{8}$/.test(at[0]!))) return null;
    const often = new Map(rows.map(({ at: [d], n }) => [`${d!.slice(0, 4)}-${d!.slice(4, 6)}-${d!.slice(6)}`, n]));
    const days: LiveRow[] = [];
    for (let day = from; day <= to; day = addDays(day, 1)) days.push({ day, ga4Actions: often.get(day) ?? 0 });
    return { rows: days };
  });
}

function byTag(input: Input, deps: Deps, action: string): Promise<LiveHookResult> {
  return counted(input, deps, { dimensions: ["sessionManualAdContent", "landingPage"], where: named(action), limit: PLACES_MAX, mostFirst: true }, (rows) => {
    const places = new Map<string, { tag: string | null; landing: string | null; ga4Actions: number }>();
    for (const { at: [content = "", page = ""], n } of rows) {
      const tag = isLinkCode(content) ? content : null;
      // Two slashes to start with would read as the name of a site.
      const landing = page.startsWith("/") && page.length <= 2000 ? cleanPagePath(page.replace(/^\/+/, "/")) : null;
      // Nothing says how it came, such as for a visit that began before Google Analytics could see its page.
      if (!tag && !landing) continue;
      const key = JSON.stringify([tag, landing]);
      const place = places.get(key) ?? { tag, landing, ga4Actions: 0 };
      places.set(key, { ...place, ga4Actions: place.ga4Actions + n });
    }
    // Our own links come first, so a long list of pages never leaves one of them out.
    const ordered = [...places.values()].sort((a, b) => Number(!a.tag) - Number(!b.tag) || b.ga4Actions - a.ga4Actions || `${a.tag} ${a.landing}`.localeCompare(`${b.tag} ${b.landing}`));
    return { rows: ordered, more: rows.some(({ at }) => at.includes("(other)")) };
  });
}

export const siteActions: LiveHook = async (input, deps) => {
  const { by, action } = input.query;
  if (!input.account) return { ok: false, code: "account_needed", retryAfterSec: null };
  if (!PROPERTY_RE.test(input.account)) return { ok: false, code: "account_refused", retryAfterSec: null };
  if (by === "action") return byAction(input, deps);
  if (action !== undefined && by === "day") return byDay(input, deps, action);
  if (action !== undefined && by === "tag") return byTag(input, deps, action);
  return { ok: false, code: "query_refused", retryAfterSec: null };
};
