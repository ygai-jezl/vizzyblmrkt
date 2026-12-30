import { searchConsoleManifest } from "@/lib/connectors/manifests/searchConsole";
import { planningConnections } from "@/lib/connectors/signals/review";
import { readDayDocs } from "@/lib/connectors/snapshots";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { PageWindow, RefreshRecord } from "@/lib/types/articleRefresh";
import type { DataConnection } from "@/lib/types/dataConnection";
import type { FreshnessPage } from "@/lib/types/freshness";
import type { MetricSnapshot } from "@/lib/types/metricSnapshot";
import { accountCovers, articlePageKey, freshnessWatchId, signalPageKey } from "./freshnessPages";
import { changedCopy, listRecords, recordId, resultOf } from "./refreshRecords";

/**
 * What came of a refresh (BLOG_REFRESH_ENABLED): Search Console's clicks, impressions and position
 * for the article's page over the 28 days before its live page changed and the 28 days after,
 * beside the brand's other articles that were live and left alone all through those days (the
 * control, so a seasonal dip isn't blamed on a clock). Read from the daily page rows Search Console's
 * connection keeps for 90 days, once the 28 days after are final. Google's numbers stay inside the
 * brand: this writes them on the brand's own record only.
 */

export const OUTCOME = {
  WINDOW_DAYS: 28,
  /** Search Console's days are final about 3 days late. */
  LAG_DAYS: 3,
  /** Daily page rows are kept this long; a window older than this can't be read. */
  KEPT_DAYS: 90,
  PER_BRAND_PER_DAY: 10,
} as const;

const SEARCH_STREAM = searchConsoleManifest.produces[0]!.stream;
const DAY_MS = 86_400_000;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export interface OutcomeDeps {
  db?: FirestoreLike;
  now?: () => Date;
  connections?: (ctx: TenantContext) => Promise<DataConnection[]>;
  /** Day docs for a connection's page grouping (tests). */
  dayDocs?: (ctx: TenantContext, conn: DataConnection, from: string, to: string, each: (doc: MetricSnapshot) => void) => Promise<void>;
}

interface Sums {
  clicks: number;
  impressions: number;
  positionWeight: number;
}
const empty = (): Sums => ({ clicks: 0, impressions: 0, positionWeight: 0 });
const windowOf = (s: Sums): PageWindow => ({ clicks: s.clicks, impressions: s.impressions, position: s.impressions ? Math.round((s.positionWeight / s.impressions) * 10) / 10 : null });

/** Clicks after against before, beside the control's change. Null when either has nothing to compare. */
export function liftOf(before: number, after: number, controlBefore: number, controlAfter: number): number | null {
  if (before <= 0 || controlBefore <= 0 || controlAfter <= 0) return null;
  return Math.round(((after / before) / (controlAfter / controlBefore) - 1) * 1000) / 1000;
}

const noSearchConsole = (at: string): NonNullable<RefreshRecord["outcome"]> => ({ searchConsole: false, before: null, after: null, control: null, lift: null, measuredAt: at, way: 2 });

/**
 * Measure the brand's refreshes whose 28 days after are now final. Returns how many it measured.
 *
 * What can't be read today is tried again tomorrow, and nothing is stored: the connections or the
 * brand's articles didn't answer, no connection reads the page just now, or its last days aren't
 * collected yet. A refresh is said to have no Search Console only once the days before it are gone,
 * so one bad day never costs it its result. One whose live page never showed the change has none.
 *
 * A result stored the old way (resultOf) is measured again, once, while its days are still kept.
 */
export async function measureOutcomes(ctx: TenantContext, deps: OutcomeDeps = {}): Promise<number> {
  const now = (deps.now ?? (() => new Date()))();
  const at = now.toISOString();
  // No page can have shown a change for 28 days before the change itself is that old.
  const ready = now.getTime() - (OUTCOME.WINDOW_DAYS + OUTCOME.LAG_DAYS) * DAY_MS;
  const records = await listRecords(ctx, deps).catch(() => [] as RefreshRecord[]);
  const due = records
    .filter(changedCopy)
    .filter((r) => !resultOf(r) && Date.parse(r.decision.at) <= ready)
    // The oldest first: its days are the next to go.
    .sort((a, b) => a.decision.at.localeCompare(b.decision.at));
  if (!due.length) return 0;
  const watch = () => forTenant(ctx, deps.db).freshnessWatch.getById(freshnessWatchId(ctx.tenantId));
  let conns: DataConnection[];
  let pages: FreshnessPage[];
  let clears: number;
  try {
    const doc = await watch();
    pages = doc?.pages ?? [];
    clears = doc?.searchConsoleClears ?? 0;
    conns = deps.connections ? await deps.connections(ctx) : [...(await planningConnections(ctx, { db: deps.db })).values()];
  } catch (err) {
    console.warn(`[refresh] results for ${ctx.tenantId} wait for tomorrow:`, err instanceof Error ? err.message.slice(0, 160) : "error");
    return 0;
  }
  const repo = forTenant(ctx, deps.db).refreshRecords;
  let measured = 0;
  let read = 0;
  for (const r of due) {
    const plan = planOf(r, conns, records, pages, now);
    if (plan === "wait") continue;
    // Only a result reads 56 days of rows, so only those count against the day's cap.
    if (plan !== "none" && (read += 1) > OUTCOME.PER_BRAND_PER_DAY) break;
    const outcome = plan === "none" ? noSearchConsole(at) : await measureOne(ctx, r, plan, records, pages, at, deps).catch(() => null);
    if (!outcome) continue;
    const done = await repo.claim(recordId(r.reviewId), (cur) => (resultOf(cur) ? null : { outcome })).catch(() => null);
    if (!done) continue;
    // An erase that began since moves this count on before it clears the records (freshnessErase.ts),
    // so what was read before it is taken back here when the erase may already have passed.
    const erased = outcome.from
      ? await watch().then(
          (d) => (d?.searchConsoleClears ?? 0) !== clears,
          () => true,
        )
      : false;
    if (erased) {
      await repo.claim(recordId(r.reviewId), (cur) => (cur.outcome?.measuredAt === at ? { outcome: null } : null));
      return measured;
    }
    measured += 1;
  }
  return measured;
}

/** What to read for a refresh's result. */
interface Reading {
  conn: DataConnection;
  gen: number;
  /** The article's page, as Search Console keys it. */
  key: string;
  /** The first day read, the last day its page was the old copy, the first it was the new, and the last day read. */
  from: string;
  oldOn: string;
  newOn: string;
  to: string;
}

const addDays = (day: string, days: number) => dayOf(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS);

/**
 * When the live page went from the old copy to the new: what the daily look saw, or, for a page
 * whose own date said so first (a live check, or a refresh from before the look kept this), that
 * date. Null until it shows the change, and for good when another refresh came first. Pure.
 */
export function pageChange(r: RefreshRecord, all: readonly RefreshRecord[], pages: readonly FreshnessPage[]): { oldOn: string; newOn: string } | null {
  const applied = dayOf(Date.parse(r.decision!.at));
  // Its page was the old copy on the day it was applied, at least until then.
  const oldOn = r.page?.oldOn && r.page.oldOn > applied ? r.page.oldOn : applied;
  if (r.page?.newOn) return { oldOn, newOn: r.page.newOn };
  if (all.some((x) => x.planId === r.planId && changedCopy(x) && x.decision.at > r.decision!.at)) return null;
  const updatedOn = pages.find((p) => p.planId === r.planId)?.updatedOn;
  return updatedOn && updatedOn >= oldOn ? { oldOn, newOn: updatedOn } : null;
}

/** What to read for a refresh's result, "wait" to try again tomorrow, or "none": nothing reads its page, and the days before it are gone. Pure. */
function planOf(r: RefreshRecord, conns: readonly DataConnection[], all: readonly RefreshRecord[], pages: readonly FreshnessPage[], now: Date): Reading | "wait" | "none" {
  const change = pageChange(r, all, pages);
  if (!change) return "wait";
  const from = addDays(change.oldOn, -OUTCOME.WINDOW_DAYS);
  const to = addDays(change.newOn, OUTCOME.WINDOW_DAYS);
  if (to > dayOf(now.getTime() - OUTCOME.LAG_DAYS * DAY_MS)) return "wait";
  if (from < dayOf(now.getTime() - OUTCOME.KEPT_DAYS * DAY_MS)) return "none";
  const key = r.observation.liveUrl ? articlePageKey(r.observation.liveUrl) : null;
  if (!key) return "none";
  const host = new URL(r.observation.liveUrl!).hostname;
  const conn = conns.find((c) => c.account && accountCovers(c.account, host));
  const collect = conn?.collect;
  if (!conn || !collect || collect.gen === undefined || collect.gen === null) return "wait";
  if (collect.lastDay && collect.lastDay < to) return "wait";
  return { conn, gen: collect.gen, key, from, ...change, to };
}

async function measureOne(
  ctx: TenantContext,
  r: RefreshRecord,
  { conn, gen, key, from, oldOn, newOn, to }: Reading,
  all: RefreshRecord[],
  pages: readonly FreshnessPage[],
  at: string,
  deps: OutcomeDeps,
): Promise<NonNullable<RefreshRecord["outcome"]>> {
  // The control: the brand's other articles, live before these days began and left alone through
  // them. One that went live or changed in them brings clicks of its own, which would read as the
  // refresh doing worse.
  const inside = (day: string | null | undefined) => Boolean(day && day >= from && day <= to);
  const refreshed = new Set(
    all
      .filter((x) => changedCopy(x) && x.observation.liveUrl && (inside(dayOf(Date.parse(x.decision.at))) || inside(x.page?.newOn)))
      .map((x) => articlePageKey(x.observation.liveUrl!)),
  );
  refreshed.add(key);
  const leftAlone = (p: FreshnessPage) => Boolean(p.since && p.since < from) && !inside(p.updatedOn);
  const control = new Set(pages.filter((p) => leftAlone(p) && !refreshed.has(p.key)).map((p) => p.key));

  const before = empty();
  const after = empty();
  const ctrl = { before: 0, after: 0, seen: new Set<string>() };
  const each = (doc: MetricSnapshot) => {
    // Days its page may have been either copy count on neither side.
    if (!doc.day || (doc.day >= oldOn && doc.day <= newOn)) return;
    const late = doc.day > newOn;
    for (const row of doc.rows) {
      const k = signalPageKey(row.host, conn.account, row.key);
      const clicks = Number(row.m.searchClicks ?? 0);
      if (k === key) {
        const s = late ? after : before;
        const imp = Number(row.m.searchImpressions ?? 0);
        s.clicks += clicks;
        s.impressions += imp;
        if (typeof row.m.searchPosition === "number") s.positionWeight += row.m.searchPosition * imp;
      } else if (control.has(k)) {
        if (late) ctrl.after += clicks;
        else ctrl.before += clicks;
        ctrl.seen.add(k);
      }
    }
  };
  if (deps.dayDocs) await deps.dayDocs(ctx, conn, from, to, each);
  else await readDayDocs(ctx, { id: conn.id, gen }, SEARCH_STREAM, "page", from, to, { db: deps.db, each });

  return {
    searchConsole: true,
    before: windowOf(before),
    after: windowOf(after),
    control: { before: ctrl.before, after: ctrl.after, pages: ctrl.seen.size },
    lift: liftOf(before.clicks, after.clicks, ctrl.before, ctrl.after),
    measuredAt: at,
    way: 2,
    from: { connectionId: conn.id, gen },
  };
}
