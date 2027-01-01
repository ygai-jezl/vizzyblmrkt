import type { DataConnection } from "@/lib/types/dataConnection";
import type { SnapshotBasis, SnapshotBy, SnapshotNote, SnapshotRow } from "@/lib/types/metricSnapshot";
import type { CollectCursor } from "../collect/schedule";
import type { ConnectorManifest, LiveBy, ProducedStream } from "../manifest";
import type { ConnectorErrorCode } from "../messages";
import type { LivePeriod, ReadPeriod } from "../period";
import type { ConnectorFetchDeps } from "../safeFetch";

/**
 * What a connector's code (its hooks) receives and returns. Hooks call providers only through
 * connectorFetch (src/lib/connectors/safeFetch.ts) and return codes, never a provider's words.
 */

export interface HookInput {
  manifest: ConnectorManifest;
  /** A brand's part names its source, so safe fetch counts it in its organisation connection's budget. */
  connection: Pick<DataConnection, "id" | "tenantId" | "pausedAt" | "health" | "source"> & { oauth?: Pick<NonNullable<DataConnection["oauth"]>, "accountIsNumber"> };
  /** The non secret account (a zone id, a site), or "" when a signed in connection has none picked yet. */
  account: string;
  /** The opened secret, used only for the call. */
  token: string;
  /** Which people a personal stream names are the brand's own, so calls spent on a person go only to them (the service gives it). */
  people?: PeopleIn;
  /**
   * Keep an amount of money whose currency can't be read, in any currency ("*"), instead of leaving
   * it out: only for the cap check, which matches it in any currency (the service sets it).
   */
  keepUnpriced?: boolean;
  /**
   * Read a list whole: up to MCP_MAX_PAGES pages and CHECK_ROWS rows, whatever the stream's own page
   * cap and the rows asked: only for the cap check, so a normal company's lists are checked in full
   * (the service sets it). A list that still goes on comes back with `more`.
   */
  whole?: boolean;
}

/** Of the values a personal stream names (emails), those that are one of the brand's people. */
export type PeopleIn = (values: readonly string[]) => Promise<ReadonlySet<string>>;

export type HookFailure = { ok: false; code: ConnectorErrorCode; retryAfterSec: number | null };

/**
 * A verify hook's answer. An MCP connector's verify tool also names the account the key reads (and
 * its name, where it has one), since a pasted key has no account field (ADR-0019). accountIsNumber:
 * an MCP sign in's accounts tool listed that account as a number, so calls fill it as one.
 */
export type VerifyResult = { ok: true; account?: string; label?: string; accountIsNumber?: true } | HookFailure;

/**
 * One live read, already checked against the manifest and the hard caps. It asks for either a
 * named period, which the hook resolves the way the provider's own report does, or explicit days.
 */
export interface LiveQuery {
  stream: string;
  /** A named period, set instead of from and to. */
  period?: LivePeriod;
  /** Inclusive days, YYYY-MM-DD, in the stream's time zone (the provider's); set instead of period. */
  from?: string;
  to?: string;
  by: LiveBy;
  limit: number;
  /**
   * One page path, where the stream allows it. Google Analytics matches it exactly. Search Console
   * matches the path on any of the site's hosts with any query string, and keeps each host a row
   * of its own (query string variants of one host are added together with a `merged` count).
   */
  page?: string;
  /** One of the provider's own ids (a link's, a view's), where the stream's tool is about one thing. */
  id?: string;
  /** One action on a site, by the name the site gives it, for a stream of them (manifest.ts needsAction). */
  action?: string;
  /**
   * Read only the provider's final numbers (Search Console's dataState final), ending where they
   * usually are final. For collecting days that won't change (Connectors 2); never from a request.
   */
  settledOnly?: boolean;
}

export type LiveRow = Record<string, string | number | null>;

/**
 * A hook's answer:
 * - rows: the provider's rows, sorted (days oldest first; anything else most important first);
 * - notes: plain words, each dated where it is about days;
 * - period: the days actually read, in the provider's time zone;
 * - totals: the provider's own totals for the period, by measure, where it gives them;
 * - more: the provider has rows this answer leaves out;
 * - unpriced: an amount of money was left out for want of a currency (a note says so). With
 *   currencyFailed, the code of what went wrong when the account's own was asked for: the provider
 *   never said it has none, and the next read may well be given it;
 * - unreadShape: the provider answered, but not in the shape the manifest reads: the rows aren't
 *   where it says (rows is empty and its note says so), or there are rows but none holds any of the
 *   stream's numbers where it says (rows as read, every number null). A flag, so no reader has to
 *   match the note's words. An empty list is never flagged. A null, or a null or empty object on the
 *   way to a number, is the provider saying it has nothing, never a shape it doesn't read;
 * - unreadMeasures: when the shape as a whole is read, the measures no row reads, each judged on
 *   its own: absent on every row, holding something that isn't a number or nothing on any row, or
 *   money whose every amount was left out for want of a currency (their numbers are null). Absent
 *   when there are none, and never for an empty list;
 * - inexact: the provider held some small numbers back, put some under "(other)", or worked these out
 *   from a sample (a note says which), so a reader that keeps them can say so. Given by a stream of a
 *   site's actions.
 */
export type LiveHookResult =
  | { ok: true; rows: LiveRow[]; notes: string[]; period: ReadPeriod; totals?: Record<string, number | null>; more?: boolean; unpriced?: true; currencyFailed?: ConnectorErrorCode; unreadShape?: true; unreadMeasures?: string[]; inexact?: true }
  | HookFailure;

/** One thing a signed in connection can read, for the picker: a site, a property. */
export interface ConnectorAccount {
  /** What is stored as the connection's account once picked (a site URL, a property id). */
  id: string;
  /** How people read it. */
  label: string;
  /** A short note beside it, such as the access the Google account has, or null. */
  detail: string | null;
}

/** more: the provider listed more than the picker shows. */
/** cappedAt: the tool's own list stopped at this many accounts (counting kinds the picker leaves out), so some may be missing. */
export type AccountsResult = { ok: true; accounts: ConnectorAccount[]; more: boolean; cappedAt?: number } | HookFailure;

export type VerifyHook = (input: HookInput, deps: ConnectorFetchDeps) => Promise<VerifyResult>;
export type AccountsHook = (input: HookInput, deps: ConnectorFetchDeps) => Promise<AccountsResult>;
/** `today` is the day it is now in the stream's time zone (UTC for a stream without one). */
export type LiveHook = (input: HookInput & { query: LiveQuery; today: string }, deps: ConnectorFetchDeps) => Promise<LiveHookResult>;

/**
 * Several live reads of one connection at once, each its own answer in the order asked: for a
 * hook that can read them all over one connection to the provider (one MCP session), so a feature
 * asking for several streams spends one session's requests.
 */
export type LiveManyHook = (inputs: Array<HookInput & { query: LiveQuery; today: string }>, deps: ConnectorFetchDeps) => Promise<LiveHookResult[]>;

// --- Finding investors (ADR-0051) ----------------------------------------------------------------

/** What to search for: values already checked against the manifest, the country as an ISO 3166 code. */
export interface FindQuery {
  stage?: string;
  sector?: string;
  country?: string;
  region?: string;
  /** YYYY-MM-DD. */
  closedSince?: string;
  limit: number;
}

/** One firm a search found, in the manifest's words. Everything but the name can be missing. */
export interface FoundFirm {
  name: string;
  /** The firm's own site, an http or https address, or null when the tool gave none that is one. */
  website: string | null;
  country: string | null;
  stages: string[];
  sectors: string[];
  /** The provider's own words for the fund's size ("€154M"), and what kind of size it is. */
  size: string | null;
  sizeKind: string | null;
  /** The day of its latest close, YYYY-MM-DD, and what kind of close it was. */
  lastClose: string | null;
  closeKind: string | null;
  /** The firm's page at the provider, on one of the connector's own hosts. */
  profile: string | null;
}

/** How much of the plan's reads are used, as the provider counts them; null for what it doesn't say. */
export interface FindUsage {
  used: number | null;
  limit: number | null;
  left: number | null;
  /** The day they start again, YYYY-MM-DD (UTC). */
  resetsOn: string | null;
}

/**
 * A search's answer: the firms in the provider's order, how many rows had no name and were left out,
 * how many match in all where the provider says, whether there are more than these, and the reads
 * used after it. A failure for reads used up says when they start again, where the provider did.
 */
export type FindHookResult = { ok: true; firms: FoundFirm[]; unnamed: number; matched: number | null; more: boolean; usage: FindUsage | null } | (HookFailure & { resetsOn?: string | null });

export type FindHook = (input: HookInput & { query: FindQuery }, deps: ConnectorFetchDeps) => Promise<FindHookResult>;

// --- Collecting (Connectors 2, ADR-0012) ----------------------------------------------------------

/** One grouping of one collected day: its totals (the day doc only), its rows and what was cut. */
export interface CollectedDoc {
  by: SnapshotBy;
  totals: Record<string, number | null> | null;
  rows: SnapshotRow[];
  /** The provider had more rows than it sent. */
  more: boolean;
  basis?: SnapshotBasis | null;
  notes?: SnapshotNote[];
}

/** One day a collect hook read: final when the provider no longer changes it. */
export interface CollectedDay {
  day: string;
  final: boolean;
  docs: CollectedDoc[];
}

/** Why the collector holds itself back, in its own state (never the connection's health). */
export type CollectHoldReason = "quota" | "quota_day" | "tokens_low" | "server_errors" | "failed_today" | "no_data" | "too_big";

/** What a collect run asks of a hook. */
export interface CollectAsk {
  /** The stream collected, with its collect block. */
  stream: ProducedStream & { collect: NonNullable<ProducedStream["collect"]> };
  cursor: CollectCursor;
  now: Date;
  /** False once too little of the lane's time is left to start another day or call. */
  canStart: () => boolean;
}

/**
 * A collect hook's answer: the days it read (in the order read), the newest day the provider has
 * (Search Console's final frontier; null when it didn't say), the oldest it can give (a Cloudflare
 * plan's reach), the provider's zone, whether it probed, a hold it asks for, and the failure that
 * stopped it, if any. Days read before a failure are kept. `moreDue` says days are still due now
 * (the backfill, or a slice cut short); `nextDueMs`, when the next new day is due.
 */
export interface CollectResult {
  days: CollectedDay[];
  newest: string | null;
  moreDue: boolean;
  nextDueMs: number | null;
  reachFrom: string | null;
  timeZone: string | null;
  probed: boolean;
  hold: { untilMs: number; reason: CollectHoldReason } | null;
  failure: HookFailure | null;
}

export type CollectHook = (input: HookInput & { ask: CollectAsk }, deps: ConnectorFetchDeps) => Promise<CollectResult>;
