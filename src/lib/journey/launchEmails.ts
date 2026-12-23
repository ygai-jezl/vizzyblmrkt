import type { Broadcast } from "@/lib/types/broadcast";
import type { WaitlistJourneyStatus } from "./waitlistJourneyRows";
import type { WelcomeJourney } from "./launchJourney";
import type { LaunchNewsletterView } from "@/lib/newsletter/launchEnd";

/**
 * Everything a launch sends, for its Emails tab (nav v2 phase 3): the welcome &
 * nurture journey, one-off broadcasts, and weekly newsletters sent from Content.
 * A window only — each is still edited in its own place. Pure.
 */

export interface SentSummary {
  sent: number;
  scheduled: number;
  drafts: number;
  latest: { name: string; sentAt: string; openRate: number | null } | null;
}

export interface LaunchEmails {
  journey: { status: WaitlistJourneyStatus; emails: number; updatedAt: string | null; href: string; engine: "legacy" | "lifecycle" };
  broadcasts: SentSummary;
  newsletters: SentSummary & { workspaceIds: string[] };
  /**
   * The brand's one newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57), only while its switch
   * is on: its issues that went to this launch's list are counted in `newsletters` too.
   */
  brandNewsletter?: LaunchNewsletterView;
}

type BroadcastLike = Pick<Broadcast, "name" | "status" | "sentAt" | "stats" | "audienceMode" | "sourceWorkspaceId">;

function summarise(list: BroadcastLike[]): SentSummary {
  const sent = list.filter((b) => b.status === "sent" && b.sentAt);
  const latest = [...sent].sort((a, b) => (b.sentAt ?? "").localeCompare(a.sentAt ?? ""))[0];
  return {
    sent: sent.length,
    scheduled: list.filter((b) => b.status === "scheduled" || b.status === "queued" || b.status === "sending").length,
    drafts: list.filter((b) => b.status === "draft").length,
    latest: latest ? { name: latest.name, sentAt: latest.sentAt!, openRate: latest.stats?.openRate ?? null } : null,
  };
}

/**
 * `journey`: the launch's welcome journey on whichever engine (see launchJourney.ts). `brand`: the
 * brand's one newsletter and its issues that went to this launch's list, only while its switch is on.
 */
export function launchEmails(journey: WelcomeJourney, broadcasts: BroadcastLike[], brand?: { view: LaunchNewsletterView; issues: BroadcastLike[] }): LaunchEmails {
  const weekly = broadcasts.filter((b) => b.audienceMode === "weekly");
  const issues = brand ? brand.issues.filter((b) => b.audienceMode === "newsletter") : [];
  return {
    journey: {
      status: journey.status,
      emails: journey.emails,
      updatedAt: journey.updatedAt,
      href: journey.href,
      engine: journey.engine,
    },
    broadcasts: summarise(broadcasts.filter((b) => b.audienceMode !== "weekly")),
    newsletters: {
      ...summarise([...weekly, ...issues]),
      workspaceIds: [...new Set(weekly.map((b) => b.sourceWorkspaceId).filter((id): id is string => !!id))],
    },
    ...(brand ? { brandNewsletter: brand.view } : {}),
  };
}

/** "61%" from a 0–1 rate. */
export function percent(rate: number | null): string | null {
  return rate == null ? null : `${Math.round(rate * 100)}%`;
}
