import { computeHybridEmailAnalytics, computeHybridSequenceBreakdown } from "@/lib/analytics/email";
import { journeyIdFor } from "@/lib/journey/service";
import { isWaitlistAbWinnerEnabled } from "@/lib/lifecycle/waitlist/flags";
import { summariseEmailSends, type SendTotals } from "@/lib/email/sends";
import { loadEmailInsights } from "@/lib/insights/email";
import { journeyAnalytics } from "@/lib/lifecycle/adminApi";
import { forTenant } from "@/lib/tenant";
import { listPostPerformance } from "@/lib/tenant/postPerformance";
import type { TenantContext } from "@/lib/tenant/types";
import type { PostPerformance } from "@/lib/types/postPerformance";
import { meaningsOf, numberKeys } from "./meanings";
import { pageResults, type PageDays } from "@/lib/sites/pageResults";

/**
 * The numbers Vizzy reads about a brand's emails and posts (RESULTS_CHAT_ENABLED), built from the
 * same analytics the screens use, each response carrying the meaning of every number in it.
 * Aggregates only: never a person, never an address. Read only.
 */

export type ApiResult = { status: number; body: unknown };
export type EmailScope = "overview" | "launch" | "journey";

/** The reply for a launch or journey id the brand has no such thing for, the same as journeyAnalytics gives. */
const NOT_FOUND: ApiResult = { status: 404, body: { error: "not_found" } };

/**
 * An id Firestore reserves ("." or "..", or one wrapped in double underscores) names no launch or
 * journey, and the server refuses to read it, so it is not found without a read (the same rule as
 * checkUid in src/lib/tenant/emailCodes.ts).
 */
const reservedId = (id: string) => id === "." || id === ".." || /^__.*__$/.test(id);

const withMeanings = (body: Record<string, unknown>): ApiResult => ({ status: 200, body: { ...body, meanings: meaningsOf(numberKeys(body)) } });

const detailOf = ({ totals, complete }: { totals: SendTotals; complete: boolean }) => ({
  note: "From each email's send record: only emails sent or answered after full email detail was turned on.",
  complete,
  ...totals,
});

/**
 * Each email of a launch's welcome sequence that runs an A/B test (WAITLIST_AB_WINNER_ENABLED):
 * its versions, the winner a person picked and when, and when earlier winners were picked for
 * tests run again since, read from the breakdown the Analytics tab shows, on whichever engine the
 * launch sends from. Never who picked: these are aggregates.
 */
async function emailTests(ctx: TenantContext, launchId: string) {
  const { nodes } = await computeHybridSequenceBreakdown(ctx, journeyIdFor(launchId));
  return nodes
    .filter((n) => n.abTest || (n.earlierPicksAt?.length ?? 0) > 0)
    .map((n) => {
      const winner = n.status === "promoted" ? n.arms.find((a) => a.variantId === n.winnerVariantId) : undefined;
      return {
        email: n.label,
        winnerPicked: n.status === "promoted",
        winner: winner?.label ?? null,
        winnerPickedAt: n.pickedAt ?? null,
        earlierPicksAt: n.earlierPicksAt ?? [],
        versions: n.arms.map((a) => ({
          version: a.label,
          sends: a.sent,
          delivered: a.delivered,
          uniqueOpens: a.opened,
          uniqueClicks: a.clicked,
          unsubscribes: a.unsubscribed,
          openRate: a.openRate,
          clickRate: a.clickRate,
        })),
      };
    });
}

export async function emailResults(ctx: TenantContext, args: { scope: EmailScope; id?: string }): Promise<ApiResult> {
  if (args.scope === "overview") {
    const [insights, detail] = await Promise.all([loadEmailInsights(ctx, { lifecycle: true, invites: true }), summariseEmailSends(ctx, {})]);
    return withMeanings({
      scope: "overview",
      period: insights.basis,
      programmes: insights.programmes.map((p) => ({ name: p.name, link: p.href, sends: p.sends, openRate: p.openRate, clickRate: p.clickRate })),
      broadcasts: insights.broadcasts.map((b) => ({ name: b.name, sentAt: b.sentAt, sends: b.sends, openRate: b.openRate, clickRate: b.clickRate })),
      detail: detailOf(detail),
    });
  }
  if (!args.id) return { status: 400, body: { error: "id_required" } };
  if (reservedId(args.id)) return NOT_FOUND;
  if (args.scope === "launch") {
    // A launch this brand doesn't have (a guessed id, or another brand's) is not found, as a
    // missing journey is: never zeros, which would read as a real launch that sent nothing yet.
    if (!(await forTenant(ctx).campaigns.getById(args.id))) return NOT_FOUND;
    const [a, detail, tests] = await Promise.all([
      computeHybridEmailAnalytics(ctx, args.id),
      summariseEmailSends(ctx, { campaignId: args.id }),
      isWaitlistAbWinnerEnabled() ? emailTests(ctx, args.id) : null,
    ]);
    return withMeanings({
      scope: "launch",
      launch: args.id,
      overall: { sends: a.cards.sends, deliveryRate: a.cards.deliveryRate, openRate: a.cards.openRate, clickRate: a.cards.clickRate },
      sequences: a.sequences.map((r) => ({
        name: r.name,
        people: r.enrolled,
        sends: r.sent,
        delivered: r.delivered,
        uniqueOpens: r.opened,
        uniqueClicks: r.clicked,
        unsubscribes: r.unsubscribed,
        openRate: r.openRate,
        clickRate: r.clickRate,
      })),
      broadcasts: a.broadcasts.map((b) => ({ name: b.name, people: b.enrolled, delivered: b.delivered, openRate: b.openRate, clickRate: b.clickRate, unsubscribes: b.unsubscribed, pending: b.pending })),
      ...(tests ? { emailTests: tests } : {}),
      partial: a.truncated,
      detail: detailOf(detail),
    });
  }
  const j = await journeyAnalytics(ctx, args.id);
  if (j.status !== 200) return j;
  const items = ((j.body as { items?: Array<Record<string, unknown>> }).items ?? []).map((i) => ({
    step: String(i.label ?? i.itemId ?? ""),
    sends: Number(i.sent ?? 0),
    uniqueOpens: Number(i.opens ?? 0),
    uniqueClicks: Number(i.clicks ?? 0),
    unsubscribes: Number(i.unsubscribes ?? 0),
    hardBounces: Number(i.bounces ?? 0),
    complaints: Number(i.complaints ?? 0),
  }));
  const detail = await summariseEmailSends(ctx, { journeyId: args.id });
  return withMeanings({ scope: "journey", journey: args.id, steps: items, detail: detailOf(detail) });
}

const POST_CHANNELS = ["linkedin", "x"] as const;

function postView(p: PostPerformance) {
  const raw = p.measurement?.metrics ?? p.snapshots[p.snapshots.length - 1]?.raw;
  return {
    channel: p.channel,
    post: p.sourcePostId,
    publishedAt: p.publishedAt ?? null,
    excerpt: (p.body ?? "").slice(0, 160),
    settled: p.rewardStatus !== "collecting",
    // Its numbers had longer than a week to grow, or were read out of step: not to be set beside the others'.
    ...(p.rewardStatus === "late" ? { readLate: true } : {}),
    ...(raw
      ? {
          impressions: raw.impressions,
          likes: raw.likes,
          comments: raw.comments,
          shares: raw.shares,
          ...(raw.clicks != null ? { clicks: raw.clicks } : {}),
          ...(raw.reposts != null ? { reposts: raw.reposts } : {}),
          ...(raw.quotes != null ? { quotes: raw.quotes } : {}),
          ...(raw.bookmarks != null ? { bookmarks: raw.bookmarks } : {}),
          ...(raw.engagement != null ? { linkedinEngagement: raw.engagement } : {}),
        }
      : {}),
    ...(p.measurement ? { engagementRate: p.measurement.ER } : {}),
  };
}

export async function postResults(ctx: TenantContext, args: { channel?: "linkedin" | "x"; days: number; post?: string }): Promise<ApiResult> {
  const days = Math.max(1, Math.min(Math.round(args.days), 365));
  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const channels = args.channel ? [args.channel] : [...POST_CHANNELS];
  const lists = await Promise.all(channels.map((channel) => listPostPerformance(ctx, { channel, sinceIso, limit: 100 })));
  let posts = lists.flat().map(postView);
  if (args.post) posts = posts.filter((p) => p.post === args.post);
  const totals = channels.map((channel) => {
    const mine = posts.filter((p) => p.channel === channel);
    // One read late had longer than the others to grow, so it stays out of their rate.
    const settled = mine.filter((p) => typeof p.engagementRate === "number" && !p.readLate);
    return {
      channel,
      posts: mine.length,
      impressions: mine.reduce((n, p) => n + (p.impressions ?? 0), 0),
      likes: mine.reduce((n, p) => n + (p.likes ?? 0), 0),
      comments: mine.reduce((n, p) => n + (p.comments ?? 0), 0),
      shares: mine.reduce((n, p) => n + (p.shares ?? 0), 0),
      ...(settled.length ? { engagementRate: settled.reduce((n, p) => n + (p.engagementRate ?? 0), 0) / settled.length } : {}),
    };
  });
  return withMeanings({ period: `last ${days} days`, totals, posts: posts.slice(0, 50) });
}

/**
 * An idea's page numbers (SITES_PAGES_ENABLED): visits, sign-ups and the sign-up rate over the
 * last 7 or 30 days, per page and per source, every number explained. Totals only.
 */
export async function pageResultsAnswer(ctx: TenantContext, args: { launch: string; days: PageDays }): Promise<ApiResult> {
  if (!args.launch || reservedId(args.launch)) return NOT_FOUND;
  const campaign = await forTenant(ctx).campaigns.getById(args.launch);
  if (!campaign || campaign.linkOnly) return NOT_FOUND;
  const r = await pageResults(ctx, args.launch, args.days);
  return withMeanings({ ...r, name: campaign.waitlistName });
}
