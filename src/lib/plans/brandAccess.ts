import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { activePlanOf, INCLUDED_IN_EVERY_PLAN, planIncludes } from "./catalog";
import { isAiCreditsEnabled, isPlansEnabled, watchLimitsSwitch } from "./flags";
import { isPublisherArticlesEnabled, isPublishersEnabled } from "@/lib/publishers/flags";
import { isSitesHostingEnabled } from "@/lib/sites/flags";

/**
 * Which brands may use a feature that costs money to run. Each feature also has its own switch;
 * this decides between brands once the switch is on. It is the one place a plan check belongs.
 *
 * In this order (decision 18):
 *   1. GRANTED_ONLY_FEATURES (comma-separated) names the features only some brands get. A brand
 *      gets a listed feature only when its record's `grantedFeatures` includes it, whatever its
 *      plan says.
 *   2. A brand's own grant adds a feature its plan lacks.
 *   3. With PLANS_ENABLED, the plan its organisation is on (the brand's `orgPlan` copy,
 *      src/lib/plans/catalog.ts) decides. With WATCH_LIMITS_ENABLED too, a plan whose watch block
 *      lets a brand watch competitors includes Competitors and Competitor articles, and one that
 *      lets it watch publishers includes Publishers (planIncludes), so Free and Pro may use them
 *      within their watch limits.
 *   4. Otherwise the brand may use it. No plan, or an unknown plan, means open.
 *
 * With PLANS_ENABLED off and GRANTED_ONLY_FEATURES empty, every brand may use every feature (a
 * self-hosted copy's default), exactly as before plans.
 */
/**
 * `onboarding_voice` (Talk with Vizzy) is in every plan: no plan holds it back, so access needs no
 * read, but a copy can still keep it for granted brands with GRANTED_ONLY_FEATURES.
 */
/**
 * `carousels` (LinkedIn carousels, Work task 90) is in every plan too, for the same reason: a copy
 * can open them to granted brands first. Drawing one runs no model; what Vizzy writes for one is
 * counted in AI credits, as her other drafts are.
 */
/**
 * `press_releases` (Press releases, Work task 116) is in every plan as well: writing one is counted in
 * AI credits, and a copy can open them to granted brands first.
 */
/**
 * `work_keys_write` (Work keys that write back, K's Work slice question 2) is in every plan but
 * Free: on Free a Work key reads only. It runs no model, so it is held back by tier, not by cost,
 * and it is checked live on every write.
 */
export const METERED_FEATURES = [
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
] as const;
export type MeteredFeature = (typeof METERED_FEATURES)[number];

/**
 * Four costly paths with no switch of their own that get a per brand check with AI credits
 * (decision 34): company lookups for new sign-up domains, AI lines in lifecycle emails, learning an
 * app again from its repo (each product's first learn is setup), and the voice chat on sign-up pages.
 * The check is read only while AI_CREDITS_ENABLED is on: off, every brand keeps all four whatever
 * its plan says, so turning plans on takes nothing from anyone. Ask with brandCanUseCostly.
 */
export const CREDIT_CHECKED_FEATURES = ["company_lookup", "lifecycle_ai_lines", "repo_rerun", "waitlist_voice"] as const satisfies readonly MeteredFeature[];
export type CreditCheckedFeature = (typeof CREDIT_CHECKED_FEATURES)[number];

const isCreditChecked = (f: MeteredFeature): f is CreditCheckedFeature => (CREDIT_CHECKED_FEATURES as readonly string[]).includes(f);

/**
 * The metered features in force: the four checked with AI credits only while those are on,
 * Publishers only while PUBLISHERS_ENABLED is on, and Publisher articles only while
 * PUBLISHER_ARTICLES_ENABLED is on, and Hosting pages you built only while SITES_HOSTING_ENABLED is
 * on, so a copy without them lists, moves and dry runs plans exactly as before. Plan and usage, the plan move dry runs (set-plan, move-brand, backfill) and Bring in
 * list these.
 */
export function meteredFeaturesInForce(
  creditsOn: boolean = isAiCreditsEnabled(),
  publishersOn: boolean = isPublishersEnabled(),
  publisherArticlesOn: boolean = isPublisherArticlesEnabled(),
  hostingOn: boolean = isSitesHostingEnabled(),
): MeteredFeature[] {
  return METERED_FEATURES.filter((f) => (creditsOn || !isCreditChecked(f)) && (publishersOn || f !== "publishers") && (publisherArticlesOn || f !== "publisher_articles") && (hostingOn || f !== "site_hosting"));
}

/**
 * The switches each metered feature sits behind (its own, the browser copy when it has one, and a
 * switch for a part of it whose code checks the feature per brand, or that runs only inside what
 * does: Stop repeats inside Next up, themes inside voice chat summaries, session names inside the
 * sessions only keys that write back record), so Work's delivery line can say a switch that is on
 * here is still kept for some brands. Each switch is listed under one feature (a part that checks
 * two is in TWO_FEATURE_SWITCHES). A switch whose code reaches brands through either of two
 * features, such as COMPETITORS_GOOGLE_READER_ENABLED (competitors' and publishers' sites), is
 * listed under neither, and so is one with a path to every brand: RAISE_NUMBERS_ENABLED, whose
 * numbers Vizzy's get_raise_evidence reads for any brand without asking for raise_kit. The four
 * checked with AI credits have no switch of their own. Complete at compile time: a new metered
 * feature can't be added without its switches.
 */
export const FEATURE_SWITCHES: Readonly<Record<Exclude<MeteredFeature, CreditCheckedFeature>, readonly string[]>> = {
  edit_vizzy: ["NEXT_PUBLIC_EDIT_MODE_VIZZY_ENABLED", "EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED"],
  edit_vizzy_learning: ["EDIT_MODE_VIZZY_LEARNING_ENABLED", "DISTRIBUTE_LEARN_FROM_EDITS_ENABLED"],
  competitors: ["COMPETITORS_ENABLED", "NEXT_PUBLIC_COMPETITORS_ENABLED", "COMPETITORS_CHAT_ENABLED"],
  competitor_articles: ["COMPETITOR_ARTICLES_ENABLED", "COMPETITOR_ARTICLES_PLANNING_ENABLED", "COMPETITOR_COVERAGE_ENABLED"],
  competitor_finder: ["COMPETITOR_FINDER_ENABLED"],
  brand_search: ["SEARCH_ENABLED", "NEXT_PUBLIC_SEARCH_ENABLED", "VIZZY_SEARCH_ENABLED", "SEARCH_RERANK_ENABLED"],
  next_up: ["BRAND_MAP_NEXT_UP_ENABLED", "SIGNALS_DATAFORSEO_ENABLED", "NEXT_UP_REPEATS_ENABLED", "NEXT_UP_KEEP_UP_ENABLED", "CONTENT_STRATEGY_NEXT_UP_ENABLED"],
  article_autopilot: ["CREATE_ARTICLE_AUTOPILOT_ENABLED"],
  article_refresh: ["BLOG_REFRESH_ENABLED", "NEXT_PUBLIC_BLOG_REFRESH_ENABLED", "BLOG_REFRESH_CHAT_ENABLED"],
  article_outline: ["CREATE_BLOG_OUTLINE_ENABLED"],
  onboarding_voice: ["ONBOARDING_VOICE_ENABLED"],
  raise_kit: ["RAISE_KIT_ENABLED", "VIZZY_RAISE_ENABLED"],
  translations: ["ASSET_TRANSLATIONS_ENABLED", "PAGE_LANGUAGES_ENABLED"],
  voice_insights: ["VOICE_INSIGHTS_ENABLED", "VOICE_INSIGHTS_THEMES_ENABLED"],
  work_keys_write: ["WORK_KEYS_ENABLED", "WORK_SESSION_TITLES_ENABLED", "WORK_SESSION_STATUS_ENABLED", "WORK_TRANSCRIPTS_ENABLED"],
  publishers: ["PUBLISHERS_ENABLED", "PUBLISHER_SUGGEST_ENABLED"],
  publisher_articles: ["PUBLISHER_ARTICLES_ENABLED"],
  room_chat: ["ROOM_CHAT_ENABLED"],
  site_build: ["VIZZY_SITES_ENABLED"],
  site_hosting: ["SITES_HOSTING_ENABLED"],
  whats_new: ["NEWSLETTER_WHATS_NEW_ENABLED"],
  brand_skills: ["BRAND_SKILLS_ENABLED"],
  carousels: ["CAROUSELS_ENABLED"],
  press_releases: ["PRESS_RELEASES_ENABLED"],
};

/**
 * Switches for a part whose code checks two metered features per brand, so it reaches only brands
 * that may use both: Keep up with them (the refresh and competitors' articles,
 * src/lib/content/blog/freshnessWatch.ts), the weekly strategy check (competitors and their
 * articles, src/lib/brandStrategy/check.ts), and voice chats in brand search (summed up only with
 * voice_insights, src/lib/search/feeders.ts, then indexed and found only with brand_search,
 * src/lib/search/sweep.ts and query.ts). Listed here, not in FEATURE_SWITCHES.
 */
export const TWO_FEATURE_SWITCHES: Readonly<Record<string, readonly [MeteredFeature, MeteredFeature]>> = {
  REFRESH_THEIR_POINTS_ENABLED: ["article_refresh", "competitor_articles"],
  STRATEGY_CHECK_ENABLED: ["competitors", "competitor_articles"],
  SEARCH_KIND_VOICE_CHAT_ENABLED: ["voice_insights", "brand_search"],
};

/** The metered feature a switch turns on, or null for a switch no metered feature sits behind. */
export function featureOfSwitch(name: string): Exclude<MeteredFeature, CreditCheckedFeature> | null {
  for (const [feature, names] of Object.entries(FEATURE_SWITCHES) as Array<[Exclude<MeteredFeature, CreditCheckedFeature>, readonly string[]]>) {
    if (names.includes(name)) return feature;
  }
  return null;
}

/** Every metered feature a switch's code checks per brand: its one feature, or the two of a TWO_FEATURE_SWITCHES part. */
export function featuresOfSwitch(name: string): MeteredFeature[] {
  const one = featureOfSwitch(name);
  return [...(one ? [one] : []), ...(TWO_FEATURE_SWITCHES[name] ?? [])];
}

/**
 * What a feature needs besides FEATURE_NEEDS, for heldBackHere only: competitors' articles are read
 * only for brands that may use competitors too (src/lib/competitors/articleTick.ts,
 * src/lib/brandStrategy/competitorsView.ts). Kept out of FEATURE_NEEDS, which Plan and usage and
 * the plan dry runs read, so they report exactly as before.
 */
const HELD_BACK_NEEDS: Partial<Record<MeteredFeature, MeteredFeature>> = { competitor_articles: "competitors" };

/**
 * Whether this copy keeps the feature from some brands: GRANTED_ONLY_FEATURES names it, or plans
 * are on and not every plan includes it (the same test brandCanUse makes before it reads a brand),
 * or what it needs (FEATURE_NEEDS, HELD_BACK_NEEDS) is kept, since a brand reaches it only with
 * that too.
 */
export function heldBackHere(feature: MeteredFeature): boolean {
  if (grantedOnlyFeatures().has(feature) || (isPlansEnabled() && !INCLUDED_IN_EVERY_PLAN.includes(feature))) return true;
  return [FEATURE_NEEDS[feature], HELD_BACK_NEEDS[feature]].some((needs) => needs !== undefined && heldBackHere(needs));
}

/** The features this deployment keeps for granted brands. */
export function grantedOnlyFeatures(): Set<string> {
  return new Set(
    (process.env.GRANTED_ONLY_FEATURES ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

type AccessFields = Pick<Tenant, "grantedFeatures" | "orgPlan">;

/**
 * Whether a brand may use the feature, with plans and the watch limits on or off as given. The
 * watch limits need plans; unset, they follow WATCH_LIMITS_ENABLED. Pure (reads the settings).
 */
export function mayUseWith(
  tenant: AccessFields | null | undefined,
  feature: MeteredFeature,
  plansOn: boolean,
  watchOn: boolean = watchLimitsSwitch(),
): boolean {
  const granted = Boolean(tenant?.grantedFeatures?.includes(feature));
  if (grantedOnlyFeatures().has(feature)) return granted;
  if (granted) return true;
  const plan = activePlanOf(tenant, plansOn);
  return plan ? planIncludes(plan, feature, plansOn && watchOn) : true;
}

/**
 * Features that only work alongside another. In today's code the article autopilot sits behind
 * Next up: its scheduled runs pick only brands with next_up (src/lib/autopilot/tick.ts) and every
 * autopilot route checks next_up first (src/lib/autopilot/adminApi.ts nextUpGate, agentApi.ts).
 * So a brand that may use the autopilot but not Next up can't reach it. Publisher articles are
 * read only for the publishers a brand watches (src/lib/publishers/reads.ts reads brands that may
 * use both). Ask the room answers only on a data room page, which needs the Raise kit, and every
 * question checks both (src/lib/raise/room/chat/access.ts). No plan includes one without the other
 * (catalog.test.ts checks), but a brand's own grant can give it alone.
 */
export const FEATURE_NEEDS: Partial<Record<MeteredFeature, MeteredFeature>> = { article_autopilot: "next_up", publisher_articles: "publishers", room_chat: "raise_kit" };

/**
 * Whether a brand can actually reach the feature: it may use it and what it needs. What Plan and
 * usage and the dry runs report; the features' own checks stay as they are. Pure.
 */
export function mayReachWith(
  tenant: AccessFields | null | undefined,
  feature: MeteredFeature,
  plansOn: boolean,
  watchOn: boolean = watchLimitsSwitch(),
): boolean {
  if (!mayUseWith(tenant, feature, plansOn, watchOn)) return false;
  const needs = FEATURE_NEEDS[feature];
  return needs ? mayReachWith(tenant, needs, plansOn, watchOn) : true;
}

/** Whether a brand may use the feature, given its record. Pure. */
export function tenantMayUse(tenant: AccessFields | null, feature: MeteredFeature): boolean {
  return mayUseWith(tenant, feature, isPlansEnabled());
}

/**
 * Whether a brand may use one of the four costly paths (CREDIT_CHECKED_FEATURES). Always yes while
 * AI_CREDITS_ENABLED is off (decision 34); on, as brandCanUse answers.
 */
export async function brandCanUseCostly(
  ctx: Pick<TenantContext, "tenantId">,
  feature: CreditCheckedFeature,
  load: (id: string) => Promise<Tenant | null> = getTenantById,
): Promise<boolean> {
  if (!isAiCreditsEnabled()) return true;
  return brandCanUse(ctx, feature, load);
}

/**
 * Whether the signed-in brand may use the feature. Reads the brand only when it has to: never for
 * a feature that isn't held back when plans are off, or that every plan includes. A failed read
 * answers as for a brand with no record: no for a held back feature, yes otherwise.
 */
export async function brandCanUse(
  ctx: Pick<TenantContext, "tenantId">,
  feature: MeteredFeature,
  load: (id: string) => Promise<Tenant | null> = getTenantById,
): Promise<boolean> {
  const plansOn = isPlansEnabled();
  if (!grantedOnlyFeatures().has(feature) && (!plansOn || INCLUDED_IN_EVERY_PLAN.includes(feature))) return true;
  const tenant = await load(ctx.tenantId).catch(() => null);
  return mayUseWith(tenant, feature, plansOn);
}
