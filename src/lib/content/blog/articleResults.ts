import { addDays } from "@/lib/connectors/period";
import { planningConnections } from "@/lib/connectors/signals/review";
import { readDayDocs } from "@/lib/connectors/snapshots";
import { searchConsoleManifest } from "@/lib/connectors/manifests/searchConsole";
import { isRuleResultsKeptEnabled } from "@/lib/loops/picks/flags";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { RESULT_PARTS, RESULT_PART_KEYS, type ArticleResult, type ArticleResultPart, type ResultPartKey } from "@/lib/types/articleResult";
import type { DataConnection } from "@/lib/types/dataConnection";
import type { FreshnessPage } from "@/lib/types/freshness";
import type { MetricSnapshot } from "@/lib/types/metricSnapshot";
import { eraseArticleResults } from "./freshnessErase";
import { accountCovers, freshnessWatchId, signalPageKey } from "./freshnessPages";
import { pageChange } from "./refreshOutcome";
import { changedCopy, listRecords } from "./refreshRecords";

/**
 * Adds up what each live article got from Google (RULE_RESULTS_KEPT_ENABLED, Work task 53), after a
 * finished daily look: from the day it went live, and again from the day its page showed each
 * refresh, in three parts (src/lib/types/articleResult.ts), each once its last day is collected.
 *
 * - Search Console's daily page rows are kept 90 days, so the first run fills in what they still
 *   hold and says how many days that was. Every day's rows are read once, for all the articles.
 * - A day that wasn't collected is counted as missing, never as zero, and so is one whose rows were
 *   cut before the article's page.
 * - A part is written once. A second run the same day reads what is stored and writes nothing.
 * - Search Console's numbers go when their connection does (freshnessErase.ts): a pass that an
 *   erase overtook takes them away again.
 * Nothing learns from these yet. Server only.
 */

export const ARTICLE_RESULTS = {
  /** Parts added up in one look, the ones whose days go first at the front: the rest wait a day. */
  PARTS_PER_LOOK: 100,
  /** Results read at once: every article the watch knows, live and refreshed several times. */
  MAX_READ: 2000,
  /** How many Vizzy reads, newest first. */
  FOR_VIZZY: 20,
} as const;

const SEARCH_STREAM = searchConsoleManifest.produces[0]!.stream;
const KEEP_DAYS = searchConsoleManifest.produces[0]!.collect!.keepDays;

export interface ResultsDeps {
  db?: FirestoreLike;
  now?: () => Date;
  connections?: (ctx: TenantContext) => Promise<DataConnection[]>;
  /** No result is written past this: the rest wait for tomorrow. */
  deadlineMs?: number;
}

type Start = Pick<ArticleResult, "id" | "planId" | "workspaceId" | "began" | "startDay"> & { key: string };
interface Task {
  start: Start;
  part: ResultPartKey;
  from: string;
  to: string;
  sums: { clicks: number; impressions: number; positionWeight: number; days: number; daysCut: number };
}

/** A connection that can say what its days hold, with the span still kept. */
interface Source {
  conn: DataConnection;
  gen: number;
  oldest: string;
  /** The last day whose numbers Google no longer changes. */
  finalDay: string;
}

function sourceOf(conn: DataConnection): Source | null {
  const c = conn.collect;
  if (!conn.account || !c?.lastDay || !c.finalThrough) return null;
  const kept = addDays(c.lastDay, 1 - KEEP_DAYS);
  // Still filling its 90 days: a part that reaches further back waits until they are in.
  const oldest = !c.filled && c.backfilledTo && c.backfilledTo > kept ? c.backfilledTo : kept;
  return { conn, gen: c.gen, oldest, finalDay: c.finalThrough };
}

const stillFilling = (s: Source) => !s.conn.collect!.filled;

/** The parts of a start this source can add up now. Pure. */
function partsReady(start: Start, stored: ArticleResult | null, s: Source): Task[] {
  return RESULT_PART_KEYS.flatMap((part): Task[] => {
    if (stored?.[part]) return [];
    const [first, last] = RESULT_PARTS[part];
    const from = addDays(start.startDay, first);
    const to = addDays(start.startDay, last);
    // Not over yet, or gone before anything could add it up.
    if (to > s.finalDay || to < s.oldest) return [];
    if (from < s.oldest && stillFilling(s)) return [];
    return [{ start, part, from: from < s.oldest ? s.oldest : from, to, sums: { clicks: 0, impressions: 0, positionWeight: 0, days: 0, daysCut: 0 } }];
  });
}

/** One day's rows added to every part that holds the day. */
function addDay(tasks: ReadonlyMap<string, Task[]>, doc: MetricSnapshot, account: string): void {
  const day = doc.day;
  if (!day) return;
  const seen = new Set<string>();
  for (const row of doc.rows) {
    const key = signalPageKey(row.host, account, row.key);
    const mine = tasks.get(key);
    if (!mine) continue;
    seen.add(key);
    const impressions = Number(row.m.searchImpressions ?? 0);
    for (const t of mine) {
      if (day < t.from || day > t.to) continue;
      t.sums.clicks += Number(row.m.searchClicks ?? 0);
      t.sums.impressions += impressions;
      if (typeof row.m.searchPosition === "number") t.sums.positionWeight += row.m.searchPosition * impressions;
    }
  }
  for (const [key, mine] of tasks) {
    for (const t of mine) {
      if (day < t.from || day > t.to) continue;
      t.sums.days += 1;
      if (!seen.has(key) && (doc.floor || doc.more)) t.sums.daysCut += 1;
    }
  }
}

function partOf({ sums: s }: Task): ArticleResultPart {
  // Every day it had was cut before its page: its numbers aren't known, as with no day at all.
  if (s.days === s.daysCut) return { clicks: null, impressions: null, position: null, days: s.days, daysCut: s.daysCut };
  return { clicks: s.clicks, impressions: s.impressions, position: s.impressions ? Math.round((s.positionWeight / s.impressions) * 10) / 10 : null, days: s.days, daysCut: s.daysCut };
}

/** Add up every part that is final and not kept yet. Returns how many results it wrote. */
export async function addArticleResults(ctx: TenantContext, deps: ResultsDeps = {}): Promise<number> {
  if (!isRuleResultsKeptEnabled()) return 0;
  const repo = forTenant(ctx, deps.db);
  const late = () => deps.deadlineMs !== undefined && Date.now() > deps.deadlineMs;
  const at = (deps.now ?? (() => new Date()))().toISOString();
  const watch = () => repo.freshnessWatch.getById(freshnessWatchId(ctx.tenantId));
  const doc = await watch();
  const clears = doc?.searchConsoleClears ?? 0;
  const pages = (doc?.pages ?? []).filter((p) => p.since);
  if (!pages.length) return 0;
  const conns = deps.connections ? await deps.connections(ctx) : [...(await planningConnections(ctx, { db: deps.db })).values()];
  const sources = conns.flatMap((c) => sourceOf(c) ?? []);
  if (!sources.length) return 0;

  const starts = await startsOf(ctx, pages, deps);
  const stored = new Map((await repo.articleResults.find({ limit: ARTICLE_RESULTS.MAX_READ })).map((r) => [r.id, r] as const));
  const work: Array<{ source: Source; task: Task; kept: ArticleResult | null }> = [];
  const changed = new Map<string, string | null>();
  for (const s of starts) {
    const kept = stored.get(s.id) ?? null;
    const reads = sources.filter((x) => accountCovers(x.conn.account, s.key.split("/")[0]!));
    // Its numbers are one connection's: it goes on with its own, and starts again with another's.
    const own = reads.find((x) => kept?.connectionId === x.conn.id && kept.gen === x.gen);
    const source = own ?? reads[0];
    const same = own ? kept : null;
    // The day it began stays the one its first part was counted from.
    const start = same ? { ...s, startDay: same.startDay } : s;
    changed.set(s.id, earliest(same?.changedOn, changedAfter(start, starts, pages)));
    if (source) for (const task of partsReady(start, same, source)) work.push({ source, task, kept: same });
  }
  work.sort((a, b) => a.task.from.localeCompare(b.task.from));
  const now = work.slice(0, ARTICLE_RESULTS.PARTS_PER_LOOK);

  for (const source of new Set(now.map((w) => w.source))) {
    const tasks = now.filter((w) => w.source === source).map((w) => w.task);
    const byKey = new Map<string, Task[]>();
    for (const t of tasks) byKey.set(t.start.key, [...(byKey.get(t.start.key) ?? []), t]);
    const from = tasks.map((t) => t.from).sort()[0]!;
    const to = tasks.map((t) => t.to).sort().at(-1)!;
    await readDayDocs(ctx, { id: source.conn.id, gen: source.gen }, SEARCH_STREAM, "page", from, to, { db: deps.db, each: (d) => addDay(byKey, d, source.conn.account) });
  }

  let written = 0;
  for (const id of new Set(now.map((w) => w.task.start.id))) {
    if (late()) break;
    const mine = now.filter((w) => w.task.start.id === id);
    const { source, task, kept } = mine[0]!;
    const parts = Object.fromEntries(mine.map((w) => [w.task.part, partOf(w.task)])) as Partial<Record<ResultPartKey, ArticleResultPart>>;
    const { key: _key, id: _id, ...start } = task.start;
    void _key;
    void _id;
    let cameFrom = kept?.cameFrom ?? null;
    if (!kept) {
      const plan = await getContentPlan(ctx, start.workspaceId, start.planId, deps.db);
      // Deleted since the look: nothing to keep a result for.
      if (!plan) continue;
      cameFrom = plan.cameFrom ?? null;
    }
    const whole = { ...start, cameFrom, connectionId: source.conn.id, gen: source.gen, changedOn: changed.get(id) ?? null, d28: null, d56: null, d90: null, ...parts, updatedAt: at };
    await repo.articleResults.upsert(
      id,
      () => ({ ...whole, createdAt: at }),
      (cur) => (cur.connectionId === source.conn.id && cur.gen === source.gen ? { ...onlyNew(cur, parts), changedOn: whole.changedOn, updatedAt: at } : whole),
    );
    written += 1;
  }
  // A page that changed again after its parts were added up says so, whatever else is due.
  for (const [id, changedOn] of changed) {
    const kept = stored.get(id);
    if (late()) break;
    if (!kept || !changedOn || kept.changedOn === changedOn || now.some((w) => w.task.start.id === id)) continue;
    await repo.articleResults.claim(id, (cur) => (cur.changedOn === changedOn ? null : { changedOn, updatedAt: at }));
    written += 1;
  }

  // An erase that began since moves this count on before it deletes (freshnessErase.ts), so it may
  // have passed before these were written. Only a connection that ended loses them: another one's
  // erase leaves totals whose days may be gone, and nothing could add those up again.
  if (!written) return 0;
  const moved = await watch().then(
    (d) => (d?.searchConsoleClears ?? 0) !== clears,
    () => true,
  );
  if (!moved) return written;
  for (const s of new Set(now.map((w) => w.source))) {
    const conn = await repo.dataConnections.getById(s.conn.id).catch(() => null);
    if (conn?.status === "connected" && conn.collect?.gen === s.gen) continue;
    await eraseArticleResults(ctx, s.conn.id, [s.gen], deps);
  }
  return written;
}

const earliest = (...days: Array<string | null | undefined>): string | null => days.filter((d): d is string => Boolean(d)).sort()[0] ?? null;

const onlyNew = (cur: ArticleResult, parts: Partial<Record<ResultPartKey, ArticleResultPart>>) => Object.fromEntries(Object.entries(parts).filter(([k]) => !cur[k as ResultPartKey]));

/** Every day an article's numbers begin from: when it went live, and when its page showed each refresh. */
async function startsOf(ctx: TenantContext, pages: readonly FreshnessPage[], deps: ResultsDeps): Promise<Start[]> {
  const records = (await listRecords(ctx, deps)).filter(changedCopy);
  return pages.flatMap((p): Start[] => {
    const base = { planId: p.planId, workspaceId: p.workspaceId, key: p.key };
    const refreshes = records.flatMap((r): Start[] => {
      const change = r.planId === p.planId ? pageChange(r, records, pages) : null;
      return change ? [{ ...base, id: `ares_${p.planId}_${r.reviewId}`, began: "refresh", startDay: change.newOn }] : [];
    });
    return [{ ...base, id: `ares_${p.planId}_live`, began: "live", startDay: p.since! }, ...refreshes];
  });
}

/** The first day after a start, within its 90, that the article's page changed again. Pure. */
function changedAfter(start: Start, starts: readonly Start[], pages: readonly FreshnessPage[]): string | null {
  const end = addDays(start.startDay, RESULT_PARTS.d90[1]);
  const days = [...starts.filter((s) => s.planId === start.planId && s.began === "refresh").map((s) => s.startDay), pages.find((p) => p.planId === start.planId)?.updatedOn ?? ""];
  return days.filter((d) => d > start.startDay && d <= end).sort()[0] ?? null;
}

/** The newest results from connections Vizzy may still read, for list_articles_due. */
export async function resultsForVizzy(ctx: TenantContext, pages: readonly FreshnessPage[], deps: ResultsDeps = {}): Promise<Array<ArticleResult & { page: string }>> {
  if (!isRuleResultsKeptEnabled()) return [];
  const rows = await forTenant(ctx, deps.db).articleResults.find({ limit: ARTICLE_RESULTS.MAX_READ });
  if (!rows.length) return [];
  const conns = new Set((deps.connections ? await deps.connections(ctx) : [...(await planningConnections(ctx, { db: deps.db })).values()]).map((c) => `${c.id} ${c.collect?.gen ?? 0}`));
  const keyOf = new Map(pages.map((p) => [p.planId, p.key] as const));
  return rows
    .filter((r) => conns.has(`${r.connectionId} ${r.gen}`) && keyOf.has(r.planId))
    .sort((a, b) => b.startDay.localeCompare(a.startDay) || a.id.localeCompare(b.id))
    .slice(0, ARTICLE_RESULTS.FOR_VIZZY)
    .map((r) => ({ ...r, page: keyOf.get(r.planId)! }));
}
