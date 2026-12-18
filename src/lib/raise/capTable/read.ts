import { givesUse, readByUse, type UseDeps, type UseRead, type UseResult } from "@/lib/connectors/byUse";
import { mcpAccountNoun, type ConnectorManifest } from "@/lib/connectors/manifest";
import type { ConnectorActor } from "@/lib/connectors/grants";
import { getConnector, listConnectors } from "@/lib/connectors/registry";
import { readLiveManyFor, type ServiceDeps } from "@/lib/connectors/service";
import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { CAP_MATCHED, capAnswerValues, type CapValue } from "./match";
import { forTenant, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isRaiseCapTableEnabled } from "./flags";

/**
 * The brand's cap table totals for the Raise kit (RAISE_CAP_TABLE_ENABLED), read live through the
 * equity.cap_table use (readByUse, ADR-0019) when the Room tab or an application asks, and never
 * kept by this read: nothing here writes to the room, an item, an application or anywhere else. The
 * Raise kit never names the tool: every number is asked for by meaning, and the tool's name comes
 * from the connection (the connector's own name), for "From <tool>" lines.
 *
 * - One read is one read by use across the tool's lists (UseAsk.across): one session with the tool
 *   and one outcome on the connection's health, from the brand's connections that give the cap
 *   table and feed planning (members and Vizzy may both read them). With several, the first that
 *   answered is used.
 * - The brand's own connections are looked at first: a brand with no cap table to read never reads
 *   the tool and is never counted against our own limit (CAP_TABLE_LIMIT), which stops a brand
 *   opening the tab over and over from reading its tool each time: a read over it says busy and
 *   reads nothing. So does the tool's own: a read it turns away as busy says busy too.
 * - A read under way for the same brand and the same reader is shared: the same person's page and
 *   save asking at once read the tool once, and a read a save stopped waiting for still answers the
 *   page that asks again, counted once. Each reader reads with their own access, so a person and
 *   Vizzy never share a read.
 * - A brand with a cap table connection that couldn't be read whole just now, for any reason (no
 *   company chosen, members and Vizzy not both given it, our limit, the tool's, a list refused or cut
 *   short, an error), is never read as having no cap table: it is unread, or read with `whole` false.
 * - A list the tool's role refused says so on its own part (the tool's roles can hide one list but
 *   not another). A sign in that ended, or one that can't read the company picked any more (or a
 *   list answered for another company), stops the whole read: the connection needs attention.
 * - Rows are read by the keys the stream joins on (day) and its own key names (kind, currency,
 *   plan). A round is its kind and the day it closed, never a name.
 * - Each read runs as whoever asked, a person on the Room tab or an application, or Vizzy in the
 *   chat: their own access to the connection is checked, and the connection's log gets a row naming
 *   them, as Vizzy's own reads do. The row says what was read, never a figure.
 */

export const CAP_TABLE_USE = "equity.cap_table" as const;

/**
 * Our own limit on a brand's cap table reads. A whole read is one session with the tool, about 12
 * requests (opening it, a call for each of its 7 lists and a next page or two, closing it), and the
 * cap table tool allows 120 a minute and 1,800 an hour for a connection: 6 reads a minute and 60 an
 * hour stay well under both, with room left for Vizzy's own reads in the chat.
 */
export const CAP_TABLE_LIMIT: RateLimitConfig = { prefix: "raise_cap_table", burstLimit: 6, hourlyLimit: 60 };

/**
 * The parts read, each by the first meaning its list gives: every part is one of the tool's lists.
 * The price per share (fmv) is read only to match an application answer's figures: its rows name no
 * share class, so it isn't shown.
 */
export const CAP_TABLE_PARTS = {
  totals: ["capFullyDiluted"],
  classes: ["capAuthorizedShares"],
  pool: ["capPoolReserved", "capPoolAvailable"],
  rounds: ["capCashRaised", "capCashRaisedEntries"],
  values: ["capPostMoney"],
  convertibles: ["capConvertiblesInvested", "capSafeCount", "capNotesOutstanding"],
  fmv: ["capFmvPerShare"],
} as const satisfies Record<string, readonly MeaningKey[]>;
export type CapTablePart = keyof typeof CAP_TABLE_PARTS;
const PARTS = Object.keys(CAP_TABLE_PARTS) as CapTablePart[];

/**
 * The measures whose numbers a check compares: D1's matched meanings, and each round's cash, which D2
 * adds, with its count of entries, which says whether all of it was read. A list that gives one of
 * these in a form the connector can't read is read in part; any other measure it leaves out (such as
 * a count of SAFEs, which the tool gives only for a company that has them) leaves the read whole.
 */
const CAP_SHAPE_MEASURES: ReadonlySet<string> = new Set<string>([...CAP_MATCHED, ...CAP_TABLE_PARTS.rounds]);

/** Every number one read asks for, by meaning, across the tool's lists. */
export const CAP_TABLE_MEASURES: readonly MeaningKey[] = PARTS.flatMap((p) => CAP_TABLE_PARTS[p]);

/** The most rows asked of each list: share classes, plans and rounds are each a short list. */
const ROWS = 100;

/** A round's kind, as the tool gives it: a priced round, or a block of SAFEs or notes. */
export type CapRoundKind = "priced" | "convertible" | null;

/**
 * The latest round the tool lists: its kind, the day it closed and the cash it raised, in the
 * currency the tool names first. A round raised in two currencies gives its first only, never a sum,
 * so its words always name that currency and never call it the round's total.
 */
export interface CapRound {
  kind: CapRoundKind;
  closed: string | null;
  cashRaised: number | null;
  currency: string | null;
}

/** The latest priced round's post money valuation, in its own currency, and the day that round closed. */
export interface CapValuation {
  closed: string | null;
  postMoney: number;
  currency: string | null;
}

export interface CapTableFigures {
  fullyDiluted: number | null;
  /** How many share classes the tool lists. */
  shareClasses: number | null;
  /** The option pool across the top equity plans in force: a total is null when a plan lacks its figure. */
  pool: { reserved: number | null; available: number | null } | null;
  latestRound: CapRound | null;
  /** From the latest priced round with one, even when a block of SAFEs or notes closed after it. */
  valuation: CapValuation | null;
  /** How many rounds and blocks the tool lists. */
  rounds: number | null;
  /**
   * The cash raised in every round the tool lists, summed: only when the whole list was read (none
   * left out, none with its cash dropped for want of a currency), every round with cash lists exactly
   * one entry of it (capCashRaisedEntries) and names it in one currency, and there are two or more.
   */
  raisedToDate: { total: number; currency: string; rounds: number } | null;
  convertibles: { invested: number | null; currency: string | null; safes: number | null; notesOutstanding: number | null } | null;
}

/**
 * Why a read, or one part of it, gave nothing. A person has to act on most: the tool's role can't
 * see it, the sign in ended, the sign in can't see the company picked any more (or the tool answered
 * for another), the tool didn't say which company it answered for, a person paused the connection,
 * it isn't given to members and Vizzy, the tool is off on this copy, or another lasting failure
 * (`lasting`, in the connectors' own words for its code). The rest pass: the tool asked YouGrow to
 * slow down (`slowed`, reads start again by themselves), our own limit or the connection's (`busy`),
 * or a failure that may not happen again (`failed`).
 */
export type CapTableWhy =
  | "role_refused"
  | "signin_again"
  | "account_refused"
  | "account_unconfirmed"
  | "paused"
  | "no_read_grant"
  | "connector_off"
  | "lasting"
  | "slowed"
  | "busy"
  | "failed";

export type CapTable =
  | { state: "off" }
  | { state: "busy" }
  /** No connection gives the cap table and feeds planning. */
  | { state: "none" }
  /** A cap table tool is signed in, but the company it reads isn't chosen yet. `noun` is the tool's word for it. */
  | { state: "unpicked"; connector: string; noun: string }
  | {
      state: "read";
      connector: string;
      connectionId: string;
      /** The day the totals are as of: the tool's own, else today (UTC). */
      asOf: string;
      figures: CapTableFigures;
      /** Parts the tool gave nothing for, and why. */
      refused: Partial<Record<CapTablePart, CapTableWhy>>;
      /** Every figure read, to match an application answer's figures against (match.ts). Never stored. */
      values: CapValue[];
      /** Every number read, in every row of every list, and each total: what the hold matches (match.ts capHoldsIn). Never stored. */
      numbers: number[];
      /** Every count read (no money), at any size, in every row: one copied at face value is never flagged (match.ts capCountForms). Never stored. */
      counts?: number[];
      /** Every list the connection gives answered in full: none refused, failed, cut short or with money dropped for want of a currency. */
      whole: boolean;
      /** True when a list gave money with no currency, which couldn't be read (capUnpriced). */
      unpriced?: boolean;
      /** True when a round lists its cash raised in more than one entry, of which only the first is read (capCashRaisedEntries). */
      split?: boolean;
      /**
       * Lists that answered with some of their rows or numbers missing and no failure to say why: cut
       * short (more rows than one read takes), or in a shape the connector doesn't read, whole
       * (unreadShape) or for one of the cap table's measures (unreadMeasures). Never whole.
       */
      missing?: Partial<Record<CapTablePart, "cut" | "shape">>;
      /**
       * True when the count of SAFEs couldn't be read: the tool left it out, or gave it in a form the
       * connector doesn't read. The read stays whole (a company with notes or ASAs has none), and the
       * hold keeps a number right before a SAFE word out of brand search (capSafeCountIn).
       */
      safesUnread?: true;
    }
  /**
   * Nothing read. `noun` is the tool's word for what its sign in picks (company), for the words;
   * `code`, a lasting failure's own code; `minutes`, how long until a pause the tool's limit set ends,
   * when known.
   */
  | { state: "unread"; connector: string; why: CapTableWhy; noun?: string; code?: string; minutes?: number };

export interface CapTableDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The connectors' transport, limits and log (tests pass a fake server's). */
  connectors?: Pick<ServiceDeps, "transport" | "limit" | "log">;
  /** The read by use (tests pass their own). */
  read?: typeof readByUse;
  /** The manifest for a connector id (tests pass their own). */
  manifestOf?: (connectorId: string) => ConnectorManifest | null;
  /** Our own limit (tests pass their own). */
  limited?: (ctx: TenantContext) => Promise<boolean>;
  /** The live read of the tool's lists together, as whoever asked (tests pass their own). */
  liveMany?: typeof readLiveManyFor;
  /** The brand's cap table connections (tests pass their own). */
  connections?: (ctx: TenantContext) => Promise<readonly CapConnection[]>;
}

/** Vizzy reading for the person whose role its signed token carries; a token with no role reads as a member. */
export function vizzyActor(ctx: Pick<TenantContext, "role">): ConnectorActor {
  return { kind: "agent", agent: "vizzy", forRole: ctx.role === "admin" ? "admin" : "member" };
}

const SIGN_IN_CODES: ReadonlySet<string> = new Set(["signin_again", "token_refused", "signin_refused"]);
const OWN_CODES: ReadonlySet<string> = new Set(["role_refused", "account_refused", "account_unconfirmed", "paused", "no_read_grant", "connector_off", "busy"]);
/** Failures that may not happen again: the tool slow or down, a network fault, an answer it couldn't read. */
const PASSING_CODES: ReadonlySet<string> = new Set(["timeout", "network", "provider_error", "bad_response", "body_too_large", "failed"]);

/**
 * A failure's code in the Raise kit's words: the one place a code from the connectors is read, so a
 * new code is a lasting failure in the connectors' own words until it is given its own. Pure.
 */
export function capTableWhy(code: string): CapTableWhy {
  if (OWN_CODES.has(code)) return code as CapTableWhy;
  if (code === "rate_limited") return "slowed";
  if (SIGN_IN_CODES.has(code)) return "signin_again";
  return PASSING_CODES.has(code) ? "failed" : "lasting";
}

/** Which of several reasons to show: the one a person must act on first, then the rest. */
export const CAP_TABLE_WHY_FIRST: readonly CapTableWhy[] = ["signin_again", "account_refused", "account_unconfirmed", "connector_off", "paused", "no_read_grant", "lasting", "role_refused", "slowed", "failed", "busy"];

const num = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: string | null | undefined): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (v: string | null | undefined): string | null => (typeof v === "string" && DAY.test(v.slice(0, 10)) ? v.slice(0, 10) : null);

/** The tool's kind of round in the Raise kit's words: share_class is a priced round, note_block a block of SAFEs or notes. */
export function capRoundKind(kind: string | null | undefined): CapRoundKind {
  if (kind === "share_class") return "priced";
  if (kind === "note_block") return "convertible";
  return null;
}

/** Rows by the day they closed, oldest first; rows with no day are left out. */
const byDay = (rows: UseRead["rows"]) => rows.filter((r) => dayOf(r.keys.day)).sort((a, b) => dayOf(a.keys.day)!.localeCompare(dayOf(b.keys.day)!));

/** Every figure, or none: a total missing one of its parts would be wrong, so it isn't given. */
const totalOf = (vals: Array<number | null>): number | null => (vals.length && vals.every((v) => v !== null) ? (vals as number[]).reduce((a, b) => a + b, 0) : null);

/**
 * The option pool across the tool's top equity plans (sub plans take their shares from these, so the
 * tool's list leaves them out), leaving out a plan that expired before today: nothing more can be
 * awarded from it. Each total needs every plan's figure; null when the tool has no plan in force.
 */
function poolOf(rows: UseRead["rows"], today: string): CapTableFigures["pool"] {
  const inForce = rows.filter((r) => {
    const expires = dayOf(r.keys.day);
    return !expires || expires >= today;
  });
  if (!inForce.length) return null;
  return { reserved: totalOf(inForce.map((r) => num(r.m.capPoolReserved))), available: totalOf(inForce.map((r) => num(r.m.capPoolAvailable))) };
}

/**
 * Whether a list gave money with no currency, which the connectors leave out of its rows and mark on
 * the read (`unpriced`): a round's cash with no currency is a round the sum can't count.
 */
export const capUnpriced = (read: UseRead | undefined) => read?.unpriced === true;

/** How many entries of cash raised a round lists (capCashRaisedEntries): null when the tool left it out. */
const entriesOf = (row: UseRead["rows"][number]) => num(row.m.capCashRaisedEntries);

/** Whether a list of rounds has one whose cash raised comes in more than one entry: only the first is read, so the round isn't whole. */
export const capSplitRounds = (read: UseRead | undefined) => !!read?.rows.some((r) => (entriesOf(r) ?? 0) > 1);

/** The sum of every round's cash raised, when it can be said in one currency (CapTableFigures.raisedToDate). */
function raisedToDateOf(read: UseRead | undefined): CapTableFigures["raisedToDate"] {
  if (!read || read.more || capUnpriced(read)) return null;
  // A round with no cash and no currency raised nothing (such as common stock); one with either is counted.
  const withCash = read.rows.filter((r) => (r.m.capCashRaised !== null && r.m.capCashRaised !== undefined) || text(r.keys.currency) !== null);
  const amounts = withCash.map((r) => ({ value: num(r.m.capCashRaised), currency: text(r.keys.currency)?.toUpperCase() ?? null, entries: entriesOf(r) }));
  // Only a round with exactly one entry of cash is whole: more, and its cash is the first entry only; none said, and it can't be told.
  if (amounts.length < 2 || amounts.some((a) => a.value === null || a.currency === null || a.entries !== 1)) return null;
  const currency = amounts[0]!.currency!;
  if (amounts.some((a) => a.currency !== currency)) return null;
  return { total: amounts.reduce((n, a) => n + a.value!, 0), currency, rounds: amounts.length };
}

/** The figures from each part's read of one connection, on the day given (UTC). Pure. */
export function capTableFigures(reads: Partial<Record<CapTablePart, UseRead>>, today: string): CapTableFigures {
  const totals = reads.totals?.rows ?? [];
  const fullyDiluted = num([...totals].reverse().find((r) => num(r.m.capFullyDiluted) !== null)?.m.capFullyDiluted);
  const pool = reads.pool ? poolOf(reads.pool.rows, today) : null;
  const rounds = reads.rounds?.rows ?? [];
  const last = byDay(rounds).at(-1) ?? null;
  const latestRound: CapRound | null = last ? { kind: capRoundKind(last.keys.kind), closed: dayOf(last.keys.day), cashRaised: num(last.m.capCashRaised), currency: text(last.keys.currency) } : null;
  // Only a priced round has a post money valuation, and only the latest priced round's is given, by
  // the day it closed: when that round has no figure (such as one given with no currency), an older
  // round's is never given in its place.
  const pricedValues = (reads.values?.rows ?? []).filter((v) => capRoundKind(v.keys.kind) !== "convertible");
  const latestPriced = byDay([...pricedValues, ...rounds.filter((x) => capRoundKind(x.keys.kind) === "priced")]).at(-1);
  const priced = byDay(pricedValues.filter((v) => num(v.m.capPostMoney) !== null)).at(-1);
  const isLatest = !!priced && dayOf(priced.keys.day) === dayOf(latestPriced?.keys.day);
  const valuation: CapValuation | null = priced && isLatest ? { closed: dayOf(priced.keys.day), postMoney: num(priced.m.capPostMoney)!, currency: text(priced.keys.currency) } : null;
  const conv = reads.convertibles?.rows[0];
  return {
    fullyDiluted,
    shareClasses: reads.classes ? reads.classes.rows.length : null,
    pool,
    latestRound,
    valuation,
    rounds: reads.rounds ? rounds.length : null,
    raisedToDate: raisedToDateOf(reads.rounds),
    convertibles: conv
      ? { invested: num(conv.m.capConvertiblesInvested), currency: text(conv.keys.currency), safes: num(conv.m.capSafeCount), notesOutstanding: num(conv.m.capNotesOutstanding) }
      : null,
  };
}

/** A failure that stops the whole read: the sign in ended, it can't read the company picked, or the tool didn't say which company it answered for. */
const stopping = (whys: readonly CapTableWhy[]): CapTableWhy | null => (["signin_again", "account_refused", "account_unconfirmed"] as const).find((w) => whys.includes(w)) ?? null;

/**
 * Nothing read from a connection, and why: a pause a person set, or one the tool's own limit set
 * (slowed, with how long is left when known), told apart by the connection.
 */
function unreadOf(conn: CapConnection | undefined, connector: string, why: CapTableWhy, code: string, now: Date, pausedBy?: "person" | "failures"): CapTable {
  // Who paused it: the read's own word when it gives one, else the connection's.
  const byPerson = pausedBy ? pausedBy === "person" : !!conn?.pausedByPerson;
  const w: CapTableWhy = why === "paused" && (pausedBy || conn) && !byPerson ? "slowed" : why;
  const left = w === "slowed" && conn?.pausedUntil ? Math.ceil((Date.parse(conn.pausedUntil) - now.getTime()) / 60_000) : NaN;
  return {
    state: "unread",
    connector,
    why: w,
    ...(w === "account_refused" || w === "account_unconfirmed" ? { noun: conn?.noun ?? "account" } : {}),
    ...(w === "lasting" ? { code } : {}),
    ...(left > 0 ? { minutes: left } : {}),
  };
}

/** The part one of the tool's lists gives, by the meanings it reads. */
const partOf = (meanings: readonly string[]): CapTablePart | null => PARTS.find((p) => CAP_TABLE_PARTS[p].some((k) => meanings.includes(k))) ?? null;

export interface CapConnection {
  id: string;
  name: string;
  /** It gives the cap table: what it reads is chosen, and members and Vizzy may both read it. */
  gives: boolean;
  /** What it reads (the company) is chosen. */
  picked: boolean;
  /** The tool's word for what its sign in picks: company. */
  noun: string;
  /** The meanings each of its lists reads, by the list's name: to say which part a list that failed was. */
  lists: Map<string, readonly string[]>;
  /** A person paused it (an admin resumes it), as opposed to a pause the tool's own limit set. */
  pausedByPerson?: boolean;
  /** When a pause the tool's own limit set ends, when there is one. */
  pausedUntil?: string | null;
}

/**
 * The brand's connected connections whose tool declares the cap table, by id: to say which tool and
 * which part refused, or that the company isn't chosen yet. Never read otherwise.
 */
async function capConnections(ctx: TenantContext, deps: CapTableDeps): Promise<Map<string, CapConnection>> {
  if (deps.connections) return new Map((await deps.connections(ctx)).map((c) => [c.id, c] as const));
  const manifestOf = deps.manifestOf ?? getConnector;
  // Only connections of a connector this copy offers that gives the cap table, as readByUse finds them
  // (equality filters only, so no composite index): a brand with many other connections never reads
  // as having none. None offered, there is none. Tests that pass their own manifests read the first ones.
  const where: Array<[string, "==" | "in", unknown]> = [["status", "==", "connected"]];
  if (!deps.manifestOf) {
    const ids = listConnectors()
      .filter((m) => (m.uses ?? []).includes(CAP_TABLE_USE))
      .map((m) => m.id);
    if (!ids.length) return new Map();
    where.push(["connectorId", "in", ids.slice(0, 30)]);
  }
  const rows = await forTenant(ctx, deps.db).dataConnections.find({ where, limit: 50, select: ["tenantId", "connectorId", "account", "grants", "pausedAt", "health"] });
  const out = new Map<string, CapConnection>();
  for (const c of rows) {
    const m = manifestOf(c.connectorId);
    if (!m || !(m.uses ?? []).includes(CAP_TABLE_USE)) continue;
    out.set(c.id, { id: c.id, name: m.name, gives: givesUse(c, CAP_TABLE_USE, () => m), picked: Boolean(c.account), noun: mcpAccountNoun(m) ?? "account", lists: new Map(m.produces.map((p) => [p.stream, p.measures] as const)),
      pausedByPerson: Boolean(c.pausedAt),
      pausedUntil: c.health?.pausedUntil ?? null,
    });
  }
  return out;
}

/**
 * Whether the brand has a cap table connection, from its connections only: no tool is read and no
 * read is spent. Not knowing is never "none".
 */
export async function capTableConnected(ctx: TenantContext, deps: CapTableDeps = {}): Promise<boolean> {
  if (!isRaiseCapTableEnabled()) return false;
  try {
    return (await capConnections(ctx, deps)).size > 0;
  } catch {
    return true;
  }
}

/** Reads under way, by brand and reader: shared until they finish, never kept after. */
const underWay = new Map<string, Promise<CapTable>>();
const readerOf = (a: ConnectorActor) => (a.kind === "human" ? `human:${a.uid}` : a.kind === "agent" ? `agent:${a.agent}:${a.forRole ?? ""}` : `job:${a.job}`);

/**
 * The brand's cap table now, for the Room tab or an application, read as `actor`, sharing a read
 * already under way for the same brand and reader. The read keeps no figure.
 */
export function readCapTable(ctx: TenantContext, actor: ConnectorActor, deps: CapTableDeps = {}): Promise<CapTable> {
  const key = `${ctx.tenantId}|${readerOf(actor)}`;
  const was = underWay.get(key);
  if (was) return was;
  const now = readCapTableNow(ctx, actor, deps).finally(() => underWay.delete(key));
  underWay.set(key, now);
  return now;
}

async function readCapTableNow(ctx: TenantContext, actor: ConnectorActor, deps: CapTableDeps): Promise<CapTable> {
  if (!isRaiseCapTableEnabled()) return { state: "off" };
  // The brand's own connections first: with no cap table to read, the tool is never read or counted.
  const now = () => deps.now?.() ?? new Date();
  let conns: Map<string, CapConnection>;
  try {
    conns = await capConnections(ctx, deps);
  } catch {
    // Not knowing whether there is a cap table is never "none".
    return { state: "unread", connector: "", why: "failed" };
  }
  const all = [...conns.values()];
  if (!all.length) return { state: "none" };
  const giving = all.filter((c) => c.gives);
  if (!giving.length) {
    // Signed in, but the company isn't chosen yet: only the person who signed in can choose it.
    const unpicked = all.find((c) => !c.picked);
    if (unpicked) return { state: "unpicked", connector: unpicked.name, noun: unpicked.noun };
    // Members and Vizzy aren't both given it, so it can't be read here: an admin ticks both.
    return unreadOf(all[0], all[0]!.name, "no_read_grant", "no_read_grant", now());
  }
  const limited = deps.limited ?? ((c: TenantContext) => isRateLimited(`tenant:${c.tenantId}`, CAP_TABLE_LIMIT, { db: deps.db }));
  if (await limited(ctx).catch(() => true)) return { state: "busy" };
  const read = deps.read ?? readByUse;
  const liveMany = deps.liveMany ?? readLiveManyFor;
  const useDeps: UseDeps = {
    ...deps.connectors,
    db: deps.db,
    // Names the read for readByUse; the live read itself runs as whoever asked, and is logged as theirs.
    job: "raise_room",
    liveMany: (c, _job, id, queries, d) => liveMany(c, actor, id, queries, d, "read"),
    ...(deps.manifestOf ? { manifestOf: deps.manifestOf } : {}),
    ...(deps.now ? { now: deps.now() } : {}),
  };
  const r = await read(ctx, CAP_TABLE_USE, { measures: CAP_TABLE_MEASURES, by: "day", period: "last_7_days", limit: ROWS, across: true }, useDeps).catch(
    (): UseResult | null => null,
  );
  // A read that failed outright, or gave nothing for a connection that gives the cap table: unread.
  if (!r) return unreadOf(giving[0], giving[0]!.name, "failed", "failed", now());
  // The connection used: the first that answered any list.
  const answered = r.reads[0]?.connectionId;
  if (!answered) {
    if (!r.failed.length) return unreadOf(giving[0], giving[0]!.name, "failed", "failed", now());
    const whys = r.failed.map((f) => capTableWhy(f.code));
    if (whys.every((w) => w === "busy")) return { state: "busy" };
    const why = CAP_TABLE_WHY_FIRST.find((w) => whys.includes(w)) ?? "failed";
    const first = r.failed[whys.indexOf(why)]!;
    const conn = conns.get(first.connectionId);
    return unreadOf(conn, conn?.name ?? giving[0]!.name, why, first.code, now(), first.pausedBy);
  }
  const reads: Partial<Record<CapTablePart, UseRead>> = {};
  const refused: Partial<Record<CapTablePart, CapTableWhy>> = {};
  let connector = "";
  const values = capAnswerValues(
    r.reads.filter((got) => got.connectionId === answered),
    CAP_TABLE_MEASURES,
  );
  for (const got of r.reads) {
    if (got.connectionId !== answered) continue;
    connector ||= got.connector;
    const part = partOf(Object.keys(got.meanings));
    if (part && !reads[part]) reads[part] = got;
  }
  const failed = r.failed.filter((f) => f.connectionId === answered);
  if (failed.length) {
    const conn = conns.get(answered);
    const lists = conn?.lists ?? new Map<string, readonly string[]>();
    // A sign in that ended, or a list answered for another company, mid read: the connection needs
    // attention, and nothing more is shown until a person fixes it.
    const whys = failed.map((f) => capTableWhy(f.code));
    const stop = stopping(whys);
    if (stop) return unreadOf(conn, connector, stop, failed[whys.indexOf(stop)]!.code, now());
    for (const f of failed) {
      const part = f.stream ? partOf(lists.get(f.stream) ?? []) : null;
      if (part && !reads[part]) refused[part] = capTableWhy(f.code);
    }
  }
  const today = now().toISOString().slice(0, 10);
  const totalsDay = [...(reads.totals?.rows ?? [])].reverse().map((x) => dayOf(x.keys.day)).find(Boolean);
  // Whole: every list the connection gives answered, in a shape the connector reads, none failed,
  // none cut short, none with money it couldn't read, and no round with cash in more than one entry.
  // A connection that answered but isn't among the brand's is never whole: its lists aren't known.
  const answering = conns.get(answered);
  const given = [...(answering?.lists.values() ?? [])].map(partOf).filter((p): p is CapTablePart => p !== null);
  const mine = r.reads.filter((got) => got.connectionId === answered);
  // A list answered in part, with nothing failed to say so: cut short (D1's `more`, which its
  // cut_short code marks too), or in a shape the connector doesn't read, as a whole (unreadShape) or
  // for a measure a check compares (unreadMeasures, CAP_SHAPE_MEASURES). A failed list is in `failed`,
  // whatever its code. A SAFE count the tool leaves out is a company with none, and the read is whole.
  const used = CAP_SHAPE_MEASURES;
  const missing: Partial<Record<CapTablePart, "cut" | "shape">> = {};
  for (const got of mine) {
    const part = partOf(Object.keys(got.meanings));
    const shape = got.unreadShape === true || (got.unreadMeasures ?? []).some((m) => used.has(m));
    if (!part || (!shape && !got.more)) continue;
    missing[part] = shape ? "shape" : (missing[part] ?? "cut");
  }
  // The count of SAFEs, left out or unreadable: D1 marks both alike, so the hold weighs SAFE counts itself.
  const safesUnread = mine.some((got) => (got.unreadMeasures ?? []).includes("capSafeCount"));
  const cut = mine.some((got) => got.more);
  const unpriced = mine.some(capUnpriced);
  const shapeless = Object.values(missing).includes("shape");
  const split = capSplitRounds(reads.rounds);
  const whole = !!answering && !failed.length && !cut && !unpriced && !shapeless && !split && given.every((p) => reads[p]);
  const figures = capTableFigures(reads, today);
  // The sum offered as raised to date matches too, like each round's own.
  const sum = figures.raisedToDate;
  if (sum && !values.some((v) => v.meaning === "capCashRaised" && v.value === sum.total && v.currency === sum.currency)) {
    values.push({ meaning: "capCashRaised", connector, connectionId: answered, money: true, currency: sum.currency, value: sum.total });
  }
  // How many entries a round lists is about the tool's list, never a figure an answer quotes: neither held nor offered.
  const quoted = (k: string) => k !== "capCashRaisedEntries";
  const numbers = [...new Set([...r.reads.filter((got) => got.connectionId === answered).flatMap((got) => got.rows.flatMap((row) => Object.entries(row.m).flatMap(([k, n]) => (quoted(k) && typeof n === "number" && Number.isFinite(n) ? [n] : [])))), ...values.map((v) => v.value)])];
  const isCount = (k: string) => quoted(k) && (MEANINGS as Record<string, { unit?: string } | undefined>)[k]?.unit === "count";
  const counts = [...new Set(r.reads.filter((got) => got.connectionId === answered).flatMap((got) => got.rows.flatMap((row) => Object.entries(row.m).flatMap(([k, n]) => (isCount(k) && typeof n === "number" && Number.isInteger(n) && n > 0 ? [n] : [])))))];
  return { state: "read", connector, connectionId: answered, asOf: totalsDay ?? today, figures, refused, values, numbers, ...(counts.length ? { counts } : {}), whole, ...(unpriced ? { unpriced } : {}), ...(split ? { split } : {}), ...(Object.keys(missing).length ? { missing } : {}), ...(safesUnread ? { safesUnread: true as const } : {}) };
}
