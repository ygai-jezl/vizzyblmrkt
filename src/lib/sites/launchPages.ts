import { pageKeyOf } from "@/lib/analytics/viewIngest";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { LaunchPage, PageCheckResult } from "@/lib/types/launchPage";

/**
 * The pages of the brand's own that carry a launch's waitlist (Work task 20): Your pages on the
 * Page & widget tab. A page joins the list by its first counted visit (`recordSeen`, only for a
 * page on one of the brand's verified domains) or with Connect a page (`connectPage`). A launch
 * keeps at most 50; a page past that still counts its visits, filed under other pages.
 */

export const MAX_LAUNCH_PAGES = 50;
/** A seen page's visit is written at most once an hour per instance: a visit is only a count. */
const SEEN_EVERY_MS = 60 * 60_000;
const MAX_REMEMBERED = 5_000;
/** Visits this recent mean the waitlist is on the page, whatever the last check said. */
export const LIVE_BY_VISIT_MS = 30 * 24 * 60 * 60_000;

const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120);

/** A page's id: one per page per launch. */
export function launchPageId(campaignId: string, pageUrl: string): string {
  return `lp:${safe(campaignId)}:${pageKeyOf(pageUrl)}`;
}

type Deps = { db?: FirestoreLike; nowMs?: number };
const repoOf = (ctx: Pick<TenantContext, "tenantId" | "region">, db?: FirestoreLike) => forTenant({ ...ctx, source: "system" } as TenantContext, db).launchPages;

const recent = new Map<string, number>();

/** Test helper. */
export function __resetSeenPages(): void {
  recent.clear();
}

/**
 * A counted visit from a page on one of the brand's verified domains: add the page to the launch's
 * list, or note its latest visit. Best effort and throttled; never throws.
 */
export async function recordSeen(ctx: Pick<TenantContext, "tenantId" | "region">, campaignId: string, pageUrl: string, deps: Deps = {}): Promise<void> {
  const nowMs = deps.nowMs ?? Date.now();
  const id = launchPageId(campaignId, pageUrl);
  const memo = `${ctx.tenantId}:${id}`;
  const last = recent.get(memo);
  if (last !== undefined && nowMs - last < SEEN_EVERY_MS) return;
  if (recent.size >= MAX_REMEMBERED) recent.clear();
  recent.set(memo, nowMs);
  try {
    const repo = repoOf(ctx, deps.db);
    const at = new Date(nowMs).toISOString();
    const existing = await repo.getById(id);
    if (existing) {
      await repo.update(id, { lastVisitAt: at, ...(existing.firstVisitAt ? {} : { firstVisitAt: at }), updatedAt: at });
      return;
    }
    if ((await repo.count([["campaignId", "==", campaignId]])) >= MAX_LAUNCH_PAGES) return;
    await repo.upsert(
      id,
      () => ({ campaignId, url: pageUrl, pageKey: pageKeyOf(pageUrl), found: "seen", connected: false, firstVisitAt: at, lastVisitAt: at, lastCheck: null, createdAt: at, updatedAt: at }),
      () => ({ lastVisitAt: at, updatedAt: at }),
    );
  } catch (err) {
    recent.delete(memo);
    console.warn(`[sites] page seen failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
  }
}

export type ConnectOutcome = { ok: true; page: LaunchPage } | { ok: false; error: "too_many_pages" };

/** Connect a page by its address, with its first check's result. */
export async function connectPage(
  ctx: Pick<TenantContext, "tenantId" | "region">,
  campaignId: string,
  pageUrl: string,
  result: PageCheckResult,
  deps: Deps = {},
): Promise<ConnectOutcome> {
  const repo = repoOf(ctx, deps.db);
  const id = launchPageId(campaignId, pageUrl);
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const lastCheck = { result, at };
  if (!(await repo.getById(id)) && (await repo.count([["campaignId", "==", campaignId]])) >= MAX_LAUNCH_PAGES) {
    return { ok: false, error: "too_many_pages" };
  }
  const { doc } = await repo.upsert(
    id,
    () => ({ campaignId, url: pageUrl, pageKey: pageKeyOf(pageUrl), found: "connected", connected: true, firstVisitAt: null, lastVisitAt: null, lastCheck, createdAt: at, updatedAt: at }),
    () => ({ connected: true, lastCheck, updatedAt: at }),
  );
  return { ok: true, page: doc };
}

/** Save a check's result on a page of this launch. */
export async function saveCheck(ctx: Pick<TenantContext, "tenantId" | "region">, page: LaunchPage, result: PageCheckResult, deps: Deps = {}): Promise<LaunchPage> {
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const lastCheck = { result, at };
  await repoOf(ctx, deps.db).update(page.id, { lastCheck, updatedAt: at });
  return { ...page, lastCheck, updatedAt: at };
}

/** One page of this launch, or null (another launch's page is never found here). */
export async function getLaunchPage(ctx: Pick<TenantContext, "tenantId" | "region">, campaignId: string, pageId: string, deps: Deps = {}): Promise<LaunchPage | null> {
  const page = await repoOf(ctx, deps.db).getById(pageId);
  return page && page.campaignId === campaignId ? page : null;
}

/** Take a page off the list. Its visits stay in the day counts, under other pages. */
export async function removePage(ctx: Pick<TenantContext, "tenantId" | "region">, page: LaunchPage, deps: Deps = {}): Promise<void> {
  await repoOf(ctx, deps.db).delete(page.id);
}

/** The launch's pages, newest visit first, then connected pages by address. */
export async function listPages(ctx: Pick<TenantContext, "tenantId" | "region">, campaignId: string, deps: Deps = {}): Promise<LaunchPage[]> {
  const pages = await repoOf(ctx, deps.db).find({ where: [["campaignId", "==", campaignId]], limit: MAX_LAUNCH_PAGES });
  return pages.sort((a, b) => (b.lastVisitAt ?? "").localeCompare(a.lastVisitAt ?? "") || a.url.localeCompare(b.url));
}

export type PageStatus = PageCheckResult;

/**
 * What Your pages shows for a page: live when a visit came in the last 30 days (a page that builds
 * itself in the browser confirms this way), else its last check's result, else not seen yet.
 */
export function pageStatus(page: Pick<LaunchPage, "lastVisitAt" | "lastCheck">, nowMs: number = Date.now()): PageStatus {
  const visited = page.lastVisitAt ? Date.parse(page.lastVisitAt) : NaN;
  if (Number.isFinite(visited) && nowMs - visited <= LIVE_BY_VISIT_MS) return "live";
  return page.lastCheck?.result ?? "not_seen";
}
