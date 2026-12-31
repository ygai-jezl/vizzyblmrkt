import { forTenant } from "@/lib/tenant";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { listReadyHubs, type ReadyHub } from "@/lib/distribute/weeklyHubs";
import { place } from "@/lib/nav/places";
import { metaSnippet } from "@/components/admin/workspace/create/preview/contentPreviewHelpers";
import type { Broadcast } from "@/lib/types/broadcast";
import type { ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { getNewsletter, type NewsletterApiDeps, type NewsletterView } from "./adminApi";
import { reachOf, sectionChips } from "./form";
import { issueClippings } from "./clippings";
import { openGaps, sectionsIn } from "./gaps";
import { issueHead } from "./head";
import { issueHref, issuePlanId, issueWeek, weekOf } from "./issue";
import { ISSUE_GAP_WORDS, SECTION_WORDS, THIS_WEEK_WORDS, issueSendError } from "./words";

/**
 * The newsletter's This week page (Work task 57): this week's issue and where it is, who gets it,
 * its sections, and the What's new cards for the products ticked in Settings. The helpers above the
 * loader are pure so the page's states can be tested without a screen.
 */

/** Where this week's issue is: not started, laid out but not written, or written and ready to send. */
export type IssueState = { kind: "none" } | { kind: "laid_out" } | { kind: "written"; subject: string; snippet: string };

export function issueStateOf(plan: Pick<ContentPlan, "graph"> | null, hub: Pick<ReadyHub, "subject" | "snippet"> | null): IssueState {
  if (hub) return { kind: "written", subject: hub.subject, snippet: hub.snippet };
  if (plan && plan.graph.nodes.length) return { kind: "laid_out" };
  return { kind: "none" };
}

export interface IssueBroadcastView {
  id: string;
  status: Broadcast["status"];
  subject: string;
  scheduledAt: string | null;
  sentAt: string | null;
  lastError: string | null;
}

type Sendable = Pick<Broadcast, "id" | "status" | "subject" | "audienceMode" | "newsletterId" | "sourcePlanId" | "createdAt"> &
  Partial<Pick<Broadcast, "scheduledAt" | "sentAt" | "lastError">>;

const mineOf = <T extends Sendable>(broadcasts: T[], newsletterId: string) =>
  broadcasts.filter((b) => b.audienceMode === "newsletter" && b.newsletterId === newsletterId);
const byNewest = (a: { createdAt?: string | null }, b: { createdAt?: string | null }) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "");

/** This issue's broadcast (there is one per issue), newest first should a second ever exist. */
export function issueBroadcastOf(broadcasts: Sendable[], newsletterId: string, planId: string): IssueBroadcastView | null {
  const b = mineOf(broadcasts, newsletterId).filter((x) => x.sourcePlanId === planId).sort(byNewest)[0];
  if (!b) return null;
  return { id: b.id, status: b.status, subject: b.subject, scheduledAt: b.scheduledAt ?? null, sentAt: b.sentAt ?? null, lastError: b.lastError ?? null };
}

/** The newest issue that went out, for the page's last line. */
export function lastSentOf(broadcasts: Sendable[], newsletterId: string): { subject: string; sentAt: string } | null {
  const sent = mineOf(broadcasts, newsletterId)
    .filter((b) => b.status === "sent" && b.sentAt)
    .sort((a, b) => (b.sentAt ?? "").localeCompare(a.sentAt ?? ""))[0];
  return sent ? { subject: sent.subject, sentAt: sent.sentAt! } : null;
}

/** The products whose What's new goes in each issue: ticked in Settings, still on, with the section on. */
export function whatsNewProductsOf(view: Pick<NewsletterView, "products"> & { newsletter: Pick<NonNullable<NewsletterView["newsletter"]>, "settings"> }) {
  const { settings } = view.newsletter;
  if (!settings.sections.some((s) => s.kind === "whats_new" && s.on)) return [];
  return settings.whatsNew.productIds
    .map((id) => view.products.find((p) => p.id === id && p.whatsNewOn))
    .filter((p): p is NonNullable<typeof p> => !!p)
    .map((p) => ({ id: p.id, name: p.name }));
}

/** Something to know before sending, and where to put it right. */
export interface SendWarning {
  text: string;
  link: { label: string; href: string } | null;
}

/**
 * What This week says beside Send now: no Mailchimp to send with, in the words a refused send uses,
 * and the ticked lists new people don't reach, whose reasons are in the newsletter's Settings. An
 * archived launch takes nobody new and Settings says so already, so it isn't named.
 */
export function sendWarningsOf(
  view: Pick<NewsletterView, "launches" | "mailchimpConnect" | "mailchimpProblem"> & { newsletter: Pick<NonNullable<NewsletterView["newsletter"]>, "id" | "settings"> },
): SendWarning[] {
  const { id, settings } = view.newsletter;
  const out: SendWarning[] = [];
  if (view.mailchimpProblem) out.push({ text: issueSendError(view.mailchimpProblem), link: view.mailchimpConnect ? { label: THIS_WEEK_WORDS.openConnections, href: place("integrations").href } : null });
  const ticked = view.launches.filter((l) => settings.lists.includes(l.id));
  const dry = ticked.filter((l) => l.feed && l.feed.state !== "ok" && l.feed.state !== "unreadable");
  const unread = ticked.filter((l) => l.feed?.state === "unreadable");
  if (dry.length) out.push({ text: THIS_WEEK_WORDS.notFilling(dry.map((l) => l.name)), link: { label: THIS_WEEK_WORDS.seeWhy, href: `/admin/workspace/${id}/settings` } });
  if (unread.length) out.push({ text: THIS_WEEK_WORDS.notChecked(unread.map((l) => l.name)), link: null });
  return out;
}

export interface ThisWeekView {
  newsletter: { id: string; name: string };
  /** "week of 21 Dec 2026". */
  weekLabel: string;
  planId: string;
  /** This week's issue on the canvas. */
  href: string;
  issue: IssueState;
  broadcast: IssueBroadcastView | null;
  lastSent: { subject: string; sentAt: string } | null;
  reach: { listCount: number; people: number | null };
  /** The sections switched on in Settings, or, once the issue is written, the ones it really holds. */
  chips: string[];
  /** What was left out of the written issue and why, in plain words. */
  leftOut: string[];
  /** What the opening will be written from, until the issue is written: null then, and `count` null when the clippings can't be read. */
  clippings: { count: number | null; wordless: number; firstIssue: boolean; hasBrief: boolean } | null;
  whatsNew: Array<{ id: string; name: string }>;
  /** Said beside Send now, so nobody takes the page for ready when it isn't. */
  warnings: SendWarning[];
  /** Only admins send or schedule; members can still write the issue. */
  canSend: boolean;
}

/** How many of the newsletter's broadcasts the last sent line looks through (one a week is years). */
const SENT_LOOKBACK = 200;

/**
 * Everything the This week page shows, or null when this programme isn't the brand's newsletter
 * (the page then shows the Weekly page as before).
 */
export async function loadThisWeek(
  ctx: TenantContext,
  ws: Pick<Workspace, "id">,
  deps: NewsletterApiDeps & { db?: FirestoreLike; clock?: () => Date; view?: NewsletterView } = {},
): Promise<ThisWeekView | null> {
  // A caller that has read the newsletter already passes it, so Mailchimp is asked once.
  const got = deps.view ? { status: 200, body: deps.view } : await getNewsletter(ctx, deps);
  if (got.status !== 200) return null;
  const view = got.body as NewsletterView;
  const nl = view.newsletter;
  if (!nl || nl.id !== ws.id) return null;

  const week = issueWeek((deps.clock ?? (() => new Date()))());
  const planId = issuePlanId(week);
  const broadcasts = forTenant(ctx, deps.db).broadcasts;
  const [plan, forIssue, recent] = await Promise.all([
    getContentPlan(ctx, nl.id, planId, deps.db).catch(() => null),
    broadcasts.find({ where: [["sourcePlanId", "==", planId]], limit: 20 }).catch(() => []),
    broadcasts.find({ where: [["newsletterId", "==", nl.id]], limit: SENT_LOOKBACK }).catch(() => null),
  ]);
  const hub = plan ? (listReadyHubs([plan])[0] ?? null) : null;
  // The piece itself, written or not: what was left out is kept on it.
  const piece = plan?.graph.nodes.find((n) => (hub ? n.id === hub.nodeId : n.type === "hub" && n.channel === "newsletter")) ?? null;
  // Broadcasts that couldn't be read are read again there, never taken for a first issue.
  const read = hub ? null : await issueClippings(ctx, { newsletterId: nl.id, planId, broadcasts: recent ?? undefined }, deps.db);

  return {
    newsletter: { id: nl.id, name: nl.name },
    weekLabel: weekOf(week),
    planId,
    href: issueHref(nl.id, planId),
    // The snippet is the opening's: the headline is already the line above it.
    issue: issueStateOf(plan, hub && piece ? { subject: hub.subject, snippet: metaSnippet(issueHead(piece.body).rest || piece.body) } : null),
    broadcast: issueBroadcastOf(forIssue, nl.id, planId),
    lastSent: lastSentOf(recent ?? [], nl.id),
    reach: (() => {
      const r = reachOf(nl.settings.lists, view.launches);
      return { listCount: r.listCount, people: view.counts.ok ? r.people : null };
    })(),
    // By the section alone: the products Settings name now may not be the ones that went in.
    chips: hub && piece ? sectionsIn(piece, nl.settings).map((k) => SECTION_WORDS[k].label) : sectionChips(nl.settings, view.products),
    // Until it is written, the line about the clippings says how things are now, not the last try.
    leftOut: hub && piece ? openGaps(piece, nl.settings.whatsNew.heading).filter((g) => g !== "not_rewritten").map((g) => ISSUE_GAP_WORDS[g]) : [],
    clippings: hub ? null : { count: read ? read.items.length : null, wordless: read?.wordless ?? 0, firstIssue: !read?.since, hasBrief: !!(piece?.brief?.trim() || plan?.scope.spark.trim()) },
    whatsNew: whatsNewProductsOf({ products: view.products, newsletter: nl }),
    warnings: sendWarningsOf({ ...view, newsletter: nl }),
    canSend: ctx.role === "admin",
  };
}
