import { pageKeyOf } from "@/lib/analytics/viewIngest";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { LaunchPage, PageCheckResult } from "@/lib/types/launchPage";

/**
 * The pages of the brand's own that carry a launch's waitlist (Work task 20): Your pages on the
 * Page & widget tab. A page joins the list by its first counted visit (`recordSeen`, only for a
 * page on one of the brand's verified domains) or with Connect a page (`connectPage`).
 *
 * A visit can be sent by anyone, so seen pages never crowd out the rest: a launch keeps up to 50
 * connected pages and, apart from them, up to 20 pages seen on a visit. A new seen page makes room
 * by dropping the seen page visited longest ago, at most 5 new seen pages join a launch an hour on
 * each instance, and the daily check reads each new seen page once, dropping it when it isn't on a
 * verified domain and showing Couldn't reach it when it can't be read (src/lib/sites/pageCheckLane.ts).
 * A page past the caps still counts its visits, under other pages.
 */

export const MAX_CONNECTED_PAGES = 50;
export const MAX_SEEN_PAGES = 20;
/** New seen pages a launch takes in an hour, on one instance, whoever sends the visits. */
export const NEW_SEEN_PER_HOUR = 5;
/** A seen page's visit is written at most once an hour per instance: a visit is only a count. */
const SEEN_EVERY_MS = 60 * 60_000;
const HOUR_MS = 60 * 60_000;
const MAX_REMEMBERED = 5_000;
/** How long a launch's listed pages are remembered for counting its visits. */
const LISTED_MS = 60_000;
/** Visits this recent mean the waitlist is on the page, unless a newer check says otherwise. */
export const LIVE_BY_VISIT_MS = 30 * 24 * 60 * 60_000;

const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120);

/** A page's id: one per page per launch. */
export function launchPageId(campaignId: string, pageUrl: string): string {
  return `lp:${safe(campaignId)}:${pageKeyOf(pageUrl)}`;
}

type Deps = { db?: FirestoreLike; nowMs?: number };
type Ctx = Pick<TenantContext, "tenantId" | "region">;
const repoOf = (ctx: Ctx, db?: FirestoreLike) => forTenant({ ...ctx, source: "system" } as TenantContext, db);

const recent = new Map<string, number>();
const newSeen = new Map<string, { count: number; until: number }>();
const listed = new Map<string, { keys: Set<string>; until: number }>();

/** Test helper. */
export function __resetSeenPages(): void {
  recent.clear();
  newSeen.clear();
  listed.clear();
}

function newSeenAllowed(memo: string, nowMs: number): boolean {
  const w = newSeen.get(memo);
  if (!w || nowMs >= w.until) {
    if (newSeen.size >= MAX_REMEMBERED) newSeen.clear();
    newSeen.set(memo, { count: 1, until: nowMs + HOUR_MS });
    return true;
  }
  w.count += 1;
  return w.count <= NEW_SEEN_PER_HOUR;
}

/**
 * The page keys on a launch's list, for counting its visits by page: a page that isn't on the
 * list counts under other. Remembered for a minute on each instance.
 */
export async function listedPageKeys(ctx: Ctx, campaignId: string, deps: Deps = {}): Promise<ReadonlySet<string>> {
  const nowMs = deps.nowMs ?? Date.now();
  const memo = `${ctx.tenantId}:${campaignId}`;
  const hit = listed.get(memo);
  if (hit && hit.until > nowMs) return hit.keys;
  const rows = await repoOf(ctx, deps.db).launchPages.find({ where: [["campaignId", "==", campaignId]], limit: MAX_CONNECTED_PAGES + MAX_SEEN_PAGES + 10 });
  const keys = new Set(rows.map((r) => r.pageKey));
  if (listed.size >= MAX_REMEMBERED) listed.clear();
  listed.set(memo, { keys, until: nowMs + LISTED_MS });
  return keys;
}

/**
 * A counted visit from a page on one of the brand's verified domains: add the page to the launch's
 * list, or note its latest visit. Best effort and throttled; never throws.
 */
export async function recordSeen(ctx: Ctx, campaignId: string, pageUrl: string, deps: Deps = {}): Promise<void> {
  const nowMs = deps.nowMs ?? Date.now();
  const id = launchPageId(campaignId, pageUrl);
  const memo = `${ctx.tenantId}:${id}`;
  const last = recent.get(memo);
  if (last !== undefined && nowMs - last < SEEN_EVERY_MS) return;
  if (recent.size >= MAX_REMEMBERED) recent.clear();
  recent.set(memo, nowMs);
  try {
    const repos = repoOf(ctx, deps.db);
    const repo = repos.launchPages;
    const at = new Date(nowMs).toISOString();
    const existing = await repo.getById(id);
    if (existing) {
      await repo.update(id, { lastVisitAt: at, ...(existing.firstVisitAt ? {} : { firstVisitAt: at }), updatedAt: at });
      return;
    }
    if (!newSeenAllowed(`${ctx.tenantId}:${campaignId}`, nowMs)) return;
    // A launch deleted a moment ago may still be remembered as there: never give it a page back.
    if (!(await repos.campaigns.getById(campaignId))) return;
    const seen = await repo.find({ where: [["campaignId", "==", campaignId], ["connected", "==", false]], limit: MAX_SEEN_PAGES + 10 });
    if (seen.length >= MAX_SEEN_PAGES) {
      const oldest = [...seen].sort((a, b) => (a.lastVisitAt ?? "").localeCompare(b.lastVisitAt ?? ""));
      for (const p of oldest.slice(0, seen.length - MAX_SEEN_PAGES + 1)) await repo.delete(p.id);
    }
    await repo.upsert(
      id,
      () => ({ campaignId, url: pageUrl, pageKey: pageKeyOf(pageUrl), found: "seen", connected: false, firstVisitAt: at, lastVisitAt: at, lastCheck: null, createdAt: at, updatedAt: at }),
      () => ({ lastVisitAt: at, updatedAt: at }),
    );
    listed.delete(`${ctx.tenantId}:${campaignId}`);
  } catch (err) {
    recent.delete(memo);
    console.warn(`[sites] page seen failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
  }
}

export type ConnectOutcome = { ok: true; page: LaunchPage } | { ok: false; error: "too_many_pages" };

/** Connect a page by its address, with its first check's result. Seen pages never count against it. */
export async function connectPage(ctx: Ctx, campaignId: string, pageUrl: string, result: PageCheckResult, deps: Deps = {}): Promise<ConnectOutcome> {
  const repo = repoOf(ctx, deps.db).launchPages;
  const id = launchPageId(campaignId, pageUrl);
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const lastCheck = { result, at };
  const existing = await repo.getById(id);
  if (!existing?.connected && (await repo.count([["campaignId", "==", campaignId], ["connected", "==", true]])) >= MAX_CONNECTED_PAGES) {
    return { ok: false, error: "too_many_pages" };
  }
  const { doc } = await repo.upsert(
    id,
    () => ({ campaignId, url: pageUrl, pageKey: pageKeyOf(pageUrl), found: "connected", connected: true, firstVisitAt: null, lastVisitAt: null, lastCheck, createdAt: at, updatedAt: at }),
    () => ({ connected: true, lastCheck, updatedAt: at }),
  );
  listed.delete(`${ctx.tenantId}:${campaignId}`);
  return { ok: true, page: doc };
}

/** Save a check's result on a page of this launch. */
export async function saveCheck(ctx: Ctx, page: LaunchPage, result: PageCheckResult, deps: Deps = {}): Promise<LaunchPage> {
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const lastCheck = { result, at };
  await repoOf(ctx, deps.db).launchPages.update(page.id, { lastCheck, updatedAt: at });
  return { ...page, lastCheck, updatedAt: at };
}

/** One page of this launch, or null (another launch's page is never found here). */
export async function getLaunchPage(ctx: Ctx, campaignId: string, pageId: string, deps: Deps = {}): Promise<LaunchPage | null> {
  const page = await repoOf(ctx, deps.db).launchPages.getById(pageId);
  return page && page.campaignId === campaignId ? page : null;
}

/** Take a page off the list. Its visits stay in the day counts, under other pages. */
export async function removePage(ctx: Ctx, page: LaunchPage, deps: Deps = {}): Promise<void> {
  await repoOf(ctx, deps.db).launchPages.delete(page.id);
  listed.delete(`${ctx.tenantId}:${page.campaignId}`);
}

/** The launch's pages, newest visit first, then connected pages by address. */
export async function listPages(ctx: Ctx, campaignId: string, deps: Deps = {}): Promise<LaunchPage[]> {
  // Read past the caps, so a page that slipped in past one is never hidden.
  const pages = await repoOf(ctx, deps.db).launchPages.find({ where: [["campaignId", "==", campaignId]], limit: MAX_CONNECTED_PAGES + MAX_SEEN_PAGES + 10 });
  return pages.sort((a, b) => (b.lastVisitAt ?? "").localeCompare(a.lastVisitAt ?? "") || a.url.localeCompare(b.url));
}

export type PageStatus = PageCheckResult;

/**
 * What Your pages shows for a page: a check newer than its last visit that couldn't reach it, or
 * found it off the verified domains, says so; else live when a visit came in the last 30 days (a
 * page that builds itself in the browser confirms this way); else its last check's result; else
 * not seen yet.
 */
export function pageStatus(page: Pick<LaunchPage, "lastVisitAt" | "lastCheck">, nowMs: number = Date.now()): PageStatus {
  const check = page.lastCheck;
  if (check && (check.result === "unreachable" || check.result === "not_verified") && (!page.lastVisitAt || check.at >= page.lastVisitAt)) return check.result;
  const visited = page.lastVisitAt ? Date.parse(page.lastVisitAt) : NaN;
  if (Number.isFinite(visited) && nowMs - visited <= LIVE_BY_VISIT_MS) return "live";
  return check?.result ?? "not_seen";
}
