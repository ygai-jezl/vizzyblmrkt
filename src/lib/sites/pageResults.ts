import { normalizePageUrl, pageKeyOf, referrerHost } from "@/lib/analytics/viewIngest";
import { VIEW_SHARDS } from "@/lib/metrics/dailyCounts";
import { platformHost, platformOrigin } from "@/lib/platform/origin";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { LaunchPage } from "@/lib/types/launchPage";
import { brandPageOrigins } from "./cors";
import { isSitesPublishEnabled } from "./flags";
import { listPages } from "./launchPages";
import { getSitePage } from "./pages/service";
import { PAGE_CARD_WORDS } from "./words";
import { PAGE_SOURCES, pageSource, type PageSource } from "./sources";

/**
 * An idea's page numbers for the Page card and Vizzy (Work task 20, SITES_PAGES_ENABLED): visits,
 * sign-ups and the sign-up rate over the last 7 or 30 days, for each page that carries the idea's
 * waitlist and for each source. Totals only: never a visit or a person.
 *
 * - Visits come from the day counts (`widget_view_days`, one query for the idea's days, which needs
 *   the tenantId, campaignId, day index). Visits counted before pages and sources were kept, and
 *   pages not on the idea's list, add up under other.
 * - Sign-ups come from the sign-up records (the tenantId, campaignId, createdAt index), leaving out
 *   spam, removed sign-ups and sign-ups from the brand's own form through a site key, whose visits
 *   can't be counted. A sign-up's page is the page it came from (the parts keep it); one without a
 *   page came from the hosted page, unless its referrer is a page on the idea's list, which is how
 *   an embed's sign-up names its page, or any other page of the brand's own (one of its verified
 *   domains), which goes under other as its visits do. Its source comes from its utm tags and
 *   referrer, by the same rules as a visit's (src/lib/sites/sources.ts).
 */

export const PAGE_DAYS = [7, 30] as const;
export type PageDays = (typeof PAGE_DAYS)[number];

export function pageDaysOf(value: unknown): PageDays {
  return value === 30 || value === "30" ? 30 : 7;
}

export interface PageCounts {
  pageVisits: number;
  pageSignups: number;
  /** Sign-ups divided by visits, or null with no visits. */
  pageSignupRate: number | null;
}

export interface PageRow extends PageCounts {
  /** hosted: the idea's YouGrow page; page: a page of the brand's own; other: everything else. */
  kind: "hosted" | "page" | "other";
  url: string | null;
  /** The hosted row once the idea's page from blocks is live (SITES_PUBLISH_ENABLED): "Your page, version 3". */
  name?: string;
}

export interface SourceRow extends PageCounts {
  source: PageSource;
  /** This source's visits divided by all visits, or null with no visits. */
  pageSourceShare: number | null;
}

export interface PageResults {
  launch: string;
  period: string;
  from: string;
  to: string;
  totals: PageCounts;
  pages: PageRow[];
  sources: SourceRow[];
}

const DAY_MS = 86_400_000;
const MAX_SIGNUPS = 5_000;
const MAX_PAGE_ROWS = 20;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const rate = (part: number, whole: number) => (whole > 0 ? round4(part / whole) : null);
const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
const hostOf = (url: string | null) => (url ? new URL(url).hostname : null);

interface SignupFacts {
  pageUrl?: string | null;
  referrerUrl?: string | null;
  utm?: { source?: string | null; medium?: string | null } | null;
  joinedVia?: string | null;
  status?: string;
  isSpam?: boolean;
}

/** The page and source of one sign-up, or null when the card leaves it out. `origins`: the brand's verified domains. */
export function signupFacts(
  s: SignupFacts,
  listed: ReadonlyMap<string, string>,
  origins: readonly string[],
  appHost: string | null,
): { page: string; source: PageSource } | null {
  if (s.isSpam || s.joinedVia === "site" || (s.status !== "verified_active" && s.status !== "unverified")) return null;
  const utmSource = s.utm?.source ?? null;
  const utmMedium = s.utm?.medium ?? null;
  const own = normalizePageUrl(s.pageUrl);
  if (own) return { page: pageKeyOf(own), source: pageSource({ referrerHost: referrerHost(s.referrerUrl), utmSource, utmMedium, pageHost: hostOf(own) }) };
  const around = normalizePageUrl(s.referrerUrl);
  if (around && listed.has(pageKeyOf(around))) return { page: pageKeyOf(around), source: pageSource({ utmSource, utmMedium }) };
  // Any other page of the brand's own: the embed on it, whose visits count under other, so its sign-ups do too.
  // Someone who came from there to the hosted page has only its site here.
  if (around && new URL(around).pathname !== "/" && origins.includes(new URL(around).origin)) return { page: "other", source: pageSource({ utmSource, utmMedium }) };
  return { page: "hosted", source: pageSource({ referrerHost: referrerHost(s.referrerUrl), utmSource, utmMedium, pageHost: appHost }) };
}

export async function pageResults(
  ctx: TenantContext,
  campaignId: string,
  days: PageDays,
  deps: { db?: FirestoreLike; nowMs?: number; pages?: LaunchPage[]; origins?: readonly string[] } = {},
): Promise<PageResults> {
  const nowMs = deps.nowMs ?? Date.now();
  const from = dayOf(nowMs - (days - 1) * DAY_MS);
  const to = dayOf(nowMs);
  const repo = forTenant(ctx, deps.db);
  const [viewDays, signups, pages, sitePage, origins] = await Promise.all([
    repo.widgetViewDays.find({ where: [["campaignId", "==", campaignId], ["day", ">=", from], ["day", "<=", to]], limit: days * VIEW_SHARDS + VIEW_SHARDS }),
    repo.signups.find({
      where: [["campaignId", "==", campaignId], ["createdAt", ">=", `${from}T00:00:00.000Z`]],
      orderBy: [["createdAt", "desc"]],
      limit: MAX_SIGNUPS,
      select: ["pageUrl", "referrerUrl", "utm", "joinedVia", "status", "isSpam", "createdAt"],
    }),
    deps.pages ? Promise.resolve(deps.pages) : listPages(ctx, campaignId, deps),
    isSitesPublishEnabled() ? getSitePage(ctx, campaignId, deps).catch(() => null) : Promise.resolve(null),
    deps.origins ?? brandPageOrigins(ctx.tenantId, { exclude: [platformOrigin()], db: deps.db }).catch((): string[] => []),
  ]);
  const listed = new Map(pages.map((p) => [p.pageKey, p.url]));

  let totalVisits = 0;
  const visitsByPage = new Map<string, number>();
  const visitsBySource = new Map<string, number>();
  for (const d of viewDays) {
    totalVisits += d.views ?? 0;
    for (const [k, n] of Object.entries(d.pages ?? {})) add(visitsByPage, k, n);
    for (const [k, n] of Object.entries(d.sources ?? {})) add(visitsBySource, k, n);
  }

  const signupsByPage = new Map<string, number>();
  const signupsBySource = new Map<string, number>();
  let totalSignups = 0;
  const appHost = platformHost();
  for (const s of signups) {
    const facts = signupFacts(s, listed, origins, appHost);
    if (!facts) continue;
    totalSignups += 1;
    add(signupsByPage, facts.page, 1);
    add(signupsBySource, facts.source, 1);
  }

  // Pages: the hosted page, the brand's pages on the list, then everything else under other.
  const counted = (visits: number, signupsN: number): PageCounts => ({ pageVisits: visits, pageSignups: signupsN, pageSignupRate: rate(signupsN, visits) });
  const brandRows: PageRow[] = [];
  for (const p of pages) {
    const visits = visitsByPage.get(p.pageKey) ?? 0;
    const signupsN = signupsByPage.get(p.pageKey) ?? 0;
    if (visits || signupsN || p.connected) brandRows.push({ kind: "page", url: p.url, ...counted(visits, signupsN) });
  }
  brandRows.sort((a, b) => b.pageVisits - a.pageVisits || b.pageSignups - a.pageSignups || (a.url ?? "").localeCompare(b.url ?? ""));
  const shown = brandRows.slice(0, MAX_PAGE_ROWS);
  const hostedVisits = visitsByPage.get("hosted") ?? 0;
  const hostedSignups = signupsByPage.get("hosted") ?? 0;
  const shownVisits = hostedVisits + shown.reduce((n, r) => n + r.pageVisits, 0);
  const shownSignups = hostedSignups + shown.reduce((n, r) => n + r.pageSignups, 0);
  const hostedName = sitePage?.liveVersion ? { name: PAGE_CARD_WORDS.hostedVersion.replace("{n}", String(sitePage.liveVersion)) } : {};
  const rows: PageRow[] = [{ kind: "hosted", url: null, ...hostedName, ...counted(hostedVisits, hostedSignups) }, ...shown];
  const otherVisits = Math.max(0, totalVisits - shownVisits);
  const otherSignups = Math.max(0, totalSignups - shownSignups);
  if (otherVisits || otherSignups) rows.push({ kind: "other", url: null, ...counted(otherVisits, otherSignups) });

  // Sources: each of the six, with visits counted before sources were kept under other.
  const sourced = [...visitsBySource.values()].reduce((n, v) => n + v, 0);
  const sources: SourceRow[] = PAGE_SOURCES.map((source) => {
    const visits = (visitsBySource.get(source) ?? 0) + (source === "other" ? Math.max(0, totalVisits - sourced) : 0);
    const signupsN = signupsBySource.get(source) ?? 0;
    return { source, ...counted(visits, signupsN), pageSourceShare: rate(visits, totalVisits) };
  });

  return {
    launch: campaignId,
    period: `last ${days} days`,
    from,
    to,
    totals: counted(totalVisits, totalSignups),
    pages: rows,
    sources,
  };
}
