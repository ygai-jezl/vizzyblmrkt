import { bareHost } from "@/lib/content/blog/freshnessPages";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { OUTCOME_KINDS, OUTCOMES, connectionHref, coverageFor, givesSource, outcomeCoverage, type CoverageConnection, type CoverageTable, type KindCoverage, type OutcomeKind, type OutcomeSource } from "@/lib/metrics/outcomes";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { DataConnection } from "@/lib/types/dataConnection";
import { readByUse, type UseDeps, type UseRead, type UseResult, type UseRow } from "./byUse";
import { feedsPlanning } from "./grants";
import { shownState } from "./health";
import { pageKey } from "./keys";
import { LIVE_LIMITS, type ConnectorManifest } from "./manifest";
import { cleanPagePath } from "./paths";
import { listConnectors } from "./registry";

/**
 * The kinds of result a brand's article pages had, from whatever it has connected
 * (STRATEGY_RESULTS_ENABLED, ADR-0019). For each kind (src/lib/metrics/outcomes.ts), the first source
 * in order that a shared connection gives is read through readByUse, by page over the last 28 days,
 * and its rows are joined to the brand's live article pages. One connection supplies each kind, so
 * nothing is counted twice: of several, the one that matched the most article pages.
 *
 * - The brand comes only from ctx: connections are read through forTenant, so another brand's are
 *   never seen, and readByUse reads only connections both members and Vizzy may read.
 * - A read is capped at LIVE_LIMITS.maxRows rows a connection (the top pages the tool lists), and
 *   `more` names each kind whose read had more rows than that, so its numbers may be low.
 * - A kind read for the whole site only (Cloudflare's visits) is never split by page: it is a site
 *   total in `site`.
 * - A read that fails leaves that kind out with its code; it never stops the other kinds.
 */

export interface OutcomePage {
  /** The page's key as articlePageKey writes it: host and path. */
  key: string;
  url: string;
}

export interface OutcomeRead {
  coverage: KindCoverage[];
  /** Each article page's numbers, by meaning, from the one connection each kind was read from. */
  byPage: Record<string, Partial<Record<MeaningKey, number>>>;
  /** Totals for kinds read for the whole site only. */
  site: Partial<Record<MeaningKey, number>>;
  /** Kinds whose read was capped: the tool has more rows than were read. */
  more: OutcomeKind[];
  /** The days each measured kind's numbers cover, in the tool's own zone. */
  periods: Partial<Record<OutcomeKind, { from: string; to: string }>>;
  /** Connections whose read failed, with the code. */
  failed: Array<{ kind: OutcomeKind; connectionId: string; code: string }>;
}

export interface OutcomeDeps extends Omit<UseDeps, "job"> {
  /** The connectors offered in this build (registry.ts listConnectors; tests pass their own). */
  catalog?: () => readonly ConnectorManifest[];
  /** The reader by kind of data (tests pass their own). */
  read?: (ctx: TenantContext, use: OutcomeSource["use"], ask: Parameters<typeof readByUse>[2], deps: UseDeps) => Promise<UseResult>;
}

/** The most connections looked at, as readByUse looks at. */
export const MAX_CONNECTIONS = 50;

/** An account's host when it is a site (a domain, a URL prefix or a "sc-domain:" property), else null (a property or zone id). */
export function hostOfAccount(account: string): string | null {
  const host = account.trim().toLowerCase().replace(/^sc-domain:/, "").replace(/^https?:\/\//, "").split("/")[0] ?? "";
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? bareHost(host) : null;
}

const hostAndPath = (url: string): { host: string; path: string } | null => {
  try {
    const u = new URL(url);
    return { host: bareHost(u.hostname), path: cleanPagePath(u.pathname) };
  } catch {
    return null;
  }
};

/** A path without its trailing slash, except the root: /blog/post and /blog/post/ are one page. */
const trimSlash = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") || "/" : path);
/** A page key (host and path) with its path's trailing slash taken off. */
const sameKey = (key: string) => {
  const at = key.indexOf("/");
  return at < 0 ? key : `${key.slice(0, at)}${trimSlash(key.slice(at))}`;
};

/**
 * A joiner from a connection's page rows to the brand's article pages. Pure. A row matches by host
 * and path when it knows its host (its own, a full address, or the account's when the account is a
 * site); otherwise by path alone, and only when one article has that path (on the account's site,
 * or its subdomains, when the account is one). A trailing slash never tells two pages apart. A row
 * that matches nothing is left out. It answers the article's own key.
 */
export function pageJoiner(pages: readonly OutcomePage[]): (row: Pick<UseRow, "keys">, account: string) => string | null {
  const keys = new Map<string, string>();
  const byPath = new Map<string, Array<{ key: string; host: string }>>();
  for (const p of pages) {
    if (!keys.has(sameKey(p.key))) keys.set(sameKey(p.key), p.key);
    const hp = hostAndPath(p.url);
    if (!hp) continue;
    const path = trimSlash(hp.path);
    byPath.set(path, [...(byPath.get(path) ?? []), { key: p.key, host: hp.host }]);
  }
  const hit = (k: string | null) => (k ? (keys.get(sameKey(k)) ?? null) : null);
  return (row, account) => {
    const raw = (row.keys.page ?? "").trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw)) {
      const hp = hostAndPath(raw);
      return hit(hp ? pageKey(hp.host, hp.path) : null);
    }
    const own = (row.keys.host ?? "").trim();
    if (own) return hit(pageKey(bareHost(own), raw));
    const site = hostOfAccount(account);
    if (site) {
      const k = hit(pageKey(site, raw));
      if (k) return k;
    }
    const near = (byPath.get(trimSlash(cleanPagePath(raw))) ?? []).filter((p) => !site || p.host === site || p.host.endsWith(`.${site}`));
    return near.length === 1 ? near[0]!.key : null;
  };
}

/** A connection as coverage needs it, as of now: never its secrets. */
export const coverageOf = (c: DataConnection, now: Date = new Date()): CoverageConnection => ({
  id: c.id,
  connectorId: c.connectorId,
  status: c.status,
  account: c.account,
  grants: c.grants,
  createdAt: c.createdAt,
  health: c.health ? { state: c.health.state } : null,
  ...(c.health && shownState(c, now) !== "ok" ? { working: false } : {}),
});

/** The brand's connections as coverage needs them: never their secrets. */
export async function coverageConnections(ctx: TenantContext, deps: Pick<UseDeps, "db"> = {}): Promise<CoverageConnection[]> {
  const all = await forTenant(ctx, deps.db).dataConnections.find({ where: [["status", "==", "connected"]], limit: MAX_CONNECTIONS });
  return all.map((c) => coverageOf(c));
}

/**
 * What each kind of a table can be measured from now, without reading any numbers: How it went's
 * kinds of result (OUTCOMES) unless a feature passes its own table, as a deck does.
 */
export function liveCoverage(ctx: TenantContext, deps?: Pick<OutcomeDeps, "db" | "catalog">): Promise<KindCoverage[]>;
export function liveCoverage<K extends string>(ctx: TenantContext, deps: Pick<OutcomeDeps, "db" | "catalog">, table: CoverageTable<K>): Promise<KindCoverage<K>[]>;
export async function liveCoverage(ctx: TenantContext, deps: Pick<OutcomeDeps, "db" | "catalog"> = {}, table: CoverageTable<string> = OUTCOMES): Promise<KindCoverage<string>[]> {
  return coverageFor(table, await coverageConnections(ctx, deps), (deps.catalog ?? listConnectors)());
}

/**
 * The kinds of result on the brand's live article pages over the last 28 days. `pages` are the
 * brand's own live articles (freshnessPages.ts liveArticles). Never throws for one kind's failure.
 */
export async function readOutcomes(ctx: TenantContext, pages: readonly OutcomePage[], deps: OutcomeDeps = {}): Promise<OutcomeRead> {
  const catalog = (deps.catalog ?? listConnectors)();
  const manifests = new Map(catalog.map((m) => [m.id, m] as const));
  const connections = await coverageConnections(ctx, deps);
  const accounts = new Map(connections.map((c) => [c.id, c.account] as const));
  const read = deps.read ?? readByUse;
  const useDeps: UseDeps = { ...deps, job: "strategy_month", manifestOf: deps.manifestOf ?? ((id) => manifests.get(id) ?? null) };
  const join = pageJoiner(pages);
  const matched: Record<string, number> = {};
  const failed: OutcomeRead["failed"] = [];
  /** Each connection's read, by the source it was read for. */
  const got = new Map<string, { read: UseRead; source: OutcomeSource }>();
  /** The connections read for each kind: only these are ranked for it. */
  const readFor = new Map<OutcomeKind, Set<string>>(OUTCOME_KINDS.map((k) => [k, new Set<string>()]));
  const readKey = (connectionId: string, s: OutcomeSource) => `${connectionId}|${s.use}|${s.by}|${s.measures.join(",")}`;

  /** One kind: the first source a shared, working connection gives, then the next only if every read of it failed. */
  const readKind = async (kind: OutcomeKind) => {
    for (const source of OUTCOMES[kind].sources) {
      const candidates = connections.filter((c) => c.account && feedsPlanning(c.grants) && c.health?.state !== "broken" && manifests.has(c.connectorId) && givesSource(manifests.get(c.connectorId)!, source));
      if (!candidates.length) continue;
      const ids = new Set(candidates.map((c) => c.id));
      let result: UseResult;
      try {
        result = await read(ctx, source.use, { measures: source.measures, by: source.by, period: "last_28_days", limit: LIVE_LIMITS.maxRows }, useDeps);
      } catch {
        for (const c of candidates) failed.push({ kind, connectionId: c.id, code: "failed" });
        continue;
      }
      for (const f of result.failed) if (ids.has(f.connectionId)) failed.push({ kind, connectionId: f.connectionId, code: f.code });
      const reads = result.reads.filter((r) => ids.has(r.connectionId));
      for (const r of reads) {
        got.set(readKey(r.connectionId, source), { read: r, source });
        readFor.get(kind)!.add(r.connectionId);
        if (!source.siteOnly) {
          const account = accounts.get(r.connectionId) ?? "";
          matched[r.connectionId] = Math.max(matched[r.connectionId] ?? 0, new Set(r.rows.map((row) => join(row, account)).filter(Boolean)).size);
        }
      }
      if (reads.length) return;
    }
  };
  await Promise.all(OUTCOME_KINDS.map((k) => readKind(k).catch(() => undefined)));

  const hitOf = (c: Extract<KindCoverage, { state: "measured" }>) => [...got.values()].find((g) => g.read.connectionId === c.connectionId && g.source.measures[0] === c.measure);
  // Each kind ranks only the connections actually read for it; every other one counts as not read
  // for this kind alone, so the kind is failed only when none of its shared connections was read.
  // Every connection still connected and shared for a kind, read or not, as the also connected list.
  const all = outcomeCoverage(connections, catalog, { matched });
  const othersThan = (i: number, chosen: string) => {
    const a = all[i]!;
    const list = a.state === "measured" ? [{ connectionId: a.connectionId, connector: a.connector }, ...a.alsoConnected] : [];
    return list.filter((x, j) => x.connectionId !== chosen && list.findIndex((y) => y.connectionId === x.connectionId) === j);
  };
  const coverage = OUTCOME_KINDS.map((kind, i): KindCoverage => {
    const read = readFor.get(kind)!;
    const ranked = outcomeCoverage(connections, catalog, { matched, failed: connections.filter((x) => !read.has(x.id)).map((x) => x.id) })[i]!;
    const c: KindCoverage = ranked.state === "measured" ? { ...ranked, alsoConnected: othersThan(i, ranked.connectionId) } : ranked;
    // Measured, but no read of its source came back this time: it failed.
    if (c.state !== "measured" || hitOf(c)) return c;
    return { kind, state: "failed", connectionId: c.connectionId, connectorId: c.connectorId, connector: c.connector, href: connectionHref(c.connectionId) };
  });

  const out: OutcomeRead = { coverage, byPage: {}, site: {}, more: [], periods: {}, failed };
  for (const c of coverage) {
    if (c.state !== "measured") continue;
    const hit = hitOf(c);
    if (!hit) continue;
    const { read: r, source } = hit;
    if (r.more) out.more.push(c.kind);
    if (r.period) out.periods[c.kind] = { from: r.period.from, to: r.period.to };
    if (source.siteOnly) {
      for (const k of source.measures) out.site[k] = r.rows.reduce((t, row) => t + (typeof row.m[k] === "number" ? row.m[k]! : 0), 0);
      continue;
    }
    const account = accounts.get(r.connectionId) ?? "";
    for (const row of r.rows) {
      const key = join(row, account);
      if (!key) continue;
      const into = (out.byPage[key] ??= {});
      for (const k of source.measures) {
        const v = row.m[k];
        if (typeof v === "number" && Number.isFinite(v)) into[k] = (into[k] ?? 0) + v;
      }
    }
  }
  return out;
}
