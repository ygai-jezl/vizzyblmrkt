import { newestDue, nextAt, planDays } from "../collect/schedule";
import type { AccountsHook, CollectHook, CollectResult, ConnectorAccount, HookFailure, HookInput, LiveHook, LiveHookResult, LiveManyHook, LiveRow, PeopleIn, VerifyHook } from "../handlers/types";
import type { ReadPeriod } from "../period";
import { LIVE_LIMITS, mcpAccountNoun, mcpMethod, mcpOAuthOf, pagesCapOf, rowsCapOf, streamOf, type ConnectorManifest, type McpOAuth, type McpStream, type ProducedStream } from "../manifest";
import type { ConnectorErrorCode } from "../messages";
import { MEANINGS } from "@/lib/metrics/meanings";
import { addDays, cappedNote, dayEndInstant, dayStartInstant, daysIn, monthEnd, monthStart, nothingYetNote, resolveWindow, wholeMonths, wholeMonthsNote } from "../period";
import { withMcpSession, type McpTarget } from "./client";
import { addTallies, callArgs, currencyCode, keyText, needsId, needsPage, numberAt, pageUrlOf, placeArg, resultData, rowsLackCurrency, streamRows, unreadMeasuresOf, valueAt, type FillValues, type RowRules } from "./result";
import type { McpSession } from "./client";

/**
 * The one MCP engine's hooks (ADR-0019), named by every MCP connector's manifest (MCP_HOOKS): no
 * code per connector. Each opens a session with the connection's key, calls the tools its manifest
 * names, reads the rows where the manifest says they are, and closes the session.
 *
 * - mcp.verify lists the server's tools (every tool the manifest calls must be there), calls the
 *   verify tool and reads the account the key belongs to from its result. On a saved connection
 *   the key must still read that same account. A provider whose answers name no account gives the
 *   connector's id as the account (verify.account left out). A key of a kind the manifest refuses, or
 *   doesn't know, is turned down here (verify.keyKind). A sign in that can read several
 *   accounts (ADR-0046, auth.accounts) lists them instead: a saved connection's account must be
 *   one of them, and a new one takes the only one listed, or none until an admin picks.
 * - mcp.accounts lists those accounts for the picker, each by its exact id and its name.
 * - mcp.live reads one stream: the window worked out as the other connectors do (a named period
 *   ends on the stream's last complete day, its lag after today in its zone; explicit days are
 *   capped there with a note), the arguments filled from it, and the rows mapped to the stream's
 *   keys and numbers. Rows a manifest can't find give none, with a note, never zeros. A stream whose
 *   call takes no days says its numbers are as they stand now. A read by month covers whole months
 *   only (the provider counts a month whole): its days move to the first of their first month and
 *   the end of their last finished one, with a note saying which, and a month not finished yet has
 *   nothing to read.
 * - A list in pages (cursor) is followed page by page in the one session, until it ends, the rows
 *   asked for are in, or its page cap is reached, which a note says. A stream read for one of the
 *   provider's ids (an mcp fill of id) sends the id asked for. Detail calls (detail) add numbers
 *   to the rows the list gave, newest first, each person's latest only where the manifest says so,
 *   up to the manifest's cap; a detail call that fails stops the others and leaves those rows with
 *   no numbers, with a note. An events stream's rows come newest first.
 * - mcp.collect keeps one row a day of a stream collected by day: the days due, newest first while
 *   it fills, read in one call, each day's numbers as the day's totals. A day the tool doesn't list
 *   is kept with no numbers (not measured), never as zeros. A day is final only once it is
 *   MCP_SETTLE_DAYS older than the newest day due, listed or not, so a day the provider was still
 *   working out is read again on later runs and the cursor still moves past one it never measured.
 *   A tool that says it has more rows than it sent covers only the days it listed; the others wait
 *   for the next run.
 * - Rows follow their keys' places: a key that joins on page keeps only the brand's own pages (an
 *   address on another site is left empty, so it never joins the brand's page of the same path),
 *   and a key that joins on day is written as the day in the stream's zone, a timestamp included.
 */

/** Collecting: a day D is read from 03:00 in the stream's zone once its lag has passed. */
export const MCP_COLLECT_HOUR = 3;
/** A day within this many days of the newest due may still change, so it is read again until it is older. */
export const MCP_SETTLE_DAYS = 2;

const failed = (code: ConnectorErrorCode): HookFailure => ({ ok: false, code, retryAfterSec: null });

/** The note when rows aren't where the manifest says. */
export const noRowsNote = (provider: string) => `${provider} answered in a shape this connector doesn't read, so this answer has no rows.`;
/**
 * The note when amounts came without their currency, the account's included: they have no figure.
 * `signIn` is a sign in to the MCP server (ADR-0046), with the word for its account, as there is no key.
 */
export const noCurrencyNote = (provider: string, signIn?: { noun: string }) =>
  `${provider} didn't say which currency these amounts are in, so they have no figure. ${signIn ? `Check the login you signed in with can read the ${signIn.noun}'s details.` : "Check the key can read your account's details."}`;
/** The note for a stream whose call takes no days. */
export const asTheyStandNote = (provider: string) => `${provider} gives these numbers as they stand now, not for the days asked.`;
/** The same for a stream of the provider's records or of people's events, which aren't numbers. */
export const listedNowNote = (provider: string) => `${provider} lists these as they are now, not only for the days asked.`;
/** The note when a list in pages went on past the last page a read follows. */
export const stoppedEarlyNote = (provider: string, pages: number) => `${provider} had more than ${pages} pages of these, so this answer stops after the first ${pages}.`;
/** The note when some rows weren't detailed: past the cap, or after a detail call failed. */
export const detailNote = (provider: string, max: number, per: string | undefined) =>
  per ? `${provider}'s details are read for the newest row of each ${per} only, up to ${max} a read, so other rows have no numbers.` : `${provider}'s details are read for up to ${max} rows a read, so other rows have no numbers.`;
export const detailFailedNote = (provider: string) => `${provider} didn't give the details for every row this time, so some rows have no numbers.`;

/** Where a connection's calls go: its manifest's server, with its key. */
export function targetOf(input: { manifest: ConnectorManifest; connection: McpTarget["connection"]; token: string }): McpTarget | null {
  const method = mcpMethod(input.manifest);
  return method ? { manifest: input.manifest, connection: input.connection, token: input.token, url: method.url } : null;
}

/**
 * Why a key's kind can't be used, for a provider whose keys come in kinds (verify.keyKind), from the
 * verify tool's answer: one the manifest refuses, or one in neither of its lists (none named
 * included), which is never tried. Null for a kind it takes, and for a manifest that names none.
 */
export function keyKindProblem(manifest: Pick<ConnectorManifest, "connect">, data: unknown): ConnectorErrorCode | null {
  const spec = mcpMethod(manifest)?.verify.keyKind;
  if (!spec) return null;
  const kind = keyText(valueAt(data, spec.at));
  if (kind !== null && spec.allow.includes(kind)) return null;
  return kind !== null && spec.refuse.includes(kind) ? "key_kind_refused" : "key_kind_unknown";
}

/** An account as a connection stores it: one line, lower case. */
const accountOf = (v: unknown) => keyText(v)?.toLowerCase().slice(0, 200) ?? null;

/** The most accounts one sign in lists for the picker. */
const MAX_ACCOUNTS = 200;

/**
 * Every account a sign in can read, from its accounts tool: each by its exact id (one line) and its
 * name, and which ids the tool gave as numbers, so calls fill those as numbers. The whole list, so
 * a pick or a check finds any of them; only the picker shows the first MAX_ACCOUNTS. With the
 * manifest's idPrefix, only ids that start with it are accounts, each kept without it. `capped`
 * when the tool's own list reached the manifest's cap, before any was left out, so some may be
 * missing from it.
 */
async function accountsIn(session: McpSession, spec: NonNullable<McpOAuth["accounts"]>): Promise<{ ok: true; accounts: ConnectorAccount[]; numbers: ReadonlySet<string>; capped: boolean } | HookFailure> {
  const r = await session.callTool(spec.tool, spec.args ? (callArgs({ args: spec.args }, {}) ?? {}) : {});
  if (!r.ok) return r;
  const rows = valueAt(resultData(r.result), spec.rows);
  if (!Array.isArray(rows)) return failed("bad_response");
  const accounts: ConnectorAccount[] = [];
  const seen = new Set<string>();
  const numbers = new Set<string>();
  for (const row of rows) {
    const raw = valueAt(row, spec.id);
    const listed = keyText(raw);
    if (spec.idPrefix && !listed?.startsWith(spec.idPrefix)) continue;
    const id = spec.idPrefix ? listed!.slice(spec.idPrefix.length).trim() : listed;
    if (!id || id.length > 200 || seen.has(id)) continue;
    seen.add(id);
    if (typeof raw === "number" && Number.isSafeInteger(raw)) numbers.add(id);
    const label = spec.label ? keyText(valueAt(row, spec.label)) : null;
    accounts.push({ id, label: (label ?? id).slice(0, 60), detail: null });
  }
  return { ok: true, accounts, numbers, capped: spec.cap !== undefined && rows.length >= spec.cap };
}

export const mcpAccounts: AccountsHook = async (input, deps) => {
  const method = mcpMethod(input.manifest);
  const target = targetOf(input);
  const spec = method?.auth.kind === "oauth" ? method.auth.accounts : undefined;
  if (!spec || !target) return failed("query_refused");
  return withMcpSession(target, deps, async (session) => {
    const r = await accountsIn(session, spec);
    // More than the picker shows, or a tool list that stopped at its cap: some may not be listed.
    if (!r.ok) return r;
    return { ok: true as const, accounts: r.accounts.slice(0, MAX_ACCOUNTS), more: r.capped || r.accounts.length > MAX_ACCOUNTS, ...(r.capped && spec.cap ? { cappedAt: spec.cap } : {}) };
  });
};

export const mcpVerify: VerifyHook = async (input, deps) => {
  const method = mcpMethod(input.manifest);
  const target = targetOf(input);
  if (!method || !target) return failed("query_refused");
  const pick = method.auth.kind === "oauth" ? method.auth.accounts : undefined;
  return withMcpSession(target, deps, async (session) => {
    const listed = await session.listTools();
    if (!listed.ok) return listed;
    const wanted = [method.verify.tool, ...(pick ? [pick.tool] : []), ...input.manifest.produces.flatMap((p) => [...(p.mcp ? [p.mcp.tool, ...(p.mcp.detail ? [p.mcp.detail.tool] : [])] : []), ...(p.find ? [p.find.tool, ...(p.find.usage ? [p.find.usage.tool] : [])] : [])])];
    if (wanted.some((t) => !listed.tools.includes(t))) return failed("tool_missing");
    const r = await session.callTool(method.verify.tool, method.verify.args ? (callArgs({ args: method.verify.args }, {}) ?? {}) : {});
    if (!r.ok) return r;
    const data = resultData(r.result);
    // No path: the provider names no account, so the connector's own id stands for it, once the tool answered with something.
    if (!method.verify.account && (data === null || typeof data !== "object")) return failed("bad_response");
    // A kind of key that costs money, or one nobody has looked at, is turned down before anything is saved.
    const kind = keyKindProblem(input.manifest, data);
    if (kind) return failed(kind);
    if (pick) {
      // A sign in that reads several accounts: a saved connection's must be listed; a new one takes the only one, or waits for a pick.
      const accounts = await accountsIn(session, pick);
      if (!accounts.ok) return accounts;
      if (input.account) {
        const found = accounts.accounts.find((a) => a.id === input.account);
        // Not listed: gone, unless the list stopped at its cap, when the verify stream decides.
        if (!found && !(accounts.capped && method.verify.stream)) return failed("account_refused");
        // Listed, the tool's own number or text, as the list gives it (never the account saved before a pick); read directly, as the connection keeps it.
        const isNumber = found ? accounts.numbers.has(found.id) : input.connection.oauth?.accountIsNumber === true;
        const asListed: HookInput = { ...input, connection: { ...input.connection, oauth: isNumber ? { accountIsNumber: true } : {} } };
        const proved = await proveRead(session, asListed, method.verify.stream);
        if (!proved.ok) return proved;
        return { ok: true as const, account: input.account, label: found?.label ?? input.account, ...(isNumber ? { accountIsNumber: true as const } : {}) };
      }
      const only = accounts.accounts.length === 1 ? accounts.accounts[0]! : null;
      if (!only) return { ok: true as const, account: "" };
      // The only one is taken by itself, so it is proved first, as a pick is.
      const onlyIsNumber = accounts.numbers.has(only.id);
      const asOnly: HookInput = { ...input, account: only.id, connection: { ...input.connection, oauth: onlyIsNumber ? { accountIsNumber: true } : {} } };
      const provedOnly = await proveRead(session, asOnly, method.verify.stream);
      if (provedOnly.ok) return { ok: true as const, account: only.id, label: only.label, ...(onlyIsNumber ? { accountIsNumber: true as const } : {}) };
      // A login that can't read it waits for a pick, as one that sees several does, and the pick says why.
      return provedOnly.code === "account_refused" ? { ok: true as const, account: "" } : provedOnly;
    }
    const account = method.verify.account ? accountOf(valueAt(data, method.verify.account)) : input.manifest.id;
    if (!account) return failed("bad_response");
    // Check now on a saved connection: the key must still read the account it was connected for.
    if (input.account && input.account !== account) return failed("account_refused");
    const label = method.verify.label ? keyText(valueAt(data, method.verify.label)) : null;
    return { ok: true as const, account, ...(label ? { label: label.slice(0, 60) } : {}) };
  });
};

/**
 * The verify stream's call for the account, its first page only, in the verify's session: a login
 * whose role can't read it, or whose account the provider doesn't find, is account_refused, so
 * Check now and a pick catch a sign in that would read nothing. Ok with no stream named.
 */
async function proveRead(session: McpSession, input: HookInput, streamId: string | undefined): Promise<{ ok: true } | HookFailure> {
  const block = streamId ? streamOf(input.manifest, streamId)?.mcp : undefined;
  if (!block) return { ok: true };
  // The stream takes no days (the schema says so), so the day given is never sent.
  const day = new Date().toISOString().slice(0, 10);
  const args = callArgs(block, fillsFor(input, day, day, LIVE_LIMITS.maxRows, undefined));
  if (!args) return failed("query_refused");
  const r = await session.callTool(block.tool, args);
  if (!r.ok) return r.code === "role_refused" || r.code === "item_not_found" ? failed("account_refused") : r;
  const echo = echoProblem(input, resultData(r.result));
  return echo ? failed(echo) : { ok: true };
}

/**
 * Why a read's result can't be shown for the account asked for, where the manifest says each result
 * names it (accountEcho): another account named (a provider that finds an account by name as well
 * as id may answer for another) is account_refused; none named, or not as text or a number, is
 * account_unconfirmed, so a wrong path shows on the first read rather than passing unchecked. Null
 * when it names the account, or with no accountEcho or no account yet.
 */
function echoProblem(input: Pick<HookInput, "manifest" | "account">, data: unknown): ConnectorErrorCode | null {
  const path = mcpMethod(input.manifest)?.accountEcho;
  if (!path || !input.account) return null;
  const echoed = keyText(valueAt(data, path));
  if (echoed === null) return "account_unconfirmed";
  return echoed.toLowerCase() === input.account.toLowerCase() ? null : "account_refused";
}

/** The stream's key that joins on day, when it has one. */
const dayKeyOf = (stream: ProducedStream) => Object.entries(stream.joins).find(([, shared]) => shared === "day")?.[0] ?? null;

/**
 * What the stream's joins say about its keys' values, for this connection's account, how its tool
 * writes numbers, and, for a stream with money, where each row's currency is (the account's own
 * for a row that names none).
 */
function rulesOf(stream: ProducedStream, account: string, accountCurrency: string | null = null, keepUnpriced = false): RowRules {
  const joined = (key: string) => new Set(Object.entries(stream.joins).filter(([, shared]) => shared === key).map(([k]) => k));
  const block = stream.mcp;
  const money = new Set(stream.measures.filter((k) => MEANINGS[k as keyof typeof MEANINGS]?.unit === "money"));
  return {
    pageKeys: joined("page"),
    dayKeys: joined("day"),
    personKeys: joined("person"),
    account,
    timeZone: stream.timeZone ?? "UTC",
    ...(block?.numbersAsText ? { numbersAsText: true } : {}),
    ...(block?.currency
      ? { money: { currencyKey: block.currency, measures: money, minorUnits: block.minorUnits === true, ...(block.currencyDigits ? { digits: block.currencyDigits } : {}), accountCurrency, ...(keepUnpriced ? { keepUnpriced } : {}) } }
      : {}),
  };
}

/**
 * The account as a call fills it: a number when an MCP sign in's accounts tool listed it as one
 * (so a tool that takes a numeric id gets one), else the text kept on the connection.
 */
export function accountFill(input: Pick<HookInput, "account" | "connection">): string | number {
  const n = Number(input.account);
  return input.connection.oauth?.accountIsNumber && input.account !== "" && Number.isSafeInteger(n) && String(n) === input.account ? n : input.account;
}

/** The fills a read offers: its days and their first and last moments, its rows, the account, the page and the provider's id. */
function fillsFor(input: Pick<HookInput, "account" | "connection">, from: string, to: string, limit: number, page: string | undefined, timeZone = "UTC", id?: string): FillValues {
  const pageUrl = pageUrlOf(input.account, page);
  return {
    from,
    to,
    fromTime: dayStartInstant(from, timeZone),
    toTime: dayEndInstant(to, timeZone),
    limit: Math.min(limit, LIVE_LIMITS.maxRows),
    account: accountFill(input),
    ...(page ? { page } : {}),
    ...(pageUrl ? { pageUrl } : {}),
    ...(id ? { id } : {}),
  };
}

/** The longest cursor sent back: a longer one is never cut (it would be another cursor), the list stops there. */
const MAX_CURSOR = 1000;

/** The cursor a page of a list names for the next one, or null on the last page. */
function nextCursor(data: unknown, path: string): string | null {
  const v = valueAt(data, path);
  return (typeof v === "string" && v.trim()) || (typeof v === "number" && Number.isFinite(v)) ? String(v) : null;
}

/**
 * A stream's call, in one session: one call, or a list followed page by page through its cursor
 * until it ends, `limit` rows are in, or its page cap. Each page's data, and whether the list still
 * went on after the last page read (stopped early) or after the rows asked for (more).
 */
async function callPages(
  session: McpSession,
  block: McpStream,
  args: Record<string, unknown>,
  limit: number,
  otherAccount: (data: unknown) => ConnectorErrorCode | null = () => null,
  whole = false,
): Promise<{ ok: true; pages: unknown[]; stoppedEarly: boolean; more: boolean } | HookFailure> {
  const first = await session.callTool(block.tool, args);
  if (!first.ok) return first;
  const pages = [resultData(first.result)];
  // A page that answers for another account than the one asked for, or doesn't say, gives nothing (accountEcho).
  const echo = otherAccount(pages[0]);
  if (echo) return failed(echo);
  const paging = block.cursor;
  if (!paging) return { ok: true, pages, stoppedEarly: false, more: false };
  let rows = countRows(pages[0], block);
  let cursor = nextCursor(pages[0], paging.next);
  const seen = new Set<string>();
  while (cursor && rows < limit && pages.length < pagesCapOf(paging, whole)) {
    // A cursor too long to send whole: stop, saying the list may go on.
    if (cursor.length > MAX_CURSOR) return { ok: true, pages, stoppedEarly: false, more: true };
    seen.add(cursor);
    const next: Record<string, unknown> = structuredClone(args);
    placeArg(next, paging.arg, cursor);
    const r = await session.callTool(block.tool, next);
    if (!r.ok) return r;
    const data = resultData(r.result);
    const pageEcho = otherAccount(data);
    if (pageEcho) return failed(pageEcho);
    const after = nextCursor(data, paging.next);
    // A cursor named again means the server isn't paging (it may be answering the first page again):
    // that page is left out, and the list may go on.
    if (after && seen.has(after)) return { ok: true, pages, stoppedEarly: false, more: true };
    pages.push(data);
    rows += countRows(data, block);
    cursor = after;
  }
  return { ok: true, pages, stoppedEarly: !!cursor && rows < limit, more: !!cursor };
}

/** How many rows a page holds where the manifest says, for knowing when enough are in. */
const countRows = (data: unknown, block: McpStream) => {
  const list = valueAt(data, block.rows);
  return Array.isArray(list) ? list.length : 0;
};

/**
 * The rows a detail call is made for: each row whose key `from` has a value, the newest of each
 * `latestPer` where the manifest names one (by the stream's time key), at most `max` of them.
 */
function rowsToDetail(rows: readonly LiveRow[], detail: NonNullable<McpStream["detail"]>, at: string | undefined): LiveRow[] {
  const withKey = rows.filter((row) => typeof row[detail.from] === "string");
  if (!detail.latestPer || !at) return withKey;
  const newest = new Map<string, LiveRow>();
  for (const row of withKey) {
    const per = row[detail.latestPer];
    if (typeof per !== "string") continue;
    const had = newest.get(per);
    if (!had || String(row[at] ?? "") > String(had[at] ?? "")) newest.set(per, row);
  }
  return [...newest.values()];
}

/**
 * Detail calls in the session: each chosen row's numbers from its own call. Rows past the cap, and
 * every row after a call fails, keep no numbers, with a note saying which. Where the rows are
 * picked per person, only the brand's own people are detailed (`people`; none without it): anyone
 * else's rows are dropped after the read, so no call is spent on them.
 */
async function addDetails(session: McpSession, rows: LiveRow[], stream: ProducedStream, provider: string, people?: PeopleIn): Promise<string[]> {
  const detail = stream.mcp?.detail;
  if (!detail) return [];
  for (const row of rows) for (const m of Object.keys(detail.measures)) row[m] = null;
  const per = detail.latestPer;
  let eligible = rows.filter((row) => typeof row[detail.from] === "string" && (!per || typeof row[per] === "string"));
  const notes: string[] = [];
  if (per && stream.joins[per] === "person") {
    const named = [...new Set(eligible.map((row) => row[per] as string))];
    // Not knowing who is in the brand (a lookup failed) times nobody, and says so.
    const known = people && named.length ? await people(named).catch(() => null) : new Set<string>();
    if (!known) notes.push(detailFailedNote(provider));
    eligible = eligible.filter((row) => !!known && known.has(row[per] as string));
  }
  const wanted = rowsToDetail(eligible, detail, stream.at);
  const chosen = wanted.slice(0, detail.max);
  if (wanted.length < eligible.length || wanted.length > chosen.length) notes.push(detailNote(provider, detail.max, per));
  for (const row of chosen) {
    const args: Record<string, unknown> = {};
    placeArg(args, detail.arg, row[detail.from]);
    const r = await session.callTool(detail.tool, args);
    // One row gone since it was listed leaves the others to be read; any other failure stops the calls.
    if (!r.ok && r.code === "item_not_found") {
      if (!notes.includes(detailFailedNote(provider))) notes.push(detailFailedNote(provider));
      continue;
    }
    if (!r.ok) {
      notes.push(detailFailedNote(provider));
      break;
    }
    const data = resultData(r.result);
    for (const [m, path] of Object.entries(detail.measures)) row[m] = numberAt(valueAt(data, path), stream.mcp?.numbersAsText);
  }
  return notes;
}

/**
 * The account's own currency, read with the verify tool in the same session, for a stream whose
 * rows name none (a payments total in the account's default currency). Null when the manifest
 * says nowhere to find it or the tool doesn't give one, and `failed` when it couldn't be asked.
 */
async function accountCurrencyOf(session: McpSession, manifest: ConnectorManifest): Promise<{ currency: string | null; failed?: ConnectorErrorCode }> {
  const method = mcpMethod(manifest);
  if (!method?.verify.currency) return { currency: null };
  const r = await session.callTool(method.verify.tool, method.verify.args ? (callArgs({ args: method.verify.args }, {}) ?? {}) : {});
  return r.ok ? { currency: currencyCode(valueAt(resultData(r.result), method.verify.currency)) } : { currency: null, failed: r.code };
}

/** Days oldest first, a row with no day after every dated one (sort is stable, so those keep the tool's order). */
function byDayThenNone(a: unknown, b: unknown): number {
  const da = typeof a === "string" ? a : null;
  const db = typeof b === "string" ? b : null;
  if (da === null || db === null) return da === db ? 0 : da === null ? 1 : -1;
  return da.localeCompare(db);
}

/** Takes the days of a call, as days or as their first and last moments: whether a stream's numbers are for the days read or as they stand. */
const takesDays = (block: McpStream) => Object.values(block.fill ?? {}).some((f) => f === "from" || f === "to" || f === "fromTime" || f === "toTime");

/** A live read worked out before any call: where it reads, what it sends, or its answer already (nothing to read yet). */
type LivePlan =
  | { done: LiveHookResult }
  | {
      done?: undefined;
      stream: ProducedStream;
      block: McpStream;
      args: Record<string, unknown>;
      limit: number;
      dated: boolean;
      byMonth: boolean;
      lastComplete: string;
      window: { from: string; to: string; capped?: boolean };
      monthsChanged: boolean;
      period: ReadPeriod;
    };

/** One live read's window, arguments and early answers, as mcpLive works them out. Pure. */
function planLive(input: LiveInput): LivePlan {
  const { query, manifest } = input;
  const stream = streamOf(manifest, query.stream);
  const block = stream?.mcp;
  if (!stream || !block || !targetOf(input) || !stream.liveBy.includes(query.by)) return { done: failed("query_refused") };
  if (needsPage(block) && !query.page) return { done: failed("query_refused") };
  if (needsId(block) && !query.id) return { done: failed("query_refused") };
  const lastComplete = addDays(input.today, -Math.max(1, stream.lagDays));
  const asked = resolveWindow(query, lastComplete);
  const byMonth = query.by === "month";
  // A read by month covers whole months, the last one finished by the stream's last complete day.
  const months = byMonth && !asked.empty ? wholeMonths(asked.from, asked.to, lastComplete) : null;
  const window = months ? { ...asked, from: months.from, to: months.to, empty: months.empty } : asked;
  const dated = takesDays(block);
  if (window.empty && dated) {
    const from = byMonth ? monthStart(asked.from) : window.from;
    const to = byMonth ? monthEnd(asked.to) : window.to;
    return { done: { ok: true, rows: [], notes: [nothingYetNote(manifest.name, from, to, lastComplete)], period: { from, to, timeZone: stream.timeZone ?? "UTC", finalThrough: null }, more: false } };
  }
  const period = { from: window.from, to: window.to, timeZone: stream.timeZone ?? "UTC", finalThrough: window.empty ? null : window.to };
  // The cap check reads a list whole, whatever rows it asked for (HookInput.whole).
  const limit = input.whole ? rowsCapOf(stream, true) : Math.min(query.limit, rowsCapOf(stream));
  const args = callArgs(block, fillsFor(input, window.from, window.to, limit, query.page, stream.timeZone ?? "UTC", query.id));
  if (!args) return { done: failed("query_refused") };
  return { stream, block, args, limit, dated, byMonth, lastComplete, window, monthsChanged: !!months?.changed, period };
}

type InSession = { ok: true; mapped: { rows: LiveRow[]; more: boolean; unpriced: boolean; currencyFailed?: ConnectorErrorCode; unread: boolean; unreadMeasures: string[] } | null; details: string[]; stoppedEarly: boolean } | HookFailure;

/**
 * One planned read in an open session: the stream's call (page by page for a list with a cursor),
 * the account's currency only when a row names none, then any detail calls.
 */
async function readInSession(session: McpSession, input: LiveInput, plan: Exclude<LivePlan, { done: LiveHookResult }>): Promise<InSession> {
  const { stream, block, args, limit } = plan;
  const rules = (currency: string | null) => ({ ...rulesOf(stream, input.account, currency, input.keepUnpriced === true), ...(stream.at ? { atKey: stream.at } : {}) });
  const called = await callPages(session, block, args, limit, (data) => echoProblem(input, data), input.whole === true);
  if (!called.ok) return called;
  const account = called.pages.some((data) => rowsLackCurrency(data, block)) ? await accountCurrencyOf(session, input.manifest) : { currency: null };
  const read = called.pages.map((data) => streamRows(data, block, rules(account.currency)));
  // Rows that aren't where the manifest says, on any page, give none.
  if (read.some((page) => page === null)) return { ok: true, mapped: null, details: [], stoppedEarly: false };
  // Unread when some page has rows none of which holds a number at its path, and no page has one that does.
  const unread = read.some((page) => page!.unread) && read.every((page) => page!.unread || !page!.rows.length);
  // Each measure judged on its own across every page: one no row reads is flagged, though the others are read.
  const unreadMeasures = unread ? [] : unreadMeasuresOf(read.reduce((all, page) => addTallies(all, page!.tally), {}));
  const mapped = { rows: read.flatMap((page) => page!.rows), more: called.more || read.some((page) => page!.more), unpriced: read.some((page) => page!.unpriced), currencyFailed: account.failed, unread, unreadMeasures };
  // Newest first for events, before the details pick each person's latest.
  if (stream.at) mapped.rows.sort((a, b) => String(b[stream.at!] ?? "").localeCompare(String(a[stream.at!] ?? "")));
  const details = await addDetails(session, mapped.rows.slice(0, limit), stream, input.manifest.name, input.people);
  return { ok: true, mapped, details, stoppedEarly: called.stoppedEarly };
}

/** A planned read's answer from what the session read: its notes, and its rows in their order. Pure. */
function finishLive(input: LiveInput, plan: Exclude<LivePlan, { done: LiveHookResult }>, r: InSession): LiveHookResult {
  if (!r.ok) return r;
  const { manifest, query } = input;
  const { stream, block, dated, byMonth, lastComplete, window, period } = plan;
  const mapped = r.mapped;
  const notes: string[] = [];
  if (plan.monthsChanged) notes.push(wholeMonthsNote(manifest.name, window.from, window.to));
  else if (dated && window.capped) notes.push(cappedNote(manifest.name, lastComplete));
  if (!dated) notes.push(stream.shape === "numbers" ? asTheyStandNote(manifest.name) : listedNowNote(manifest.name));
  if (!mapped) return { ok: true, rows: [], notes: [...notes, noRowsNote(manifest.name)], period, more: false, unreadShape: true };
  if (r.stoppedEarly && block.cursor) notes.push(stoppedEarlyNote(manifest.name, pagesCapOf(block.cursor, input.whole === true)));
  notes.push(...r.details);
  // Only when an amount was dropped for want of its currency: a row with no amount (an empty list, a null) needs no note.
  if (block.currency && mapped.unpriced) notes.push(noCurrencyNote(manifest.name, mcpOAuthOf(manifest) ? { noun: mcpAccountNoun(manifest) ?? "account" } : undefined));
  const dayKey = dayKeyOf(stream);
  // Days or months oldest first, and only those read (a month's row is keyed by its first day);
  // anything else in the tool's own order (events newest first). A stream whose call takes no days
  // gives its numbers as they stand now, so none is cut to the days asked: each row keeps its own
  // day, oldest first, and a row with none comes after, in the tool's order.
  const rows: LiveRow[] =
    (query.by === "day" || byMonth) && dayKey
      ? dated
        ? mapped.rows.filter((row) => typeof row[dayKey] === "string" && row[dayKey]! >= window.from && row[dayKey]! <= window.to).sort((a, b) => String(a[dayKey]).localeCompare(String(b[dayKey])))
        : [...mapped.rows].sort((a, b) => byDayThenNone(a[dayKey], b[dayKey]))
      : mapped.rows;
  // Rows with none of the stream's numbers where the manifest says are flagged, and so is each measure no row reads, the rows and notes kept as they are.
  return {
    ok: true,
    rows,
    notes,
    period,
    more: mapped.more,
    ...(block.currency && mapped.unpriced ? { unpriced: true as const, ...(mapped.currencyFailed ? { currencyFailed: mapped.currencyFailed } : {}) } : {}),
    ...(mapped.unread ? { unreadShape: true as const } : {}),
    ...(mapped.unreadMeasures.length ? { unreadMeasures: mapped.unreadMeasures } : {}),
  };
}

type LiveInput = Parameters<LiveHook>[0];

export const mcpLive: LiveHook = async (input, deps) => {
  const plan = planLive(input);
  if (plan.done) return plan.done;
  const r = await withMcpSession(targetOf(input)!, deps, (session) => readInSession(session, input, plan));
  return finishLive(input, plan, r);
};

/**
 * Failures that belong to one stream's read: the others in the session still go on. Any other
 * failure (the key, the pace, the account, the provider or the network) is the whole session's,
 * so the streams after it aren't asked and give the same failure.
 */
const ONE_STREAM: ReadonlySet<ConnectorErrorCode> = new Set(["role_refused", "item_not_found", "query_refused", "bad_response", "tool_missing", "account_unconfirmed"]);

/**
 * Several streams of one connection read in one session (one initialize, one close), in the
 * order asked: a feature that needs numbers from several streams spends one session's requests on
 * them, not one session each. Each read gives its own answer. Every input names the same
 * connection, account and key.
 */
export const mcpLiveMany: LiveManyHook = async (inputs, deps) => {
  const plans = inputs.map(planLive);
  const out: LiveHookResult[] = plans.map((p) => p.done ?? failed("query_refused"));
  const pending = plans.flatMap((p, i) => (p.done ? [] : [i]));
  if (!pending.length) return out;
  const target = targetOf(inputs[pending[0]!]!)!;
  const r = await withMcpSession(target, deps, async (session) => {
    let stop: HookFailure | null = null;
    for (const i of pending) {
      const plan = plans[i] as Exclude<LivePlan, { done: LiveHookResult }>;
      const read: InSession = stop ?? (await readInSession(session, inputs[i]!, plan));
      if (!read.ok && !ONE_STREAM.has(read.code)) stop = read;
      out[i] = finishLive(inputs[i]!, plan, read);
    }
    return { ok: true as const };
  });
  // The session didn't open: every read waiting on it gives that failure.
  if (!r.ok) for (const i of pending) out[i] = r;
  return out;
};

export const mcpCollect: CollectHook = async (input, deps) => {
  const { ask } = input;
  const stream = ask.stream;
  const block = stream.mcp;
  const zone = stream.timeZone ?? "UTC";
  const keepDays = stream.collect.keepDays;
  const newest = newestDue(ask.now, zone, Math.max(1, stream.lagDays), MCP_COLLECT_HOUR);
  const base: CollectResult = { days: [], newest, moreDue: false, nextDueMs: nextAt(ask.now, zone, MCP_COLLECT_HOUR, 0).getTime(), reachFrom: null, timeZone: zone, probed: false, hold: null, failure: null };
  const target = targetOf(input);
  const dayKey = dayKeyOf(stream);
  if (!block || !target || !dayKey) return { ...base, failure: failed("query_refused") };
  if (!ask.canStart()) return { ...base, moreDue: true };
  // Days kept before they were final (not listed yet) are read again, oldest first, ahead of new ones.
  const plan = planDays(ask.cursor, newest, { keepDays, maxDays: Math.min(keepDays, LIVE_LIMITS.maxRows), rereadThrough: newest });
  if (!plan.length) return base;
  const sorted = plan.map((p) => p.day).sort();
  const from = sorted[0]!;
  const to = sorted.at(-1)!;
  const args = callArgs(block, fillsFor(input, from, to, daysIn(from, to), undefined, zone));
  if (!args) return { ...base, failure: failed("query_refused") };

  const r = await withMcpSession(target, deps, (session) => session.callTool(block.tool, args));
  if (!r.ok) return { ...base, failure: r };
  const echo = echoProblem(input, resultData(r.result));
  if (echo) return { ...base, failure: failed(echo) };
  const mapped = streamRows(resultData(r.result), block, rulesOf(stream, input.account));
  // Rows that aren't where the manifest says are never kept as days with no numbers.
  if (!mapped) return { ...base, failure: failed("bad_response") };
  const byDay = new Map(mapped.rows.filter((row) => typeof row[dayKey] === "string").map((row) => [String(row[dayKey]), row] as const));
  // A tool that has more rows than it sent covers only the days it listed: the rest are read on the
  // next run, never kept as days with no numbers.
  const listed = [...byDay.keys()].sort();
  if (mapped.more && !listed.length) return { ...base, failure: failed("bad_response") };
  const covers = (day: string) => !mapped.more || (day >= listed[0]! && day <= listed.at(-1)!);
  const out: CollectResult = { ...base };
  const settled = addDays(newest, -MCP_SETTLE_DAYS);
  for (const day of sorted) {
    if (!covers(day)) {
      out.moreDue = true;
      continue;
    }
    const row = byDay.get(day);
    const totals: Record<string, number | null> = {};
    for (const m of stream.measures) totals[m] = row && typeof row[m] === "number" ? (row[m] as number) : null;
    out.days.push({ day, final: day <= settled, docs: [{ by: "day", totals, rows: [], more: false }] });
  }
  return out;
};
