import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import { waitlistJourneyId } from "@/lib/lifecycle/waitlist/ids";
import { versionDocId } from "@/lib/lifecycle/enrol";
import { launchEngine, welcomeJourney } from "./launchJourney";
import { journeyIdFor } from "./service";

export interface WeeklyStep {
  /** The launch's welcome journey is live: published and not paused. */
  running: boolean;
  /** It ends by putting people on the launch's weekly list. */
  step: boolean;
  /** Where the journey is edited. */
  href: string;
}

/**
 * Whether a launch's welcome journey fills its weekly list, on whichever engine it runs. The two
 * halves come apart, so a screen can say which one is missing: a paused journey, or one that ends
 * without the weekly step. A journey nobody has published yet is read from its draft.
 */
export async function weeklyStepOf(ctx: TenantContext, campaign: Pick<Campaign, "id" | "waitlistEngine">, db?: FirestoreLike): Promise<WeeklyStep> {
  const repo = forTenant(ctx, db);
  if (launchEngine(campaign) === "lifecycle") {
    const journey = await repo.lifecycleJourneys.getById(waitlistJourneyId(campaign.id));
    const live = journey?.publishedVersion ? await repo.lifecycleVersions.getById(versionDocId(journey.id, journey.publishedVersion)) : null;
    const graph = journey?.publishedVersion ? live?.graph : journey?.draft.graph;
    return {
      running: Boolean(live) && journey?.status === "active",
      step: Boolean(graph?.nodes.some((n) => n.type === "exit" && n.data.exitTarget === "weekly")),
      href: welcomeJourney(campaign, null, journey).href,
    };
  }
  const journey = await repo.journeys.getById(journeyIdFor(campaign.id));
  return {
    running: journey?.status === "active",
    step: Boolean(journey?.graph.nodes.some((n) => n.type === "exit" && n.data.exitTargetKind === "weekly")),
    href: welcomeJourney(campaign, journey, null).href,
  };
}
