import type { MeteredFeature } from "./brandAccess";
import type { CapKey } from "./limits";
import { ENTERPRISE_FEATURES, ENTERPRISE_FEATURE_IDS, type EnterpriseFeature } from "@/lib/enterprise/features";
import { PLAN_IDS, type Organisation, type PlanId } from "@/lib/types/organisation";
import type { Tenant } from "@/lib/types/tenant";
import { isPlansEnabled } from "./flags";

/**
 * The five plans an organisation can be on, kept in code (PLANS_ENABLED). An organisation record
 * names one (organisations/{id}.plan) and each of its brands keeps a copy (tenants.orgPlan).
 *
 * A plan decides four things:
 * - features: which metered features (src/lib/plans/brandAccess.ts) and Enterprise features
 *   (src/lib/enterprise/features.ts) its brands may use. A brand's own grant still adds one, and
 *   GRANTED_ONLY_FEATURES still holds one back (decision 18).
 * - allowances: what the organisation shares across its brands (live launches are per brand).
 *   null means no limit.
 * - monthlyCaps: a per brand cap for a LIMITED_FEATURE or a paid resource, between the brand's
 *   own cap and this copy's FEATURE_MONTHLY_LIMITS (src/lib/plans/limits.ts). Unset: the copy's
 *   cap applies. Free and Pro cap web searches for research (the owner, 2026-11-23); no plan caps
 *   a feature.
 * - watch: per brand, how many competitors and publishers it watches and how many of their
 *   articles are read a month. Read only while WATCH_LIMITS_ENABLED is on, through planWatch and
 *   planIncludes: it then also opens Competitors and Publishers to Free and Pro.
 *
 * The numbers follow the signed off tiers table (decision 17), with the article autopilot on
 * Ultra only (the owner, 2026-11-20). Ultra sets no caps, so moving a brand to Ultra changes
 * neither its access nor its spend (decision 20): its web searches follow this copy's cap. The
 * watch limits are the one exception, and only while their switch is on: they are sized from what
 * watching costs, so it takes at most a tenth of one user's price (the owner, 2026-12-02).
 * Enterprise limits, caps and price are set by agreement: the catalog leaves them open, and a
 * brand's own cap (scripts/grant-feature.ts --limit) carries the agreed number.
 *
 * Pure and client safe (type only imports of the feature unions and the brand), so pages can
 * read it.
 */

/** The Enterprise features, in the order of src/lib/enterprise/features.ts. */
export const EE_FEATURES: readonly EnterpriseFeature[] = ENTERPRISE_FEATURE_IDS;

/** Anything a plan can include. */
export type PlanFeature = MeteredFeature | EnterpriseFeature;

/** What an organisation shares across its brands. */
export const ALLOWANCES = ["brands", "users", "liveIdeas", "people", "emailsPerMonth", "aiCreditsPerMonth", "lists"] as const;
export type Allowance = (typeof ALLOWANCES)[number];

/** The allowances counted today. Emails and AI credits wait for their meters ("Not counted yet"). */
export const COUNTED_ALLOWANCES: readonly Allowance[] = ["brands", "users", "liveIdeas", "people", "lists"];

/** The allowances counted, with AI credits counted while AI_CREDITS_ENABLED is on (`creditsOn`). */
export function countedAllowances(creditsOn: boolean): readonly Allowance[] {
  return creditsOn ? [...COUNTED_ALLOWANCES, "aiCreditsPerMonth"] : COUNTED_ALLOWANCES;
}

/** Allowances counted over a calendar month (UTC), shown under This month; the rest are what you have now. */
export const MONTHLY_ALLOWANCES: readonly Allowance[] = ["emailsPerMonth", "aiCreditsPerMonth"];

/**
 * Allowances that apply to each brand on its own ("Live ideas per brand", and lists in use, piece E);
 * the rest are shared.
 */
export const PER_BRAND_ALLOWANCES: readonly Allowance[] = ["liveIdeas", "lists"];

/** The lists a brand watches, each with limits per plan (WATCH_LIMITS_ENABLED). */
export const WATCH_LISTS = ["competitors", "publishers"] as const;
export type WatchList = (typeof WATCH_LISTS)[number];

/** The lists the app enforces: competitors, and publishers (PUBLISHERS_ENABLED) once their own switch is on. */
export const WATCH_LISTS_IN_FORCE: readonly WatchList[] = ["competitors", "publishers"];

/** One list's limits on a plan, per brand. null: no plan limit. */
export interface WatchLimits {
  /** How many it watches at once. */
  watched: number | null;
  /** How many of their articles are read in a calendar month. */
  reads: number | null;
}

export type PlanWatch = Record<WatchList, WatchLimits>;

/** The features a list's watch limits open on a plan that leaves them out, while WATCH_LIMITS_ENABLED is on. */
export const WATCH_FEATURES: Record<WatchList, readonly MeteredFeature[]> = {
  competitors: ["competitors", "competitor_articles"],
  publishers: ["publishers", "publisher_articles"],
};

/** What people read for each list's watched count, on Plan and usage. */
export const WATCH_LABELS: Record<WatchList, string> = {
  competitors: "Competitors watched",
  publishers: "Publishers watched",
};

export interface Plan {
  id: PlanId;
  /** What people read. The screens say "Plan and usage", never a bare "Plan". */
  name: string;
  summary: string;
  /** The summary while launches are called ideas, for a plan whose summary names one. Written out, so help can quote it. */
  summaryAsIdeas?: string;
  /** US dollars per user a month. null: set by agreement. */
  pricePerUserMonthUsd: number | null;
  /** Run by the hosted service, rather than on your own Google Cloud. */
  hosted: boolean;
  features: readonly PlanFeature[];
  /** Shared by the organisation's brands, except PER_BRAND_ALLOWANCES. null means no limit. */
  allowances: Record<Allowance, number | null>;
  /** Allowances given per user: the organisation's limit is the number times its users. */
  perUser: readonly Allowance[];
  /** Per brand, each month. Unset: the copy's cap (FEATURE_MONTHLY_LIMITS), else the default. */
  monthlyCaps: Partial<Record<CapKey, number>>;
  /**
   * Watch limits per brand (WATCH_LIMITS_ENABLED; read through planWatch). null: no plan limit,
   * so a brand watches as many as it could before (Self-hosted, and Enterprise by agreement).
   */
  watch: PlanWatch | null;
  /** Limits and price are agreed per organisation ("Custom" on the tiers table). */
  byAgreement: boolean;
  /** What a plan says in place of a number, for an allowance it leaves to something else. */
  allowanceNotes: Partial<Record<Allowance, string>>;
}

const ALL_METERED: readonly MeteredFeature[] = [
  "edit_vizzy",
  "edit_vizzy_learning",
  "competitors",
  "competitor_articles",
  "competitor_finder",
  "brand_search",
  "next_up",
  "article_autopilot",
  "article_refresh",
  "article_outline",
  "onboarding_voice",
  "raise_kit",
  "translations",
  "company_lookup",
  "lifecycle_ai_lines",
  "repo_rerun",
  "waitlist_voice",
  "voice_insights",
  "work_keys_write",
  "publishers",
  "publisher_articles",
  "room_chat",
  "site_build",
  "site_hosting",
  "whats_new",
  "brand_skills",
  "carousels",
  "press_releases",
];

const NO_LIMITS: Record<Allowance, null> = {
  brands: null,
  users: null,
  liveIdeas: null,
  people: null,
  emailsPerMonth: null,
  aiCreditsPerMonth: null,
  lists: null,
};

/** The plans in ladder order: Self-hosted, then Free, Pro, Ultra and Enterprise. */
export const PLANS: readonly Plan[] = [
  {
    id: "self_hosted",
    name: "Self-hosted",
    summary: "Your own copy on your Google Cloud. Every open feature, with no limits.",
    pricePerUserMonthUsd: 0,
    hosted: false,
    features: ALL_METERED,
    allowances: NO_LIMITS,
    perUser: [],
    monthlyCaps: {},
    watch: null,
    byAgreement: false,
    allowanceNotes: { emailsPerMonth: "Your email provider", aiCreditsPerMonth: "Your own Gemini, no meter" },
  },
  {
    id: "free",
    name: "Free",
    summary: "One brand and one live launch, to try YouGrow with a small team.",
    summaryAsIdeas: "One brand and one live idea, to try YouGrow with a small team.",
    pricePerUserMonthUsd: 0,
    hosted: true,
    // Talk with Vizzy is in every plan (src/lib/plans/brandAccess.ts). With AI credits on, Free keeps
    // the sign-up voice chat and AI lines, and leaves out company lookups and learning an app again
    // from its repo, each more than Free's month of credits (decision 34, a provisional pick).
    features: ["onboarding_voice", "waitlist_voice", "lifecycle_ai_lines", "brand_skills", "carousels", "press_releases"],
    // Lists: 3 in use per brand (piece E, decision 8): archived lists don't count, and a brand over it keeps every list working.
    allowances: { brands: 1, users: 2, liveIdeas: 1, people: 1_000, emailsPerMonth: 1_000, aiCreditsPerMonth: 50, lists: 3 },
    perUser: [],
    monthlyCaps: { web_searches: 300 },
    watch: { competitors: { watched: 1, reads: 10 }, publishers: { watched: 1, reads: 10 } },
    byAgreement: false,
    allowanceNotes: {},
  },
  {
    // No article autopilot: it drafts the top of Next up, which Pro doesn't have (ADR-0009).
    id: "pro",
    name: "Pro",
    summary: "Up to three brands, with Vizzy in Edit mode and brand search.",
    pricePerUserMonthUsd: 9,
    hosted: true,
    // Voice chat insights (ADR-0032): held for granted brands on the hosted copy until AI credits are charged.
    features: ["edit_vizzy", "brand_search", "onboarding_voice", "company_lookup", "lifecycle_ai_lines", "repo_rerun", "waitlist_voice", "voice_insights", "work_keys_write", "whats_new", "brand_skills", "carousels", "press_releases"],
    allowances: { brands: 3, users: null, liveIdeas: 5, people: 10_000, emailsPerMonth: 5_000, aiCreditsPerMonth: 250, lists: null },
    perUser: ["aiCreditsPerMonth"],
    monthlyCaps: { web_searches: 1_500 },
    watch: { competitors: { watched: 3, reads: 20 }, publishers: { watched: 2, reads: 20 } },
    byAgreement: false,
    allowanceNotes: {},
  },
  {
    id: "ultra",
    name: "Ultra",
    summary: "Up to ten brands, with Competitors, Next up, the article autopilot and Vizzy learning from your edits.",
    pricePerUserMonthUsd: 35,
    hosted: true,
    features: ALL_METERED,
    allowances: { brands: 10, users: null, liveIdeas: null, people: 100_000, emailsPerMonth: 50_000, aiCreditsPerMonth: 1_200, lists: null },
    perUser: ["aiCreditsPerMonth"],
    monthlyCaps: {},
    watch: { competitors: { watched: 10, reads: 80 }, publishers: { watched: 5, reads: 80 } },
    byAgreement: false,
    allowanceNotes: {},
  },
  {
    id: "enterprise",
    name: "Enterprise",
    summary: "Everything in Ultra plus the Enterprise features, with limits and price agreed with you.",
    pricePerUserMonthUsd: null,
    hosted: true,
    features: [...ALL_METERED, ...ENTERPRISE_FEATURE_IDS],
    allowances: NO_LIMITS,
    perUser: [],
    monthlyCaps: {},
    watch: null,
    byAgreement: true,
    allowanceNotes: {},
  },
];

/** What people read for each feature a plan can include. */
export const FEATURE_LABELS: Record<PlanFeature, string> = {
  edit_vizzy: "Vizzy in Edit mode",
  edit_vizzy_learning: "Vizzy learning from edits",
  competitors: "Competitors",
  competitor_articles: "Competitor articles",
  competitor_finder: "Full competitor finder",
  brand_search: "Brand search",
  next_up: "Next up",
  article_autopilot: "Article autopilot",
  article_refresh: "Article refresh reviews",
  article_outline: "Outline before writing",
  onboarding_voice: "Talk with Vizzy by voice",
  raise_kit: "Raise kit",
  translations: "Emails in your readers' languages",
  company_lookup: "Company lookups",
  lifecycle_ai_lines: "AI lines in emails",
  repo_rerun: "Learning your app again from its repo",
  waitlist_voice: "Voice chat on sign-up pages",
  voice_insights: "Voice chat insights",
  work_keys_write: "Work keys that write back",
  publishers: "Publishers",
  publisher_articles: "Publisher articles",
  room_chat: "Ask the room",
  site_build: "Vizzy writes pages",
  site_hosting: "Hosting pages you built",
  whats_new: "What's new drafts",
  brand_skills: "Brand skills",
  carousels: "LinkedIn carousels",
  press_releases: "Press releases",
  ...(Object.fromEntries(ENTERPRISE_FEATURES.map((f) => [f.id, f.label])) as Record<EnterpriseFeature, string>),
};

/**
 * What people read for each allowance. Live ideas reads "Live launches", or "Live ideas" while
 * launches are called ideas (allowanceLabels(isIdeaWordsEnabled())), as the navigation says.
 */
export const ALLOWANCE_LABELS: Record<Allowance, string> = {
  brands: "Brands",
  users: "Users",
  liveIdeas: "Live launches",
  people: "People",
  emailsPerMonth: "Emails a month",
  aiCreditsPerMonth: "AI credits a month",
  lists: "Lists",
};

/** The labels while launches are called ideas. Written out, so a help page can quote either. */
export const ALLOWANCE_LABELS_AS_IDEAS: Record<Allowance, string> = { ...ALLOWANCE_LABELS, liveIdeas: "Live ideas" };

/** The allowance labels in the words in use: `ideas` is isIdeaWordsEnabled(). */
export function allowanceLabels(ideas: boolean): Record<Allowance, string> {
  return ideas ? ALLOWANCE_LABELS_AS_IDEAS : ALLOWANCE_LABELS;
}

/** A plan's line in the words in use: Free's "one live launch" is "one live idea" while launches are called ideas. */
export function planSummary(plan: Plan, ideas: boolean): string {
  return ideas ? (plan.summaryAsIdeas ?? plan.summary) : plan.summary;
}

/** The metered and Enterprise features every plan includes, so brand access needs no read for them. */
export const INCLUDED_IN_EVERY_PLAN: readonly PlanFeature[] = PLANS.reduce<readonly PlanFeature[]>(
  (common, plan) => common.filter((f) => plan.features.includes(f)),
  PLANS[0]!.features,
);

/** A plan by its id, or null for anything else (an unknown id never locks anything). */
export function planById(id: unknown): Plan | null {
  if (typeof id !== "string" || !(PLAN_IDS as readonly string[]).includes(id)) return null;
  return PLANS.find((p) => p.id === id) ?? null;
}

/**
 * A plan's limits for one watched list, or null when the plan sets none (Self-hosted, Enterprise,
 * or no plan). Callers read it only while WATCH_LIMITS_ENABLED is on (src/lib/plans/limits.ts).
 */
export function planWatch(plan: Pick<Plan, "watch"> | null | undefined, list: WatchList): WatchLimits | null {
  return plan?.watch?.[list] ?? null;
}

/**
 * One watch limit across the plans that set it, for help pages: "1 on Free, 3 on Pro and 10 on
 * Ultra". Plans with no limit (Self-hosted, Enterprise) are left out.
 */
export function watchByPlanText(list: WatchList, what: keyof WatchLimits): string {
  const parts = PLANS.flatMap((p) => {
    const n = planWatch(p, list)?.[what];
    return typeof n === "number" ? [`${n.toLocaleString("en-US")} on ${p.name}`] : [];
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

/**
 * Whether a plan includes a feature: listed in its features, or, with the watch limits on
 * (`watchOn`), opened by a list it lets a brand watch (WATCH_FEATURES: Competitors on Free and Pro).
 * Off: exactly its features.
 */
export function planIncludes(plan: Pick<Plan, "features" | "watch">, feature: PlanFeature, watchOn: boolean): boolean {
  if (plan.features.includes(feature)) return true;
  if (!watchOn) return false;
  return WATCH_LISTS.some((list) => {
    const limits = planWatch(plan, list);
    return limits !== null && limits.watched !== 0 && (WATCH_FEATURES[list] as readonly PlanFeature[]).includes(feature);
  });
}

/**
 * The plan a brand is on, from its copy of the organisation's plan (tenants.orgPlan). Null when
 * plans are off, the brand has no copy, or the id is unknown: no plan means open, never locked.
 */
export function activePlanOf(tenant: Pick<Tenant, "orgPlan"> | null | undefined, plansOn: boolean = isPlansEnabled()): Plan | null {
  if (!plansOn || !tenant) return null;
  return planById(tenant.orgPlan);
}

/**
 * An organisation's limit for an allowance: the plan's number, times its users for a per user
 * allowance (at least one user). null means no limit. AI credits set for the organisation
 * (`aiCreditsOverride`) come first, as they are, whatever the plan or its users.
 */
export function allowanceLimit(
  plan: Plan,
  allowance: Allowance,
  users: number | null = null,
  org?: Pick<Organisation, "aiCreditsOverride"> | null,
): number | null {
  if (allowance === "aiCreditsPerMonth" && typeof org?.aiCreditsOverride === "number") return org.aiCreditsOverride;
  const amount = plan.allowances[allowance];
  if (amount === null) return null;
  if (!plan.perUser.includes(allowance)) return amount;
  return amount * Math.max(1, users ?? 1);
}

/** The allowance as the tiers table writes it, for example "1,000", "250 per user" or "No limit". */
export function allowanceText(plan: Plan, allowance: Allowance): string {
  const note = plan.allowanceNotes[allowance];
  if (note) return note;
  const amount = plan.allowances[allowance];
  if (amount === null) return plan.byAgreement ? "Custom" : "No limit";
  const n = amount.toLocaleString("en-US");
  return plan.perUser.includes(allowance) ? `${n} per user` : n;
}

/**
 * The line on the New brand page (PLANS_ENABLED and NEXT_PUBLIC_PLANS_ENABLED): every brand made in
 * the app starts an organisation of its own, on the plan PLANS_NEW_ORGANISATION_PLAN names.
 */
export function newBrandPlanNote(plan: Pick<Plan, "name">): string {
  return `This brand starts on its own plan, ${plan.name}. To put it on one plan with your other brands, ask whoever runs your copy of YouGrow.`;
}
