import { isBlogFreshnessEnabled } from "@/lib/brandMap/flags";
import { pageKey } from "@/lib/connectors/keys";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { listRecentContentPlans } from "@/lib/tenant/workspaceContent";
import type { ContentNode, ContentPlan, FreshnessReason, FreshnessReasonKind } from "@/lib/types/contentPlan";
import type { FreshnessDueItem, FreshnessWatchDoc } from "@/lib/types/freshness";

/**
 * Article freshness's link between Search Console's pages and the brand's live articles
 * (BLOG_FRESHNESS_ENABLED): both keyed as Search Console keys a page, host and path.
 */

export const freshnessWatchId = (tenantId: string) => `fw_${tenantId}`;

/** The freshness reasons whose words carry Search Console's numbers. */
export const SEARCH_CONSOLE_REASONS: ReadonlySet<FreshnessReasonKind> = new Set<FreshnessReasonKind>(["losing_clicks", "within_reach"]);

export const fromSearchConsole = (reasons: readonly FreshnessReason[] | undefined) => (reasons ?? []).some((r) => SEARCH_CONSOLE_REASONS.has(r.kind));
export const withoutSearchConsole = (reasons: readonly FreshnessReason[]) => reasons.filter((r) => !SEARCH_CONSOLE_REASONS.has(r.kind));

/** A reason kept as its words alone (a refresh review's, and its record's), told by how those two are said. */
const SEARCH_CONSOLE_WORDS = /^Search Console: |\bclicks in the \d+ days to .+, down from /;
export const saidFromSearchConsole = (reason: string) => SEARCH_CONSOLE_WORDS.test(reason);

/** A Search Console host or a site address as a bare host: no scheme, "sc-domain:", "www." or path. */
export function bareHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^sc-domain:/, "")
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./, "");
}

/** An article's live address as Search Console keys pages, or null when it isn't an address. */
export function articlePageKey(url: string): string | null {
  try {
    const u = new URL(url);
    return pageKey(bareHost(u.hostname), u.pathname);
  } catch {
    return null;
  }
}

/** A Search Console page row's key: its own host (else the property's), and its path. */
export function signalPageKey(host: string | undefined, account: string, path: string): string {
  return pageKey(bareHost(host ?? account), path);
}

/**
 * Whether a Search Console property reads this host: a URL-prefix property its own host, a domain
 * property ("sc-domain:") that domain and every subdomain of it.
 */
export function accountCovers(account: string, host: string): boolean {
  const a = bareHost(account);
  const h = bareHost(host);
  if (!a || !h) return false;
  return h === a || (account.trim().toLowerCase().startsWith("sc-domain:") && h.endsWith(`.${a}`));
}

/**
 * Whether a property reads this page, by its key: its host, and for a URL-prefix property with a
 * path ("https://example.com/shop/") only the pages under it.
 */
export function accountReads(account: string, key: string): boolean {
  const slash = key.indexOf("/");
  if (slash < 0 || !accountCovers(account, key.slice(0, slash))) return false;
  if (!/^https?:\/\//i.test(account.trim())) return true;
  try {
    return key.slice(slash).startsWith(new URL(account.trim()).pathname);
  } catch {
    return true;
  }
}

/** The connections whose property reads this page, a domain's first: it reads every address of the site, one address's may read none of the article's. */
export const readersOf = <T extends { account: string }>(conns: readonly T[], key: string): T[] => {
  const isDomain = (c: T) => Number(c.account.trim().toLowerCase().startsWith("sc-domain:"));
  return conns.filter((c) => c.account && accountReads(c.account, key)).sort((a, b) => isDomain(b) - isDomain(a));
};

/** A page's key with no slash at its end: a site may answer at either, and Search Console names the one it sends people to. */
export const samePage = (key: string): string => key.replace(/\/+$/, "");

/** The brand's freshness watch record, or null while freshness is off or the watch hasn't looked yet. */
export async function readFreshnessWatch(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<FreshnessWatchDoc | null> {
  if (!isBlogFreshnessEnabled()) return null;
  return forTenant(ctx, deps.db).freshnessWatch.getById(freshnessWatchId(ctx.tenantId)).catch(() => null);
}

/** The brand's live articles due, or soon due, a refresh (due first), from the freshness watch. */
export async function readDueArticles(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<FreshnessDueItem[]> {
  return (await readFreshnessWatch(ctx, deps))?.due ?? [];
}

/** The brand's live article at a Search Console page, from the freshness watch, or null. */
export async function liveArticleAt(ctx: TenantContext, key: string, deps: { db?: FirestoreLike } = {}): Promise<{ planId: string; workspaceId: string } | null> {
  const watch = await readFreshnessWatch(ctx, deps);
  const hit = watch?.pages.find((p) => p.key === key);
  return hit ? { planId: hit.planId, workspaceId: hit.workspaceId } : null;
}

/** How far the watch looks for a brand's live articles: its first programmes, and each one's newest plans. */
export const LIVE_ARTICLES = { MAX_PROGRAMMES: 20, PLANS_PER_PROGRAMME: 100 } as const;

export interface LiveArticle {
  plan: ContentPlan;
  hub: ContentNode;
  url: string;
  key: string | null;
}

/**
 * The brand's live blog articles, as the freshness watch looks at them: a blog hub with its live
 * mark and a published date, in a plan that isn't archived, within LIVE_ARTICLES. A programme whose
 * plans can't be read is passed over, unless `strict` (How it went's monthly look), when the read
 * throws: a month added up from some of the articles would read as fewer articles. `onMore` is told
 * when a limit of LIVE_ARTICLES was reached, so an article may be missing.
 */
export async function liveArticles(ctx: TenantContext, db?: FirestoreLike, opts: { strict?: boolean; onMore?: () => void } = {}): Promise<LiveArticle[]> {
  const out: LiveArticle[] = [];
  const running = (await forTenant(ctx, db).workspaces.find({ where: [], limit: 200 })).filter((w) => !w.archivedAt);
  const programmes = running.slice(0, LIVE_ARTICLES.MAX_PROGRAMMES);
  if (running.length > programmes.length) opts.onMore?.();
  for (const ws of programmes) {
    const read = listRecentContentPlans(ctx, ws.id, LIVE_ARTICLES.PLANS_PER_PROGRAMME, db);
    const plans = opts.strict ? await read : await read.catch(() => [] as ContentPlan[]);
    if (plans.length >= LIVE_ARTICLES.PLANS_PER_PROGRAMME) opts.onMore?.();
    for (const plan of plans) {
      if (plan.status === "archived" || plan.topology.hubChannel !== "blog") continue;
      const hub = plan.graph.nodes.find((n) => n.type === "hub" && n.channel === "blog");
      const live = hub?.blog?.live;
      if (!hub || !live || !hub.blog?.dates?.published) continue;
      out.push({ plan, hub, url: live.url, key: articlePageKey(live.url) });
    }
  }
  return out;
}

export { refreshHref } from "./freshnessHref";
