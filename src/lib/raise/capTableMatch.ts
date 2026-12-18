import { readByUse, whoReadsUse, type UseResult } from "@/lib/connectors/byUse";
import { MANIFESTS } from "@/lib/connectors/manifests";
import { listConnectors } from "@/lib/connectors/registry";
import { CAP_MEANINGS_MATCHED, capPlaceMatches, capPlacesThatCouldMatch, capValuesOf, type CapPlace, type CapValue } from "@/lib/raise/capFigures";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";

export type { CapPlace } from "@/lib/raise/capFigures";

/**
 * Keeps a brand's cap table figures out of what Vizzy writes to decks, investor updates, FAQ
 * answers and room answers, by matching the brand's own current figures from its cap table tool
 * (the owner's choice: numbers, never words, so ordinary words never block a write). It is the one
 * place raise code reads a cap table, and it gives back only where a figure matched, never the
 * figure or which one it was (src/lib/raise/capTableStaysOut.test.ts holds both). The matching
 * itself is capFigures.ts.
 *
 * - It reads only when a place holds a figure new to it that could match (capPlacesThatCouldMatch,
 *   with every reading counted, money from a code that is a word too as well, so the exact check
 *   decides for anyone who can read the cap table) and this copy offers a connector that gives the cap table (its switch on), so most writes, a
 *   layout change among them, never read. It reads through readByUse, all of a
 *   connection's cap table streams at once, as the cap_table_check job: every connected connection
 *   that gives `equity.cap_table`, whatever members and Vizzy may read, so taking those grants away
 *   never turns the check off. The figures read are kept in this server's memory for a minute per
 *   brand, never written anywhere.
 * - Only someone who can read the cap table themselves (an admin, or a member when every cap table
 *   connection has the members grant) is ever checked against it. Anyone else (a member, or Vizzy
 *   writing for one) never reaches the tool: each place holding a new figure that could match is
 *   refused as it is, with nothing compared, so nothing about the figures can be learned by trying.
 * - Only Carta's own failures, on a closed list (TOOLS_OWN: its errors, outages and throttling, a
 *   stream it refused, a pause its own failures set, a stream it answered in a shape we can't read,
 *   or where one of the figures this check matches isn't read, flagged unreadShape or
 *   unreadMeasures and logged as unread_shape, and a list still going on after the check read it
 *   whole, logged as cut_short), match nothing, so the write goes through
 *   unchecked (the owner accepted that), with one log line of the tool's host and the code. Every
 *   other failure fails closed, with words that say what to do: YouGrow's own limit or read, a sign
 *   in that needs renewing, a connection a person paused, this copy's own settings and caps (an
 *   address our own check refuses, a cap table bigger than it reads), and any code the list doesn't
 *   know.
 * - Writes at once on a cold memory share one read per brand.
 */

/** The use a cap table tool gives. */
export const CAP_TABLE_USE = "equity.cap_table";

/** How long a brand's figures are kept in memory. */
const KEEP_MS = 60_000;
/** The most brands kept at once. */
const KEEP_BRANDS = 1_000;

/** The words for a check that couldn't run, as YouGrow's own limit or read stopped it: one that passes in a minute. */
export const CAP_UNCHECKED_WORDS = "We couldn't check the numbers against your cap table just now. Try again in a minute.";

/** Who may read the brand's cap table: the tools that give one (none: nothing to check), and whether members may read each. */
export interface CapAccess {
  connectors: string[];
  members: boolean;
}

export interface CapMatchDeps {
  db?: FirestoreLike;
  /** The read (tests pass their own): readByUse as the cap_table_check job by default. */
  read?: (ctx: TenantContext) => Promise<UseResult>;
  /** Who may read the cap table, for a person who isn't an admin (tests pass their own): whoReadsUse by default. */
  access?: (ctx: TenantContext) => Promise<CapAccess>;
  log?: (line: string, detail: { host: string; code: string }) => void;
  now?: () => number;
  /** Whether this copy offers a connector that gives the cap table now (tests pass their own): its switch on and a way to connect it ready. */
  offered?: () => boolean;
}

/**
 * Why a write can't take a number, by its code: `cap_table`, it matches a cap figure; `cap_unchecked`,
 * the check couldn't run; `cap_readers_only`, the person can't read the cap table, so nothing was
 * compared.
 */
export type CapIssueCode = "cap_table" | "cap_unchecked" | "cap_readers_only";

/** Where a write can't take a number, in the same words whichever figure it was, or null for the whole write. Never the figure. */
export interface CapTableIssue {
  where: string | null;
  code: CapIssueCode;
  /** In words, for the person and Vizzy: "That number matches a figure in your cap table from Carta. ..." */
  words: string;
}

/** The figures read (with the tool named when some of its figures went unread), or why the write waits, in words for the person. */
type Got = { values: CapValue[]; unchecked?: string } | { closed: string };
/** A brand's figures in memory: when read, and the streams the tool itself refused that read, if any. */
type Kept = { at: number; values: CapValue[]; refused: string[]; unchecked?: string };
const memo = new WeakMap<object, Map<string, Kept>>();
/** The read under way for each brand, so writes at once on a cold memory share one read. */
const reading = new WeakMap<object, Map<string, Promise<Got>>>();
const DEFAULT_KEY = {};

const hostOf = (connectorId: string): string => {
  const url = MANIFESTS.find((m) => m.id === connectorId)?.connect.map((c) => ("url" in c && typeof c.url === "string" ? c.url : null)).find(Boolean);
  try {
    return url ? new URL(url).host : connectorId;
  } catch {
    return connectorId;
  }
};

/**
 * Carta's own failures, the only ones a write goes through unchecked on (the owner accepted that):
 * its errors and outages, its throttling, and a stream it refused for the login's role, the item,
 * the plan or the account it named. `network` is only a failure reaching Carta (refused, reset, a
 * name that doesn't resolve): an address our own check refuses is address_private, and the URL,
 * host and port checks host_not_allowed. A
 * connection paused by failures is the tool's too, but only when the failure that paused it is one
 * of these.
 * Every other failure, ours or one this list doesn't know, stops the write with words that say what
 * to do. That includes body_too_large: the cap is this copy's own (the manifest's maxBytes).
 */
const TOOLS_OWN: ReadonlySet<string> = new Set(["provider_error", "bad_response", "unread_shape", "cut_short", "redirect_refused", "timeout", "network", "rate_limited", "role_refused", "item_not_found", "plan_refused", "account_unconfirmed"]);
/**
 * Of those, a stream the tool itself answers the same way on the next read: the login can't see it,
 * the item isn't there, the plan doesn't include it, the tool answers in a shape this connector
 * doesn't read (unread_shape), or a list goes on past what the check reads whole (cut_short). A read
 * whose only failures are these is kept for the minute like a whole one. An account the tool didn't
 * confirm is never kept.
 */
const TOOL_REFUSED: ReadonlySet<string> = new Set(["role_refused", "item_not_found", "plan_refused", "unread_shape", "cut_short"]);
/** Ours, and gone by the next write: our own limit, an error in our own read, a connection gone or changed under the read. */
const PASSING: ReadonlySet<string> = new Set(["busy", "failed", "disconnected", "not_found", "part_ended", "people_unavailable"]);
/** A sign in the tool turned down or we can't open: an admin connects again. */
const SIGN_IN: ReadonlySet<string> = new Set(["secret_unopenable", "token_refused", "signin_again", "signin_refused"]);

/** Whether this copy offers any connector that gives the cap table now: with none, nothing is read and nothing is asked of Firestore. */
const capTableOffered = (): boolean => listConnectors().some((m) => m.uses.includes(CAP_TABLE_USE));

const nameOf = (connectorId: string | undefined): string => MANIFESTS.find((m) => m.id === connectorId)?.name ?? "your cap table tool";

/** The other way on: what a person can do when the check can't run, beside the step each closed refusal names. */
const TAKE_OUT = ", or take the number out.";
/**
 * The words for each failure that stops the write, naming the tool, each saying who can fix it and
 * how, or that the person can take the number out (the help page quotes each for Carta).
 */
export const CAP_CLOSED_WORDS = {
  paused: (connector: string) => `We can't check the numbers against your cap table while ${connector} is paused. An admin can resume it on Connected${TAKE_OUT}`,
  signIn: (connector: string) => `We can't check the numbers against your cap table, as the sign in for ${connector} needs renewing. An admin can connect it again on Connected${TAKE_OUT}`,
  company: (connector: string) =>
    `We can't check the numbers against your cap table, as ${connector} couldn't confirm the company picked: it found none, found more than one, or answered for another. An admin can pick the company again on Connected or sign in again${TAKE_OUT}`,
  tooBig: (connector: string) => `We can't check the numbers against your cap table, as the ${connector} cap table is bigger than this copy of YouGrow reads. Ask whoever runs your copy to raise the limit${TAKE_OUT}`,
  organisation: (connector: string) => `We can't check the numbers against your cap table, as your organisation's ${connector} connection needs attention. An owner of your organisation can fix it${TAKE_OUT}`,
  cantRead: (connector: string) => `We can't check the numbers against your cap table, as this copy of YouGrow can't read ${connector} just now. Ask whoever runs your copy${TAKE_OUT}`,
} as const;

/** Why a failure stops the write, in words that say what to do, or null when it is the tool's own and the write goes unchecked. */
function closedWords(f: UseResult["failed"][number]): string | null {
  const connector = nameOf(f.connectorId);
  if (f.ours) return CAP_UNCHECKED_WORDS;
  if (f.code === "paused") {
    // A pause the tool's own failures set is the tool's only when what set it is the tool's own; a
    // pause our own failure set (query_refused five times) waits with that failure's words.
    if (f.pausedBy === "failures" && f.pausedFor && f.pausedFor !== "paused") return TOOLS_OWN.has(f.pausedFor) ? null : closedWords({ ...f, code: f.pausedFor, pausedBy: undefined, pausedFor: undefined });
    return CAP_CLOSED_WORDS.paused(connector);
  }
  if (TOOLS_OWN.has(f.code)) return null;
  if (PASSING.has(f.code)) return CAP_UNCHECKED_WORDS;
  if (SIGN_IN.has(f.code)) return CAP_CLOSED_WORDS.signIn(connector);
  // The company read isn't the one picked: answered for another, not found, or more than one found for its id (Carta's ambiguous).
  if (f.code === "account_refused") return CAP_CLOSED_WORDS.company(connector);
  if (f.code === "body_too_large") return CAP_CLOSED_WORDS.tooBig(connector);
  if (f.code === "source_broken" || f.code === "source_paused") return CAP_CLOSED_WORDS.organisation(connector);
  return CAP_CLOSED_WORDS.cantRead(connector);
}

/** The brand's cap figures: from memory for a minute, else from the read under way, else read. Closed when our own limit or read stopped it. */
async function capValues(ctx: TenantContext, deps: CapMatchDeps): Promise<Got> {
  const key = deps.read ?? deps.db ?? DEFAULT_KEY;
  const now = deps.now?.() ?? Date.now();
  const byBrand = memo.get(key) ?? new Map<string, Kept>();
  memo.set(key, byBrand);
  const had = byBrand.get(ctx.tenantId);
  if (had && now - had.at < KEEP_MS) return { values: had.values, ...(had.unchecked ? { unchecked: had.unchecked } : {}) };
  const under = reading.get(key) ?? new Map<string, Promise<Got>>();
  reading.set(key, under);
  const shared = under.get(ctx.tenantId);
  if (shared) return shared;
  const read = readCapValues(ctx, deps, byBrand, now).finally(() => under.delete(ctx.tenantId));
  under.set(ctx.tenantId, read);
  return read;
}

/** One read of the brand's cap figures, kept in memory when it is whole or only streams the tool itself refused failed. */
async function readCapValues(ctx: TenantContext, deps: CapMatchDeps, byBrand: Map<string, Kept>, now: number): Promise<Got> {
  const log = deps.log ?? ((line, detail) => console.warn(line, detail));
  let r: UseResult;
  try {
    r = await (deps.read ?? ((c: TenantContext) => readByUse(c, CAP_TABLE_USE, { measures: CAP_MEANINGS_MATCHED, by: "day", period: "last_7_days", across: true }, { db: deps.db, job: "cap_table_check" })))(ctx);
  } catch {
    log("[raise] cap table check couldn't read, so the write waits", { host: "unknown", code: "failed" });
    return { closed: CAP_UNCHECKED_WORDS };
  }
  // A stream the tool answered in a shape we can't read is the tool's own failure, with its own code:
  // the write goes unchecked on it, with its log line, and the read is kept for the minute, as the
  // tool would answer the same way again. So is one where a figure the check matches isn't read,
  // judged one measure at a time (the stream's other figures are still matched).
  const matched: ReadonlySet<string> = new Set(CAP_MEANINGS_MATCHED);
  const unread = r.reads
    .filter((x) => x.unreadShape || x.unreadMeasures?.some((m) => matched.has(m)))
    .map((x) => ({ connectionId: x.connectionId, connectorId: x.connectorId, code: "unread_shape", stream: x.stream }));
  // A list that still goes on after it was read whole (more than CHECK_ROWS rows or MCP_MAX_PAGES
  // pages, the tool named a page it had already given, or a cursor longer than 1,000 characters) is
  // checked only in part: like a shape we can't read, the write goes through with the notice and its
  // own log line, as a company too big to read whole would otherwise be stopped for good.
  const cut = r.reads.filter((x) => x.more).map((x) => ({ connectionId: x.connectionId, connectorId: x.connectorId, code: "cut_short", stream: x.stream }));
  const failed: UseResult["failed"] = [...r.failed, ...unread, ...cut];
  const closed = failed.map(closedWords);
  // One line per check for each host and code, not one per stream: every stream of an unconfirmed account fails alike.
  const said = new Set<string>();
  failed.forEach((f, i) => {
    const line = closed[i] ? "[raise] cap table check couldn't read, so the write waits" : "[raise] cap table check read nothing from the tool, so the write goes unchecked";
    const detail = { host: f.connectorId ? hostOf(f.connectorId) : "unknown", code: f.code };
    const key = `${line}\n${detail.host}\n${detail.code}`;
    if (said.has(key)) return;
    said.add(key);
    log(line, detail);
  });
  const why = closed.find((w) => w !== null);
  if (why) return { closed: why };
  const values = capValuesOf(r.reads);
  // Every failure left is the tool's own, so the write goes through with that part unchecked: say which tool, so the person is told.
  const unchecked = failed.length ? nameOf(failed[0]!.connectorId) : undefined;
  // A whole read is kept, and one whose only failures are streams the tool itself refused, noting
  // which: reading again would only be refused again. Any other failure of the tool's is asked again
  // on the next write, and ours never reaches here.
  if (failed.every((f) => f.stream && TOOL_REFUSED.has(f.code))) {
    for (const [brand, kept] of byBrand) if (now - kept.at >= KEEP_MS || byBrand.size >= KEEP_BRANDS) byBrand.delete(brand);
    byBrand.set(ctx.tenantId, { at: now, values, refused: failed.map((f) => f.stream!), ...(unchecked ? { unchecked } : {}) });
  }
  return { values, ...(unchecked ? { unchecked } : {}) };
}

/** The words for a matched figure, the same whichever figure it was. No dashes, never the figure. */
export function capTableWords(connector: string): string {
  return `That number matches a figure in your cap table from ${connector}. Cap table figures stay out of decks, updates, FAQ answers and room answers. Take that number out.`;
}

/**
 * The words a write carries when it went through with some of the cap table unread, as the tool
 * itself couldn't be read (its errors, its outage, a stream it refused or answered in a shape this
 * copy doesn't read): the person is told, wherever the write's result shows, and Vizzy relays it. No dashes.
 */
export function capNotCheckedWords(connector: string): string {
  return `We couldn't check the numbers against your cap table in ${connector} just now, so this went through unchecked. Check any figures before you share it.`;
}

const TAKE_OUT_OR_ASK = " Take the number out, or ask an admin.";
/** The words for a place a person who can't read the cap table asked for a number in: nothing was compared. */
export function capReadersOnlyWords(connector: string): string {
  return `Vizzy can't write this number here for you. Numbers like it are checked against your cap table in ${connector} first, and only someone who can read that connection can have them checked.${TAKE_OUT_OR_ASK}`;
}

/**
 * A refusal's words where the person can't take the number out themselves: a deck Vizzy drafts,
 * where nothing is saved to change, and an update whose lines with the number were already left out.
 * The step that is theirs stays (an admin resumes the tool, try again in a minute, ask an admin);
 * taking the number out goes.
 */
export function capWordsWithoutTakeOut(words: string): string {
  if (words.endsWith(TAKE_OUT)) return `${words.slice(0, -TAKE_OUT.length)}.`;
  if (words.endsWith(TAKE_OUT_OR_ASK)) return `${words.slice(0, -TAKE_OUT_OR_ASK.length)} Ask an admin.`;
  return words;
}

/**
 * Where a write can't take a number. `before` is what each place held before the write
 * (CapPlace.key), whose figures never block. Empty when nothing could match, nothing matches, this
 * copy offers no connector that gives a cap table (nothing is read then, not even Firestore), no
 * connection gives one, or the tool itself couldn't be read. For a person who can't read
 * the cap table, each place holding a new figure that could match, with nothing read. One issue with
 * no place when the check couldn't run.
 */
export async function capTableIssues(ctx: TenantContext, write: { places: readonly CapPlace[]; before?: readonly CapPlace[] }, deps: CapMatchDeps = {}): Promise<CapTableIssue[]> {
  return (await capTableCheck(ctx, write, deps)).issues;
}

/** The check's answer: where the write can't take a number, and, when it goes through with part of the cap table unread, the words that tell the person. */
export interface CapTableCheck {
  issues: CapTableIssue[];
  /**
   * capNotCheckedWords when some of the tool's figures went unread (its own failure), else null. A
   * caller that refuses on an issue saves nothing, so has nothing to tell; one that leaves out the
   * places that matched and saves the rest shows it with the write's result.
   */
  notice: string | null;
}

/**
 * capTableIssues, and the notice for a write that goes through unchecked in part: a write holding a
 * number that could match, read when the tool itself failed on some or all of the cap table. Every
 * caller shows the notice with the write's result, and Vizzy relays it.
 */
export async function capTableCheck(ctx: TenantContext, write: { places: readonly CapPlace[]; before?: readonly CapPlace[] }, deps: CapMatchDeps = {}): Promise<CapTableCheck> {
  const before = write.before ?? [];
  const none: CapTableCheck = { issues: [], notice: null };
  // For someone who can read the cap table every reading could match, so the exact check decides.
  if (!capPlacesThatCouldMatch(write.places, before, { reader: true }).length || !(deps.offered ?? capTableOffered)()) return none;
  if (ctx.role !== "admin") {
    let access: CapAccess;
    try {
      access = await (deps.access ?? ((c: TenantContext) => whoReadsUse(c, CAP_TABLE_USE, { db: deps.db })))(ctx);
    } catch {
      return { issues: [{ where: null, code: "cap_unchecked", words: CAP_UNCHECKED_WORDS }], notice: null };
    }
    if (!access.connectors.length) return none;
    // Someone who can't read the cap table never reaches it: the place is refused with nothing compared.
    // Money from a code that is a word too counts for them only with a per share word near it ("Strike price: PHP 45").
    if (!access.members) return { issues: capPlacesThatCouldMatch(write.places, before).map((p) => ({ where: p.where, code: "cap_readers_only", words: capReadersOnlyWords(access.connectors[0]!) })), notice: null };
  }
  const got = await capValues(ctx, deps);
  if ("closed" in got) return { issues: [{ where: null, code: "cap_unchecked", words: got.closed }], notice: null };
  const issues: CapTableIssue[] = capPlaceMatches(write.places, before, got.values).map((m) => ({ where: m.where, code: "cap_table", words: capTableWords(m.connector) }));
  return { issues, notice: got.unchecked ? capNotCheckedWords(got.unchecked) : null };
}

/** Issues as lines for a refusal: "slides.3.headline: That number matches ...", or the words alone for the whole write. */
export const capTableIssueLines = (issues: readonly CapTableIssue[]): string[] => issues.map((i) => (i.where ? `${i.where}: ${i.words}` : i.words));
