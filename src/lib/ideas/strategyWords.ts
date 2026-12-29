import type { BrandToneType, CampaignGoalType, TargetAudienceType } from "@/lib/types/campaign";

/**
 * An idea's goal, audience and tone in plain words, for everything that reads them: our prompts and
 * coding agents. A model or an agent given `TECHNICAL_PEER` has to guess at it, so the codes never
 * leave the store. Pure and client safe.
 */

export const GOAL_WORDS: Record<CampaignGoalType, string> = {
  PRE_LAUNCH_WAITLIST: "build a waitlist before launch",
  ENTERPRISE_LEAD_GEN: "find leads at large companies",
  COHORT_WAVE_RELEASE: "let people in from the waitlist, a wave at a time",
  GENERAL_AVAILABILITY: "launch to everyone",
  EVENT_REGISTRATION: "get people to register for an event",
};

export const AUDIENCE_WORDS: Record<TargetAudienceType, string> = {
  DEVELOPERS_TECHNICAL_FOUNDERS: "developers and technical founders",
  ENTERPRISE_DECISION_MAKERS: "decision makers at large companies",
  STARTUPS_INDIE_HACKERS: "startups and indie hackers",
  PRODUCT_GROWTH_TEAMS: "product and growth teams",
  GENERAL_CONSUMERS: "the general public",
};

export const TONE_WORDS: Record<BrandToneType, string> = {
  TECHNICAL_PEER: "one developer to another, with no fluff and real technical depth",
  BOLD_CHALLENGER: "bold, confident and witty",
  ENTERPRISE_TRUST: "formal and polished, led by trust and security",
  PRODUCT_LED_CASUAL: "warm, casual and easy to follow",
  FOMO_EXCLUSIVE: "exclusive and urgent, about their place in the queue",
};
