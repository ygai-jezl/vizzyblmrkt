import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { meaningsOf } from "@/lib/metrics/meanings";
import { isRateLimited, type TenantContext } from "@/lib/tenant";
import { isOneNewsletterEnabled } from "./flags";
import { getNewsletter, type ApiResult, type NewsletterApiDeps, type NewsletterView } from "./adminApi";
import { reachOf } from "./form";
import { loadThisWeek } from "./thisWeek";
import { GENERATE_AGAIN_NOTE, SECTION_WORDS, SETTINGS_WORDS, THIS_WEEK_WORDS, issueSendError } from "./words";

/**
 * Vizzy's get_newsletter (Work task 57), behind /api/agent/newsletter: the brand's one newsletter,
 * read only. Its Settings (who gets it, the sections, What's new's products and heading), this
 * week's issue and its send, and the last issue sent. Counts are Mailchimp's list sizes, never who
 * is on them, and each comes with its meaning. Writing, sending and Settings stay with people.
 */

const LIMIT = { prefix: "newsletter_agent", burstLimit: 10, hourlyLimit: 120 };

export const AGENT_WORDS = {
  none: "This brand has no newsletter yet. A person makes it once on Content, then ticks who gets it in its Settings.",
  copies: "Someone on two lists gets one copy. People who asked to stop never get it.",
  /** Why the counts are missing when there is no Mailchimp, and who can fix it. */
  connectMailchimp: "Mailchimp isn't connected, so there are no counts and newsletters can't send. An admin connects it in Settings › Connections, never in the chat.",
  noMailchimp: "Mailchimp isn't set up on this YouGrow, so there are no counts and newsletters can't send. Whoever runs it needs to add it.",
  readOnly: "Read only. People write, send and schedule issues on This week; the newsletter's Settings change who gets it and what goes in.",
  sections: "These are the sections switched on in Settings. One with nothing new to show is left out when an issue is written: what this week's issue holds is in thisWeek.issue.",
} as const;

/** The switch, the chat's signed token, then the brand's rate limit. The brand comes from the token only. */
export async function newsletterAgentGate(req: Request): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isOneNewsletterEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (await isRateLimited(`tenant:${ctx.tenantId}`, LIMIT)) return { ok: false, result: { status: 429, body: { error: "rate_limited" } } };
  return { ok: true, ctx };
}

const settingsUrl = (id: string) => `/admin/workspace/${id}/settings`;
const thisWeekUrl = (id: string) => `/admin/workspace/${id}/weekly`;

export async function agentNewsletter(ctx: TenantContext, deps: NewsletterApiDeps & { clock?: () => Date } = {}): Promise<ApiResult> {
  const got = await getNewsletter(ctx, deps);
  if (got.status !== 200) return got;
  const view = got.body as NewsletterView;
  const nl = view.newsletter;
  if (!nl) return { status: 200, body: { newsletter: null, note: AGENT_WORDS.none } };

  const week = await loadThisWeek(ctx, { id: nl.id }, { ...deps, view });
  const lists = nl.settings.lists;
  const counted = view.counts.ok;
  const reach = reachOf(lists, view.launches);
  const body = {
    newsletter: { id: nl.id, name: nl.name, settingsUrl: settingsUrl(nl.id), thisWeekUrl: thisWeekUrl(nl.id) },
    whoGetsIt: {
      // In the order Settings keep them; a list whose launch is gone is left out.
      lists: lists
        .flatMap((id) => view.launches.filter((l) => l.id === id))
        .map((l) => ({ launchId: l.id, name: l.name, archived: l.archived, siteSignups: l.siteSignups, listPeople: counted ? l.count : null, ...(l.feed && l.feed.state !== "ok" ? { problem: SETTINGS_WORDS.notFilling[l.feed.state], journeyUrl: l.feed.href } : {}) })),
      notTicked: view.launches.filter((l) => !lists.includes(l.id) && !l.archived).map((l) => ({ launchId: l.id, name: l.name })),
      newsletterReach: counted ? reach.people : null,
      /** yes, or why the counts are missing: no_mailchimp or unreadable. */
      counted: view.counts.ok ? "yes" : view.counts.why,
      ...(!view.counts.ok && view.counts.why === "no_mailchimp" ? { countsNote: view.mailchimpConnect ? AGENT_WORDS.connectMailchimp : AGENT_WORDS.noMailchimp } : {}),
      note: AGENT_WORDS.copies,
    },
    sections: nl.settings.sections.map((s) => ({ kind: s.kind, label: SECTION_WORDS[s.kind].label, on: s.on })),
    sectionsNote: AGENT_WORDS.sections,
    whatsNew: {
      heading: nl.settings.whatsNew.heading,
      products: view.products.map((p) => ({ id: p.id, name: p.name, ticked: nl.settings.whatsNew.productIds.includes(p.id), whatsNewOn: p.whatsNewOn })),
    },
    thisWeek: week
      ? {
          week: week.weekLabel,
          planId: week.planId,
          url: week.href,
          issue: {
            state: week.issue.kind,
            ...(week.issue.kind === "written" ? { subject: week.issue.subject, snippet: week.issue.snippet, holds: week.chips } : {}),
            leftOut: week.leftOut,
            ...(week.leftOut.length ? { leftOutNote: GENERATE_AGAIN_NOTE } : {}),
            ...(week.clippings ? { openingFrom: THIS_WEEK_WORDS.clippings(week.clippings.count, week.clippings.firstIssue, week.clippings.hasBrief) } : {}),
          },
          send: week.broadcast
            ? {
                status: week.broadcast.status,
                subject: week.broadcast.subject,
                scheduledAt: week.broadcast.scheduledAt,
                sentAt: week.broadcast.sentAt,
                problem: week.broadcast.lastError ? issueSendError(week.broadcast.lastError) : null,
              }
            : null,
        }
      : null,
    lastSent: week?.lastSent ?? null,
    note: AGENT_WORDS.readOnly,
  };
  // Both counts are explained even when Mailchimp couldn't say (null), so the meaning is always there.
  return { status: 200, body: { ...body, meanings: meaningsOf(["listPeople", "newsletterReach"]) } };
}
