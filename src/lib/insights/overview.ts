import { forTenant } from "@/lib/tenant";
import type { FindOptions, WhereClause } from "@/lib/tenant/repository";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { CountRow } from "@/lib/analytics/analytics";
import { computeBqEmailStats, computeBqSignupSources } from "@/lib/analytics/bigquery";
import { environmentOf, type EnvironmentAware } from "@/lib/connect/environments";
import type { ProductConnection } from "@/lib/types/productConnection";
import { loadWeekCounts } from "@/lib/nav/growthSignals";
import type { Tile } from "@/lib/nav/homeTiles";
import { loadFunnel, type Funnel } from "@/lib/invites/funnel";
import { isLinkCode } from "@/lib/linkTags/code";
import { isLinkTagsEnabled } from "@/lib/linkTags/flags";
import { memo } from "./cache";
import { bqSourceCaseSql, classifySignupSource, CONTENT_SOURCES, SOURCE_LABEL, sourceLabel, type SourceClass } from "./sources";
import { insightsTiles } from "./tiles";
import { emailNames } from "./names";

/**
 * Insights › Overview (nav v2 phase 4): four tiles, twelve weeks of signups, where
 * signups come from, the best email, and the funnel. Every read fails soft to "—".
 * No new indexes: ranges reuse signups(tenantId, createdAt), signups(tenantId, status,
 * createdAt newest first) for the removed ones, and email_events(tenantId, type, createdAt);
 * everything else is equality-only.
 */

const DAY = 86_400_000;

async function soft<T>(label: string, p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch (err) {
    console.warn(`[insights] ${label} unavailable:`, err instanceof Error ? err.message : err);
    return fallback;
  }
}

export interface WeekPoint {
  /** ISO date the 7-day window starts. */
  start: string;
  signups: number | null;
}

export interface SourceRow {
  key: SourceClass;
  label: string;
  count: number;
  content: boolean;
}

export interface SignupSources {
  rows: SourceRow[];
  total: number;
  contentCampaigns: CountRow[];
  /**
   * The same signups by the link they came by (LINK_TAGS_ENABLED; absent while it is off): the code
   * of the post or email when YouGrow tagged the link (nameLinkCodes names it), else utm_campaign.
   */
  links?: CountRow[];
  /** Where the numbers come from; "recent_signups" = the newest 5,000 in the window. */
  basis: "bigquery" | "recent_signups" | "none";
  sampled: boolean;
}

/** Where the source numbers come from, said plainly (the page and Vizzy use the same words). */
export function sourcesNote(s: SignupSources): string {
  if (s.basis === "none") return "not available right now";
  const base = "last 30 days · estimated from UTM tags and referring sites";
  return s.sampled ? `${base} · newest 5,000 signups` : base;
}

export interface InsightsOverview {
  tiles: Tile[];
  weeks: WeekPoint[];
  sources: SignupSources;
  bestEmail: { name: string; clickRate: number; sends: number } | null;
  funnel: Funnel | null;
}

/**
 * Sign-ups in each window, oldest first; with `withoutRemoved`, less the removed ones in it. A window
 * whose either count fails is null. The removed ones are counted newest first: sign-ups by status are
 * only indexed that way round, and a range with no order asks for the other.
 */
async function countSignupWindows(ctx: TenantContext, windows: ReadonlyArray<{ start: Date; end: Date }>, db: FirestoreLike | undefined, withoutRemoved: boolean): Promise<WeekPoint[]> {
  const repo = forTenant(ctx, db).signups;
  const count = (where: WhereClause[], orderBy?: FindOptions["orderBy"]) => soft("signups by window", repo.count(where, orderBy), null as number | null);
  return Promise.all(
    windows.map(async ({ start, end }) => {
      const range: WhereClause[] = [
        ["createdAt", ">=", start.toISOString()],
        ["createdAt", "<", end.toISOString()],
      ];
      if (!withoutRemoved) return { start: start.toISOString().slice(0, 10), signups: await count(range) };
      const [all, removed] = await Promise.all([count(range), count([["status", "==", "deleted"], ...range], [["createdAt", "desc"]])]);
      return { start: start.toISOString().slice(0, 10), signups: all === null || removed === null ? null : Math.max(0, all - removed) };
    }),
  );
}

/**
 * Twelve rolling 7-day windows of signups, oldest first (12 count() reads). With `withoutRemoved`
 * (the Raise kit's decks), each window also counts its removed signups (status "deleted") and takes
 * them off, as the invite funnel does: 24 reads on signups(tenantId, status, createdAt). A window
 * whose either count fails is null.
 */
export async function loadWeeklySignups(ctx: TenantContext, now: Date, db?: FirestoreLike, opts: { withoutRemoved?: boolean } = {}): Promise<WeekPoint[]> {
  const windows = Array.from({ length: 12 }, (_, i) => {
    const end = new Date(now.getTime() - i * 7 * DAY);
    const start = new Date(end.getTime() - 7 * DAY);
    return { start, end };
  }).reverse();
  return countSignupWindows(ctx, windows, db, opts.withoutRemoved === true);
}

/**
 * Sign-ups in each of the 12 whole calendar months before this one, in UTC, oldest first, each less
 * its removed sign-ups (the Raise kit's decks): `start` is the month's first day. 24 reads on
 * signups(tenantId, status, createdAt). The month under way is never counted, so a chart never ends
 * on a part month.
 */
export async function loadMonthlySignups(ctx: TenantContext, now: Date, db?: FirestoreLike): Promise<WeekPoint[]> {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const windows = Array.from({ length: 12 }, (_, i) => ({ start: new Date(Date.UTC(y, m - 12 + i, 1)), end: new Date(Date.UTC(y, m - 11 + i, 1)) }));
  return countSignupWindows(ctx, windows, db, true);
}

const ORDER = Object.keys(SOURCE_LABEL) as SourceClass[];

function sourceRows(counts: Map<string, number>): SourceRow[] {
  return [...counts.entries()]
    .filter(([key]) => key in SOURCE_LABEL)
    .map(([key, count]) => ({
      key: key as SourceClass,
      label: sourceLabel(key as SourceClass, isLinkTagsEnabled()),
      count,
      content: CONTENT_SOURCES.has(key as SourceClass),
    }))
    // Ties keep the rule table's order, so the list reads the same every time.
    .sort((a, b) => b.count - a.count || ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
}

/** Signups in the last 30 days by estimated source: BigQuery when on, else the newest 5,000 signups. */
export async function loadSignupSources(ctx: TenantContext, now: Date, db?: FirestoreLike): Promise<SignupSources> {
  const linkCodes = isLinkTagsEnabled();
  const bq = db
    ? null
    : await memo(`sources:${ctx.tenantId}`, () =>
        computeBqSignupSources(ctx, { days: 30, caseSql: bqSourceCaseSql(), contentKeys: [...CONTENT_SOURCES], linkCodes }),
      );
  if (bq) {
    const counts = new Map(bq.classes.map((c) => [c.value, c.count]));
    const rows = sourceRows(counts);
    return { rows, total: rows.reduce((n, r) => n + r.count, 0), contentCampaigns: bq.contentCampaigns, ...(bq.links ? { links: bq.links } : {}), basis: "bigquery", sampled: false };
  }
  const since = new Date(now.getTime() - 30 * DAY).toISOString();
  // Newest first, so a busy month is sampled from its latest signups (index:
  // signups tenantId ASC, createdAt DESC).
  const recent = await soft(
    "recent signups",
    forTenant(ctx, db).signups.find({ where: [["createdAt", ">=", since]], orderBy: [["createdAt", "desc"]], limit: 5000 }),
    null,
  );
  if (!recent) return { rows: [], total: 0, contentCampaigns: [], basis: "none", sampled: false };
  const counts = new Map<string, number>();
  const campaigns = new Map<string, number>();
  const links = new Map<string, number>();
  for (const s of recent) {
    if (s.status === "deleted") continue;
    const key = classifySignupSource(s);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    const utmCampaign = s.utm?.campaign?.trim();
    if (CONTENT_SOURCES.has(key) && utmCampaign) campaigns.set(utmCampaign, (campaigns.get(utmCampaign) ?? 0) + 1);
    const utmContent = s.utm?.content?.trim();
    const link = utmContent && isLinkCode(utmContent) ? utmContent : utmCampaign;
    if (CONTENT_SOURCES.has(key) && link) links.set(link, (links.get(link) ?? 0) + 1);
  }
  const rows = sourceRows(counts);
  const top = (m: Map<string, number>) => [...m.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count).slice(0, 10);
  return {
    rows,
    total: rows.reduce((n, r) => n + r.count, 0),
    contentCampaigns: top(campaigns),
    ...(linkCodes ? { links: top(links) } : {}),
    basis: "recent_signups",
    sampled: recent.length >= 5000,
  };
}

/** Email opens over the last 7 days: journey + lifecycle events, plus broadcasts sent in the window. */
async function loadEmailWeek(ctx: TenantContext, now: Date, lifecycle: boolean, db?: FirestoreLike) {
  const [week, broadcasts] = await Promise.all([
    loadWeekCounts(ctx, { lifecycle, now }, db),
    soft("broadcasts", forTenant(ctx, db).broadcasts.find({ where: [["status", "==", "sent"]], limit: 200 }), []),
  ]);
  const since = new Date(now.getTime() - 7 * DAY).toISOString();
  let bSends = 0;
  let bOpens = 0;
  for (const b of broadcasts) {
    if (!b.sentAt || b.sentAt < since) continue;
    const sent = b.stats?.emailsSent ?? 0;
    bSends += sent;
    bOpens += Math.round((b.stats?.openRate ?? 0) * sent);
  }
  return {
    sends: week.emailsSent == null ? null : week.emailsSent + bSends,
    opens: week.emailsOpened == null ? null : week.emailsOpened + bOpens,
    signupsThisWeek: week.signups,
  };
}

/**
 * The brand's live production products: connected through the product API, not revoked and not
 * staging. Insights' activation tile and the Raise kit's product numbers both count these only.
 */
export function liveProductConnections<C extends Pick<ProductConnection, "kind" | "status"> & EnvironmentAware>(connections: readonly C[]): C[] {
  return connections.filter((c) => c.kind === "custom" && c.status !== "revoked" && environmentOf(c) !== "staging");
}

/** Activated share of users on live production products, or null when there's no product yet. */
async function loadActivation(ctx: TenantContext, db?: FirestoreLike) {
  const repos = forTenant(ctx, db);
  const connections = await soft("connections", repos.productConnections.find({ limit: 100 }), []);
  const live = liveProductConnections(connections);
  if (live.length === 0) return null;
  const counts = await Promise.all(
    live.map(async (c) => ({
      users: await soft("product users", repos.productUsers.count([["connectionId", "==", c.id], ["status", "==", "active"]]), 0),
      activated: await soft(
        "activated users",
        repos.productUsers.count([["connectionId", "==", c.id], ["status", "==", "active"], ["activated", "==", true]]),
        0,
      ),
    })),
  );
  return counts.reduce((a, b) => ({ users: a.users + b.users, activated: a.activated + b.activated }), { users: 0, activated: 0 });
}

export async function loadInsightsOverview(
  ctx: TenantContext,
  opts: { lifecycle: boolean; invites: boolean; now?: Date },
  db?: FirestoreLike,
): Promise<InsightsOverview> {
  const now = opts.now ?? new Date();
  const repos = forTenant(ctx, db);
  const [weeks, sources, email, activation, verified, total, funnel, stats] = await Promise.all([
    loadWeeklySignups(ctx, now, db),
    loadSignupSources(ctx, now, db),
    loadEmailWeek(ctx, now, opts.lifecycle, db),
    opts.lifecycle ? loadActivation(ctx, db) : Promise.resolve(null),
    soft("verified", repos.signups.count([["status", "==", "verified_active"]]), null as number | null),
    soft("unverified", repos.signups.count([["status", "==", "unverified"]]), null as number | null),
    opts.invites ? soft("funnel", loadFunnel(ctx, {}, db), null) : Promise.resolve(null),
    db ? Promise.resolve(null) : memo(`emails:${ctx.tenantId}`, () => computeBqEmailStats(ctx, { days: 30 })),
  ]);

  const lastWeek = weeks.at(-2)?.signups ?? null;
  const count = (key: SourceClass) => sources.rows.find((r) => r.key === key)?.count ?? 0;
  const content = sources.rows.filter((r) => r.content).reduce((n, r) => n + r.count, 0);
  const tiles = insightsTiles({
    signupsThisWeek: email.signupsThisWeek,
    signupsLastWeek: lastWeek,
    emails: { sends: email.sends, opens: email.opens },
    sources: { content, referral: count("referral"), total: sources.total, basis: sources.basis },
    activation,
    verified: verified != null && total != null ? { verified, total: verified + total } : null,
  });

  // The best email by click rate (at least 50 sends), named for a person.
  let bestEmail: InsightsOverview["bestEmail"] = null;
  if (stats?.length) {
    const best = stats
      .filter((s) => s.sends >= 50)
      .sort((a, b) => b.clicks / b.sends - a.clicks / a.sends)[0];
    if (best) {
      const names = await soft("email names", emailNames(ctx, [best.journeyId], db), new Map<string, string>());
      bestEmail = { name: names.get(best.journeyId) ?? "An email", clickRate: best.clicks / best.sends, sends: best.sends };
    }
  }
  return { tiles, weeks, sources, bestEmail, funnel };
}
