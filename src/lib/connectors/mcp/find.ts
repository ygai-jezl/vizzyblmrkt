import type { FindHook, FindHookResult, FindQuery, FindUsage, FoundFirm } from "../handlers/types";
import { FIND_FILTERS, firmsStreamOf, type McpFind } from "../manifest";
import type { ConnectorErrorCode } from "../messages";
import { withMcpSession, type McpSession } from "./client";
import { keyKindProblem, targetOf } from "./hooks";
import { callArgs, dayOf, keyText, numberAt, placeArg, resultData, valueAt } from "./result";

/**
 * mcp.find: how a connector that finds investors is asked (ADR-0051), from its manifest's find block
 * alone, in one session.
 *
 * - The free usage tool is called first, where the manifest names one. A key of a kind that costs
 *   money is refused there, and so is a search once the plan's reads are used up, before a search is
 *   sent: a provider may charge for one, or count it, and may answer a used up plan with a refusal
 *   this connector doesn't know. An answer with none of the counts is refused too (bad_response):
 *   YouGrow can't tell what is left, so it never searches on a guess.
 * - The search sends the filters asked for and how many firms to give, nothing else.
 * - Each row is read where the manifest says: a row with no name is left out and counted, a website
 *   that isn't a web address is left empty, a stage or sector is shown by the filter's words, and a
 *   size or close of a kind the manifest doesn't list keeps its value without the kind. A profile
 *   link off the connector's own hosts is dropped, so a row can never send a person somewhere else.
 * - Rows that aren't where the manifest says are bad_response, never an empty answer: "no firms
 *   match" is said only when the provider said so.
 */

const failed = (code: ConnectorErrorCode, resetsOn?: string | null): Extract<FindHookResult, { ok: false }> => ({ ok: false, code, retryAfterSec: null, ...(resetsOn !== undefined ? { resetsOn } : {}) });

const MAX_NAME = 160;
const MAX_WORDS = 80;
const MAX_LIST = 12;

/** Characters nobody sees that can reorder or hide words in a name: soft hyphens, zero width spaces, direction overrides and tags. Joiners stay, as some scripts need them. */
const UNSEEN = /[\u0080-\u009F\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/gu;

const words = (v: unknown, max: number): string | null => (Array.isArray(v) ? null : (keyText(v)?.replace(UNSEEN, "").replace(/\s+/g, " ").trim().slice(0, max).trim() ?? null)) || null;

/** The longest address taken. A longer one is left empty: cut short, it would lead somewhere else. */
const MAX_ADDRESS = 500;

/** An http or https address with a dotted host and no credentials, as the URL parser writes it, or null. A bare host is read as https. */
export function webAddress(v: unknown): string | null {
  if (typeof v !== "string" || v.trim().length > MAX_ADDRESS) return null;
  const text = words(v, MAX_ADDRESS);
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port || !/^[^.]+(?:\.[^.]+)+$/.test(url.hostname) || /^[\d.]+$/.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** A day the calendar has, YYYY-MM-DD, from a day or a timestamp, or null. */
export function realDay(value: string | null): string | null {
  const day = value ? dayOf(value) : null;
  if (!day) return null;
  const at = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day ? day : null;
}

/** The reads used, from a value that holds the names the manifest gives, or null when it holds none of them. */
function usageIn(data: unknown, spec: NonNullable<McpFind["usage"]>): FindUsage | null {
  const count = (path: string) => {
    const n = numberAt(valueAt(data, path), true);
    return n !== null && n >= 0 ? n : null;
  };
  const usage: FindUsage = { used: count(spec.used), limit: count(spec.limit), left: count(spec.left), resetsOn: realDay(keyText(valueAt(data, spec.resetsAt))) };
  return usage.used === null && usage.limit === null && usage.left === null ? null : usage;
}

/** True when the provider says no reads are left. A plan with no limit (none given) is never used up. */
const usedUp = (u: FindUsage) => (u.left !== null ? u.left <= 0 : u.used !== null && u.limit !== null && u.used >= u.limit);

/** The reads used after a search: what the search's own result says, else what was read before it and one more. */
function usageAfter(before: FindUsage | null, meta: unknown, spec: McpFind["usage"]): FindUsage | null {
  const said = spec?.inMeta ? usageIn(meta, spec) : null;
  if (said) return { ...said, resetsOn: said.resetsOn ?? before?.resetsOn ?? null };
  return before && { ...before, used: before.used === null ? null : before.used + 1, left: before.left === null ? null : Math.max(0, before.left - 1) };
}

/** Codes with a name that aren't a country: the EU, the euro area, the UN, islands reserved for post, and test codes. */
const NOT_A_COUNTRY: ReadonlySet<string> = new Set(["AC", "CP", "CQ", "DG", "EA", "EU", "EZ", "IC", "QO", "TA", "UN", "XA", "XB", "ZZ"]);
/** The plain name, where the list of names writes one no directory would. */
const PLAIN_COUNTRY: Readonly<Record<string, string>> = {
  CD: "Democratic Republic of the Congo",
  CG: "Republic of the Congo",
  HK: "Hong Kong",
  MM: "Myanmar",
  MO: "Macao",
  TR: "Turkey",
};

/** A country's English name from its ISO 3166 code, as tools that take a name in full write it, or null for no country (a code no longer used included). */
export function countryName(code: string): string | null {
  if (!/^[A-Z]{2}$/.test(code) || NOT_A_COUNTRY.has(code)) return null;
  // A retired code (BU, ZR, or UK for GB) is rewritten to today's, so it isn't one.
  if (new Intl.Locale(`und-${code}`).region !== code) return null;
  const name = PLAIN_COUNTRY[code] ?? new Intl.DisplayNames(["en"], { type: "region", fallback: "none" }).of(code);
  return name ? name.replace(/ & /g, " and ").replace(/^St\. /, "Saint ").replace(/\u2019/g, "'") : null;
}

/** A search's arguments: the fixed ones, how many firms, and each filter asked for; null for one the tool doesn't take. */
function findArgs(find: McpFind, q: FindQuery): Record<string, unknown> | null {
  const out = callArgs({ args: find.args }, {}) ?? {};
  placeArg(out, find.limit.arg, Math.min(q.limit, find.limit.max));
  for (const name of FIND_FILTERS) {
    const asked = q[name];
    if (asked === undefined) continue;
    const filter = find.filters[name];
    if (!filter) return null;
    if ("choices" in filter && !filter.choices.some((c) => c.value === asked)) return null;
    const value = name === "country" ? countryName(asked) : asked;
    if (!value) return null;
    placeArg(out, filter.arg, value);
  }
  return out;
}

/** A row's values in the words of the filter that names them; one the manifest doesn't list keeps the tool's own, spaced out. */
function labelled(v: unknown, choices: ReadonlyArray<{ value: string; label: string }>): string[] {
  const values = (Array.isArray(v) ? v : [v]).map((x) => words(x, MAX_WORDS)).filter((x): x is string => x !== null);
  return [...new Set(values.map((x) => choices.find((c) => c.value === x)?.label ?? x.replace(/_/g, " ")))].slice(0, MAX_LIST);
}

/** The words for a kind the manifest lists, or null. */
const kindWords = (v: unknown, kinds: Readonly<Record<string, string>> | undefined): string | null => {
  const kind = words(v, MAX_WORDS);
  return kind && kinds && Object.prototype.hasOwnProperty.call(kinds, kind) ? kinds[kind]! : null;
};

/** One row as a firm, or null when it has no name. */
function firmIn(row: unknown, find: McpFind, hosts: readonly string[]): FoundFirm | null {
  const at = (path: string | undefined) => (path ? valueAt(row, path) : undefined);
  const f = find.firm;
  const name = words(at(f.name), MAX_NAME);
  if (!name) return null;
  const profile = webAddress(at(f.profile));
  const lastClose = realDay(words(at(f.lastClose), 40));
  const size = words(at(f.size), MAX_WORDS);
  return {
    name,
    website: webAddress(at(f.website)),
    country: words(at(f.country), MAX_WORDS),
    stages: labelled(at(f.stages), find.filters.stage?.choices ?? []),
    sectors: labelled(at(f.sectors), find.filters.sector?.choices ?? []),
    size,
    sizeKind: size ? kindWords(at(f.sizeKind), find.sizeKinds) : null,
    lastClose,
    closeKind: lastClose ? kindWords(at(f.closeKind), find.closeKinds) : null,
    profile: profile && profile.startsWith("https://") && hosts.includes(new URL(profile).hostname) ? profile : null,
  };
}

/** The free usage tool's answer before a search, or why no search may be sent. */
async function mayAsk(session: McpSession, input: Parameters<FindHook>[0], find: McpFind): Promise<{ ok: true; usage: FindUsage | null } | Extract<FindHookResult, { ok: false }>> {
  if (!find.usage) return { ok: true, usage: null };
  const r = await session.callTool(find.usage.tool, callArgs({ args: find.usage.args }, {}) ?? {});
  if (!r.ok) return r;
  const data = resultData(r.result);
  const kind = keyKindProblem(input.manifest, data);
  if (kind) return failed(kind);
  const usage = usageIn(data, find.usage);
  if (!usage) return failed("bad_response");
  return usedUp(usage) ? failed("quota_used", usage.resetsOn) : { ok: true, usage };
}

export const mcpFind: FindHook = async (input, deps) => {
  const find = firmsStreamOf(input.manifest)?.find;
  const target = targetOf(input);
  const args = find ? findArgs(find, input.query) : null;
  if (!find || !target || !args) return failed("query_refused");
  return withMcpSession<FindHookResult>(target, deps, async (session) => {
    const before = await mayAsk(session, input, find);
    if (!before.ok) return before;
    const r = await session.callTool(find.tool, args);
    if (!r.ok) return r.code === "quota_used" ? { ...r, resetsOn: before.usage?.resetsOn ?? null } : r;
    const data = resultData(r.result);
    const rows = valueAt(data, find.rows);
    if (!Array.isArray(rows)) return failed("bad_response");
    const read = rows.slice(0, find.limit.max).map((row) => firmIn(row, find, input.manifest.api.hosts));
    const firms = read.filter((x): x is FoundFirm => x !== null);
    // Rows, and none with a name where the manifest says: the tool changed its shape, so it isn't "no firms".
    if (rows.length && !firms.length) return failed("bad_response");
    const matched = find.matched ? numberAt(valueAt(data, find.matched), true) : null;
    const more = (find.more ? valueAt(data, find.more) === true : false) || rows.length > read.length || (matched !== null && matched > rows.length);
    return { ok: true, firms, unnamed: read.length - firms.length, matched, more, usage: usageAfter(before.usage, r.result.meta, find.usage) };
  });
};
