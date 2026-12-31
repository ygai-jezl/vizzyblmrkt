import { isIdeaOfferEnabled, isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isOnboardingEnabled } from "@/lib/onboarding/flags";
import type { ProfileAnswers } from "@/lib/types/businessProfile";
import type { GrowthOptions, GrowthSignals } from "./growth";

/**
 * What computeGrowth is told, worked out one way for Home, the sidebar's dots, Vizzy's setup status
 * and Your next action: the words the screens use, and what the brand runs. What it told Vizzy comes
 * first, then its ideas' own lines where they agree (IDEA_OFFER_ENABLED, Work task 87). Server only.
 */
export function growthOptions(signals: Pick<GrowthSignals, "ideasRun">, answers: ProfileAnswers | null | undefined): GrowthOptions {
  const run = isIdeaOfferEnabled() ? ((isOnboardingEnabled() ? answers?.run : undefined) ?? signals.ideasRun) : undefined;
  return { ideas: isIdeaWordsEnabled(), ...(run ? { run } : {}) };
}
