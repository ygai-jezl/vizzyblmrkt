import { forTenant, type TenantContext } from "@/lib/tenant";
import { meaningsOf, type Meaning, type MeaningKey } from "@/lib/metrics/meanings";
import type { DataConnection } from "@/lib/types/dataConnection";
import type { RolledSpan } from "@/lib/types/metricSnapshot";
import { isConnectorsCollectEnabled } from "./flags";
import { isCallPaused } from "./health";
import { can, feedsPlanning, jobReads, type ConnectorJob } from "./grants";
import { rolledId } from "./keys";
import type { LiveAnswer } from "./live";
import { COLLECT_BY, LIVE_BY_JOINS, LIVE_LIMITS, needsAction, rowsCapOf, type ConnectorManifest, type ConnectorUse, type LiveBy, type ProducedStream } from "./manifest";
import { needsId, needsPage } from "./mcp/result";
import type { LivePeriod } from "./period";
import { getConnector, listConnectors } from "./registry";
import { MAX_STREAMS_A_READ, readLiveFor, readLiveManyFor, type ServiceDeps, type ServiceResult } from "./service";
import { readSnapshot } from "./snapshots";
import { readableOnly } from "./sources";

/**
 * Features read kinds of data, never vendors (ADR-0019). `readByUse(ctx, use, ask)` finds the
 * brand's connections whose manifest declares that use (a USES value, such as signals.ai_answers)
 * and that feed planning (members and Vizzy may both read them, grants.ts feedsPlanning), picks in
 * each the stream that gives every number asked for, by meaning, grouped as asked, and returns its
 * rows with their keys named by the shared key each joins on (day, page, topic) and their numbers
 * by meaning. A feature never names a connector, a stream or a provider's field.
 *
 * - The brand comes only from ctx; connections are read through forTenant, so another brand's are
 *   never seen. A brand's part of its organisation's connection counts only while it is given
 *   (partLive, through readableOnly).
 * - Collected numbers are read where the stream keeps them for the period (the rolled 28 and 90
 *   day docs, while CONNECTORS_COLLECT_ENABLED is on); everything else is read live, as one of the
 *   brand's scheduled jobs, which may read only a connection that feeds planning. The cap table
 *   check (job cap_table_check) is the one exception: it reads every connection that gives the
 *   cap table, as it gives back no figure (grants.ts jobReads).
 * - Connections are read at once, in parallel. A read that fails leaves that connection out, with
 *   its code, and never stops the others.
 * - A feature that has already chosen its connection (coverage picks one a kind) names it in
 *   `connectionIds`, so no other is read. With `keptOnly` nothing is read live: a connection with
 *   no kept doc for the period gives no read and no failure, and no provider is called.
 * - Numbers are read unless the ask names another shape: the provider's records (its links), or
 *   people's events. A stream about people is read only when the ask says the feature shows the
 *   brand's own people (`personal`), and only while this copy offers it (registry.ts); its rows name
 *   each person by contact id, never by email, and say how many weren't in the brand
 *   (unmatchedPeople). A stream read for one of the provider's ids (a link's totals) is read only
 *   when the ask gives the id, and only such a stream then. The same for one action on a site.
 *
 * Search Console's planning lines (src/lib/connectors/signals/planning.ts) still read its manifest
 * directly; they move onto this reader next.
 */

export interface UseAsk {
  /** The numbers wanted, by meaning: only a stream that gives every one of them is read. */
  measures: readonly MeaningKey[];
  /** How the rows are grouped. */
  by: LiveBy;
  /**
   * A named period, or explicit days a feature worked out (both included, at most
   * LIVE_LIMITS.maxDays), such as the whole calendar months a deck shows. Explicit days are always
   * read live: no kept doc holds them, so with `keptOnly` they read nothing.
   */
  period: LivePeriod | { from: string; to: string };
  /** Rows wanted from each connection, at most LIVE_LIMITS.maxRows (a list in pages up to its own cap, rowsCapOf). */
  limit?: number;
  /** Only these connections, when set: the ones a feature's coverage chose. The other rules still apply. */
  connectionIds?: readonly string[];
  /** The rows wanted: numbers (the default), the provider's records, or people's events. */
  shape?: "numbers" | "records" | "events";
  /** One of the provider's own ids, for a stream read for one thing only (a link's totals). */
  id?: string;
  /** One action on a site, by the name the site gives it, for a stream of them. Grouped by action, none is named. */
  action?: string;
  /** True for a feature that shows the brand's own people: only then is a stream about people read. */
  personal?: boolean;
  /**
   * The numbers may come from several streams of one connection: for each number, the first stream
   * that gives it, grouped as asked, is read, and all of one connection's streams are read together
   * (readLiveManyFor: one MCP session and one outcome on the connection's health), each its own read
   * in `reads`. Without it, only a stream that gives every number asked for is read.
   */
  across?: boolean;
}

export interface UseRow {
  /** The row's keys, each by the shared key it joins on (day, page, topic), else by its own name. */
  keys: Record<string, string | null>;
  /** Its numbers, by meaning. */
  m: Partial<Record<MeaningKey, number | null>>;
}

export interface UseRead {
  connectionId: string;
  /** The tool's name and id, for a source line under what a feature shows. Features never branch on them. */
  connectorId: string;
  connector: string;
  stream: string;
  /** collected: from the numbers kept each day; live: read from the tool just now. */
  from: "collected" | "live";
  period: { from: string; to: string; timeZone: string | null } | null;
  rows: UseRow[];
  /** The tool has rows this read leaves out. */
  more: boolean;
  notes: string[];
  /** The meaning of every number in rows. */
  meanings: Partial<Record<MeaningKey, Meaning>>;
  /** For a stream about people: how many weren't in this brand, so their rows are left out. */
  unmatchedPeople?: number;
  /** True when a row's amount of money was left out for want of a currency (its note says so): the read isn't whole. Live reads only. */
  unpriced?: true;
  /** Beside unpriced: the code of what went wrong when the tool was asked for the account's own currency, so it never said that it has none. */
  currencyFailed?: string;
  /** True when the tool answered in a shape this connector doesn't read, so no number in it was read (see LiveHookResult): the read isn't whole. Live reads only. */
  unreadShape?: true;
  /** The measures no row reads, each judged on its own, when the shape as a whole is read (see LiveHookResult). Live reads only. */
  unreadMeasures?: string[];
  /** True when the tool's own numbers aren't exact (see LiveHookResult). Live reads only. */
  inexact?: true;
}

export interface UseResult {
  reads: UseRead[];
  /**
   * Connections that feed planning with this use whose read failed this time, with their tool and
   * the code. With `across`, a stream that failed while the connection's others were read names its
   * stream. `ours` marks a failure that was YouGrow's own, never the tool's: an error thrown in our
   * own read (Firestore, the health write, opening the token), still with the code `network` it
   * always had. A paused connection says whether a person paused it or the tool's own failures did:
   * the failures only when the connection as listed already showed that pause and no person's, with
   * `pausedFor`, the last code that counted toward it (rate_limited, provider_error, query_refused).
   */
  failed: Array<{ connectionId: string; connectorId?: string; code: string; stream?: string; pausedBy?: "person" | "failures"; pausedFor?: string; ours?: true }>;
}

export interface UseDeps extends ServiceDeps {
  /** The scheduled job reading, for its activity rows (job:<name>). */
  job: ConnectorJob;
  /** The manifest for a connector id: the registry's offered connectors (tests pass their own). */
  manifestOf?: (connectorId: string) => ConnectorManifest | null;
  /** The live read: readLiveFor (tests pass their own). */
  live?: (ctx: TenantContext, actor: { kind: "job"; job: ConnectorJob }, id: string, query: unknown, deps: ServiceDeps) => Promise<ServiceResult<LiveAnswer>>;
  /** The live read of several streams of one connection, for `across`: readLiveManyFor (tests pass their own). */
  liveMany?: (ctx: TenantContext, actor: { kind: "job"; job: ConnectorJob }, id: string, queries: readonly unknown[], deps: ServiceDeps) => Promise<ServiceResult<Array<ServiceResult<LiveAnswer>>>>;
  /** Kept docs only, never a live read: for a screen that must not call a provider when it opens. */
  keptOnly?: boolean;
}

/** The most connections a brand's read looks at. */
const MAX_CONNECTIONS = 50;

/**
 * The brand's connected connections to look at for a use, at most MAX_CONNECTIONS. For the cap
 * table, only those of a connector this copy offers that gives it (equality filters only, so no
 * composite index), so a brand with many other connections never leaves its cap table out; none
 * offered, nothing is read. Tests that pass their own manifests read the first ones, as before.
 */
async function connectedFor(ctx: TenantContext, use: ConnectorUse, deps: Pick<UseDeps, "db" | "manifestOf">, select?: string[]): Promise<DataConnection[]> {
  const where: Array<[string, "==" | "in", unknown]> = [["status", "==", "connected"]];
  if (use === "equity.cap_table" && !deps.manifestOf) {
    const ids = listConnectors()
      .filter((m) => m.uses.includes(use))
      .map((m) => m.id);
    if (!ids.length) return [];
    where.push(["connectorId", "in", ids.slice(0, 30)]);
  }
  return forTenant(ctx, deps.db).dataConnections.find({ where, limit: MAX_CONNECTIONS, ...(select ? { select } : {}) });
}

/**
 * Whether a connected connection gives this use: it has an account, its tool's manifest declares
 * the use, and it feeds planning, or, for the cap table check reading the cap table, whatever its
 * grants (grants.ts jobReads). Pure.
 */
export function givesUse(c: Pick<DataConnection, "account" | "grants" | "connectorId">, use: ConnectorUse, manifestOf: (connectorId: string) => ConnectorManifest | null = getConnector, job?: ConnectorJob): boolean {
  const uses = manifestOf(c.connectorId)?.uses ?? [];
  if (!c.account || !uses.includes(use)) return false;
  return job === "cap_table_check" ? use === "equity.cap_table" && jobReads(job, c.grants, uses) : feedsPlanning(c.grants);
}

/**
 * A connector a brand connects only once (onePerBrand) is read from its oldest connected connection
 * alone, however many an old race left: the others are skipped, never merged. Pure.
 */
export function oldestOfOnePerBrand<C extends Pick<DataConnection, "id" | "connectorId" | "createdAt">>(conns: readonly C[], manifestOf: (connectorId: string) => ConnectorManifest | null = getConnector): C[] {
  const first = new Map<string, C>();
  for (const c of conns) {
    if (!manifestOf(c.connectorId)?.onePerBrand) continue;
    const had = first.get(c.connectorId);
    if (!had || c.createdAt < had.createdAt || (c.createdAt === had.createdAt && c.id < had.id)) first.set(c.connectorId, c);
  }
  return conns.filter((c) => !manifestOf(c.connectorId)?.onePerBrand || first.get(c.connectorId) === c);
}

/**
 * Who may read live the brand's connections that give this use: the tools that give it (by name,
 * none when no connected connection does), and whether members may read every one (each has the
 * members grant), so a member could read it themselves. For a feature that does more only for a
 * person who could. One read of the fields that decide it, through forTenant.
 */
export async function whoReadsUse(ctx: TenantContext, use: ConnectorUse, deps: Pick<UseDeps, "db" | "manifestOf"> = {}): Promise<{ connectors: string[]; members: boolean }> {
  const manifestOf = deps.manifestOf ?? getConnector;
  const rows = await connectedFor(ctx, use, deps, ["tenantId", "connectorId", "account", "grants", "createdAt"]);
  const giving = oldestOfOnePerBrand(
    rows.filter((c) => Boolean(c.account) && (manifestOf(c.connectorId)?.uses ?? []).includes(use)),
    manifestOf,
  );
  return {
    connectors: [...new Set(giving.map((c) => manifestOf(c.connectorId)?.name ?? c.connectorId))],
    members: giving.length > 0 && giving.every((c) => can({ kind: "human", uid: "", role: "member" }, "read_live", c.grants)),
  };
}

/**
 * The ids of the brand's connections readByUse reads for this use, sorted, before a brand's part of
 * its organisation's connection is checked: for a feature that only needs to know whether they
 * changed. One read, of only the fields that decide it (never a secret), through forTenant.
 */
export async function connectionIdsForUse(ctx: TenantContext, use: ConnectorUse, deps: Pick<UseDeps, "db" | "manifestOf"> = {}): Promise<string[]> {
  const rows = await forTenant(ctx, deps.db).dataConnections.find({
    where: [["status", "==", "connected"]],
    limit: MAX_CONNECTIONS,
    select: ["tenantId", "connectorId", "account", "grants", "createdAt"],
  });
  return oldestOfOnePerBrand(
    rows.filter((c) => givesUse(c, use, deps.manifestOf ?? getConnector)),
    deps.manifestOf,
  )
    .map((c) => c.id)
    .sort();
}
const ROLLED: Partial<Record<LivePeriod, RolledSpan>> = { last_28_days: "r28", last_90_days: "r90" };

/**
 * The stream of a manifest that gives the rows asked for: of the shape asked (numbers by default),
 * every number asked for, grouped as asked, about people only when the ask may read them, and read
 * for the whole account or, when the ask gives an id or names an action, for that one thing.
 */
export function streamForUse(m: Pick<ConnectorManifest, "produces">, ask: Pick<UseAsk, "measures" | "by" | "shape" | "id" | "action" | "personal">): ProducedStream | null {
  return (
    m.produces.find(
      (p) =>
        p.shape === (ask.shape ?? "numbers") &&
        (!p.personal || ask.personal === true) &&
        p.liveBy.includes(ask.by) &&
        ask.measures.every((k) => p.measures.includes(k)) &&
        !needsPage(p.mcp) &&
        needsId(p.mcp) === (ask.id !== undefined) &&
        needsAction(p, ask.by) === (ask.action !== undefined),
    ) ?? null
  );
}

/**
 * The streams of a manifest that give the numbers asked for across them (UseAsk.across): for each
 * number in order, the first stream that gives it, under the same rules as streamForUse. A stream
 * is read once however many of the numbers it gives.
 */
export function streamsForUse(m: Pick<ConnectorManifest, "produces">, ask: Pick<UseAsk, "measures" | "by" | "shape" | "id" | "action" | "personal">): ProducedStream[] {
  const out: ProducedStream[] = [];
  for (const k of ask.measures) {
    if (out.some((p) => p.measures.includes(k))) continue;
    const giving = streamForUse(m, { ...ask, measures: [k] });
    if (giving && !out.includes(giving)) out.push(giving);
  }
  return out.slice(0, MAX_STREAMS_A_READ);
}

/** A key's name in a feature's eyes: the shared key it joins on, else its own. */
const keyName = (stream: ProducedStream, key: string) => stream.joins[key] ?? key;

/** Only the numbers the stream lists, by meaning. */
function numbersOf(stream: ProducedStream, from: Record<string, unknown>): UseRow["m"] {
  const m: UseRow["m"] = {};
  for (const k of stream.measures) {
    const v = from[k];
    m[k as MeaningKey] = typeof v === "number" && Number.isFinite(v) ? v : null;
  }
  return m;
}

/** The kept rolled doc for the period, as rows, or null when the stream doesn't keep it. */
async function collectedRows(ctx: TenantContext, conn: DataConnection, stream: ProducedStream, ask: UseAsk, deps: UseDeps): Promise<Omit<UseRead, "connectionId" | "connectorId" | "connector" | "stream" | "meanings"> | null> {
  const span = typeof ask.period === "string" ? ROLLED[ask.period] : undefined;
  // A month is never collected (a kept day is one day's totals), nor a link or a person.
  const by = (COLLECT_BY as readonly string[]).includes(ask.by) ? (ask.by as (typeof COLLECT_BY)[number]) : null;
  if (!span || !by || !stream.collect || !stream.collect.by.includes(by) || !conn.collect || !isConnectorsCollectEnabled()) return null;
  const doc = await readSnapshot(ctx, rolledId(conn.id, conn.collect.gen, stream.stream, by, span), deps);
  if (!doc || !doc.window) return null;
  const joined = LIVE_BY_JOINS[ask.by];
  const limit = Math.min(ask.limit ?? LIVE_LIMITS.maxRows, LIVE_LIMITS.maxRows);
  const rows = doc.rows.map((r) => ({ keys: { [joined]: r.key, ...(r.host ? { host: r.host } : {}) }, m: numbersOf(stream, r.m) }));
  // By day the latest days are kept, as a live read keeps them.
  const kept = rows.length > limit ? (ask.by === "day" ? rows.slice(-limit) : rows.slice(0, limit)) : rows;
  return { from: "collected", period: { ...doc.window, timeZone: doc.timeZone }, rows: kept, more: doc.more || rows.length > limit || doc.rowsDropped > 0, notes: [] };
}

/** The brand's rows of one kind of data, from every connection that declares it and feeds planning. */
export async function readByUse(ctx: TenantContext, use: ConnectorUse, ask: UseAsk, deps: UseDeps): Promise<UseResult> {
  const manifestOf = deps.manifestOf ?? getConnector;
  const all = await connectedFor(ctx, use, deps);
  const only = ask.connectionIds ? new Set(ask.connectionIds) : null;
  const declared = oldestOfOnePerBrand(all.filter((c) => givesUse(c, use, manifestOf, deps.job)), manifestOf).filter((c) => !only || only.has(c.id));
  const conns = await readableOnly(ctx, declared, deps);
  const live = deps.live ?? readLiveFor;
  const liveMany = deps.liveMany ?? readLiveManyFor;
  type Item = { read: UseRead } | { failed: UseResult["failed"][number] };
  const baseOf = (conn: DataConnection, m: ConnectorManifest, stream: ProducedStream) => ({
    connectionId: conn.id,
    connectorId: m.id,
    connector: m.name,
    stream: stream.stream,
    meanings: meaningsOf(stream.measures.filter((k) => ask.measures.includes(k as MeaningKey))),
  });
  const days = typeof ask.period === "string" ? { period: ask.period } : { from: ask.period.from, to: ask.period.to };
  // The cap check's lists are read whole whatever the limit asked (HookInput.whole, set by the service for its job).
  const queryOf = (stream: ProducedStream) => ({ stream: stream.stream, ...days, by: ask.by, limit: Math.min(ask.limit ?? LIVE_LIMITS.maxRows, rowsCapOf(stream)), ...(ask.id !== undefined ? { id: ask.id } : {}), ...(ask.action !== undefined ? { action: ask.action } : {}) });
  /** A live answer as a feature reads it: keys by the shared key each joins on, numbers by meaning. */
  const liveRead = (conn: DataConnection, m: ConnectorManifest, stream: ProducedStream, a: LiveAnswer): UseRead => ({
    ...baseOf(conn, m, stream),
    from: "live",
    period: { from: a.period.from, to: a.period.to, timeZone: a.period.timeZone },
    rows: a.rows.map((row) => {
      const keys: UseRow["keys"] = {};
      for (const k of stream.keys) keys[keyName(stream, k)] = typeof row[k] === "string" ? (row[k] as string) : null;
      return { keys, m: numbersOf(stream, row) };
    }),
    more: a.more,
    notes: a.notes,
    ...(a.unmatchedPeople !== undefined ? { unmatchedPeople: a.unmatchedPeople } : {}),
    ...(a.unpriced ? { unpriced: true as const } : {}),
    ...(a.currencyFailed ? { currencyFailed: a.currencyFailed } : {}),
    ...(a.unreadShape ? { unreadShape: true as const } : {}),
    ...(a.unreadMeasures?.length ? { unreadMeasures: a.unreadMeasures } : {}),
    ...(a.inexact ? { inexact: true as const } : {}),
  });
  // An error thrown in our own read (Firestore, the health write, opening the token) is ours, never the
  // tool's: still `network` to every reader, and marked ours for one that must tell them apart.
  const ours = (): ServiceResult<never> & { ours: true } => ({ ok: false, status: 502, error: "network", ours: true });
  const failedOf = (conn: DataConnection, r: { error: string; ours?: true }, stream?: string): UseResult["failed"][number] => ({
    connectionId: conn.id,
    connectorId: conn.connectorId,
    code: r.error,
    ...(stream ? { stream } : {}),
    // Who paused it, from the connection as listed: the tool's own failures only when that pause was
    // already in force and no person's was. A pause the list didn't show yet came after it, and is
    // taken as a person's, so a reader that waits on one never lets it through.
    ...(r.error === "paused"
      ? !conn.pausedAt && isCallPaused(conn, deps.now ?? new Date())
        ? { pausedBy: "failures" as const, ...(conn.health.lastErrorCode ? { pausedFor: conn.health.lastErrorCode } : {}) }
        : { pausedBy: "person" as const }
      : {}),
    ...(r.ours ? { ours: true as const } : {}),
  });
  /** One connection's reads: its rows, its failures, or nothing when no stream gives what is asked (or, kept only, nothing is kept). */
  const readOne = async (conn: DataConnection): Promise<Item[]> => {
    const m = manifestOf(conn.connectorId)!;
    const streams = ask.across ? streamsForUse(m, ask) : [streamForUse(m, ask)].filter((p): p is ProducedStream => p !== null);
    const items: Item[] = [];
    const toRead: ProducedStream[] = [];
    for (const stream of streams) {
      const kept = await collectedRows(ctx, conn, stream, ask, deps).catch(() => null);
      if (kept) items.push({ read: { ...baseOf(conn, m, stream), ...kept } });
      else if (!deps.keptOnly) toRead.push(stream);
    }
    if (!toRead.length) return items;
    if (!ask.across) {
      const stream = toRead[0]!;
      const r = await live(ctx, { kind: "job", job: deps.job }, conn.id, queryOf(stream), deps).catch(ours);
      return [...items, r.ok ? { read: liveRead(conn, m, stream, r.value) } : { failed: failedOf(conn, r) }];
    }
    // Every stream of the connection in one read: one session with its provider, one outcome on its health.
    const r = await liveMany(ctx, { kind: "job", job: deps.job }, conn.id, toRead.map(queryOf), deps).catch(ours);
    if (!r.ok) return [...items, { failed: failedOf(conn, r) }];
    toRead.forEach((stream, i) => {
      const one = r.value[i] ?? ours();
      items.push(one.ok ? { read: liveRead(conn, m, stream, one.value) } : { failed: failedOf(conn, one, stream.stream) });
    });
    return items;
  };
  // Every connection at once: each read is its own provider's, and one slow one never holds up the rest.
  const settled = await Promise.allSettled(conns.map(readOne));
  const out: UseResult = { reads: [], failed: [] };
  settled.forEach((s, i) => {
    if (s.status === "rejected") out.failed.push({ connectionId: conns[i]!.id, connectorId: conns[i]!.connectorId, code: "failed" });
    else
      for (const item of s.value) {
        if ("read" in item) out.reads.push(item.read);
        else out.failed.push(item.failed);
      }
  });
  return out;
}
