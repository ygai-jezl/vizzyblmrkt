import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { COMPETITOR_LIMITS } from "@/lib/types/competitor";
import { PUBLISHER_ARTICLE_LIMITS, PUBLISHER_LIMITS } from "@/lib/types/publisher";
import { activePlanOf, planWatch, type WatchList } from "./catalog";
import { isPlansEnabled, watchLimitsSwitch } from "./flags";
import { RESOURCE_IDS, RESOURCES, type ResourceId } from "./resources";

/**
 * How much of a costly feature one brand may use in a calendar month. One place decides it, so a
 * cap is changed without code:
 *
 *   1. the brand's own value (`tenant.featureLimits[feature]`, set with
 *      `scripts/grant-feature.ts --limit`), else
 *   2. with PLANS_ENABLED and WATCH_LIMITS_ENABLED, its plan's watch reads for a feature that reads
 *      a watched list's articles (WATCH_READS: competitor_articles, publisher_articles), else
 *   3. with PLANS_ENABLED, its plan's cap (`monthlyCaps` in src/lib/plans/catalog.ts), else
 *   4. this copy's setting, FEATURE_MONTHLY_LIMITS ("next_up=100,competitor_articles=200"), else
 *   5. the default below.
 *
 * A plan that sets no cap for a feature falls through to the copy's setting. Paid resources
 * (src/lib/plans/resources.ts, such as web searches for research) are capped the same way.
 * A cap of 0 stops the feature for that brand without taking the grant away.
 */
export const LIMITED_FEATURES = ["next_up", "competitor_articles", "competitor_finder", "article_autopilot", "article_refresh", "publisher_articles"] as const;
export type LimitedFeature = (typeof LIMITED_FEATURES)[number];

/** Paid resources with a monthly cap (src/lib/plans/resources.ts), capped the same way as a feature. */
export type LimitedResource = { [K in ResourceId]: (typeof RESOURCES)[K]["capped"] extends true ? K : never }[ResourceId];
export const LIMITED_RESOURCES = RESOURCE_IDS.filter((r) => RESOURCES[r].capped) as LimitedResource[];

/** Anything with a monthly cap: a costly feature, or a paid resource. */
export type CapKey = LimitedFeature | LimitedResource;

export const DEFAULT_MONTHLY_LIMITS: Record<CapKey, number> = {
  /** Google results looked up through DataForSEO. */
  next_up: 100,
  /** Competitor articles read by Gemini. */
  competitor_articles: 200,
  /** Full competitor finder runs (three grounded questions and a gap search each), counted when one runs. */
  competitor_finder: 4,
  /** Workflows the article autopilot drafts (counted when the plan is made). */
  article_autopilot: 8,
  /** Refresh reviews of live articles (counted when one starts). */
  article_refresh: 20,
  /** Publisher articles read by Gemini (PUBLISHER_ARTICLES_ENABLED): the most any plan reads, Ultra's 80. */
  publisher_articles: PUBLISHER_ARTICLE_LIMITS.DEFAULT_MONTHLY_READS,
  /** Google searches Gemini runs for research: counted, but in practice uncapped unless a plan or this copy sets one. */
  web_searches: 100_000,
  /** Images a model draws: counted, and in practice uncapped until a plan or this copy sets a cap. */
  images: 100_000,
};

/** The most a cap may be set to, so a typo can't open the tap. */
export const MAX_MONTHLY_LIMIT = 100_000;

export function isLimitedFeature(f: string): f is LimitedFeature {
  return (LIMITED_FEATURES as readonly string[]).includes(f);
}

export function isLimitedResource(r: string): r is LimitedResource {
  return (LIMITED_RESOURCES as readonly string[]).includes(r);
}

export function isCapKey(k: string): k is CapKey {
  return isLimitedFeature(k) || isLimitedResource(k);
}

function validCap(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_MONTHLY_LIMIT;
}

/** This copy's caps from FEATURE_MONTHLY_LIMITS. A part that doesn't parse is ignored. */
export function copyMonthlyLimits(raw: string | undefined = process.env.FEATURE_MONTHLY_LIMITS): Partial<Record<CapKey, number>> {
  const out: Partial<Record<CapKey, number>> = {};
  for (const part of (raw ?? "").split(",")) {
    const [key, value] = part.split("=").map((s) => s.trim());
    if (!key || !value || !isCapKey(key) || !/^\d+$/.test(value)) continue;
    const n = Number(value);
    if (validCap(n)) out[key] = n;
  }
  return out;
}

type CapFields = Pick<Tenant, "featureLimits" | "orgPlan">;
export type CapSource = "brand" | "plan" | "copy" | "default";

/** The monthly caps a plan's watch block sets, by the list whose articles they read. */
export const WATCH_READS: Partial<Record<CapKey, WatchList>> = { competitor_articles: "competitors", publisher_articles: "publishers" };

/**
 * Which layers a limit is worked out with. Unset: from the switches. A bare boolean is `plansOn`,
 * as callers passed before the watch limits. The watch limits need plans, so `watchOn` counts only
 * with `plansOn`, and when unset follows WATCH_LIMITS_ENABLED.
 */
export type LimitOptions = boolean | { plansOn?: boolean; watchOn?: boolean };

/** The layers in force for `opts`. */
export function limitLayers(opts: LimitOptions = {}): { plansOn: boolean; watchOn: boolean } {
  const o = typeof opts === "boolean" ? { plansOn: opts } : opts;
  const plansOn = o.plansOn ?? isPlansEnabled();
  return { plansOn, watchOn: plansOn && (o.watchOn ?? watchLimitsSwitch()) };
}

/** The cap in force for a brand and where it came from, with plans and the watch limits on or off as given. Pure (reads the settings). */
export function monthlyLimitWith(
  tenant: CapFields | null | undefined,
  feature: CapKey,
  opts: LimitOptions = {},
): { limit: number; from: CapSource } {
  const { plansOn, watchOn } = limitLayers(opts);
  const own = tenant?.featureLimits?.[feature];
  if (validCap(own)) return { limit: own, from: "brand" };
  const plan = activePlanOf(tenant, plansOn);
  const list = WATCH_READS[feature];
  const reads = watchOn && list ? planWatch(plan, list)?.reads : null;
  if (validCap(reads)) return { limit: reads, from: "plan" };
  const planCap = plan?.monthlyCaps[feature];
  if (validCap(planCap)) return { limit: planCap, from: "plan" };
  const copy = copyMonthlyLimits()[feature];
  if (validCap(copy)) return { limit: copy, from: "copy" };
  return { limit: DEFAULT_MONTHLY_LIMITS[feature], from: "default" };
}

/** The cap in force for a brand, and where it came from. Pure. */
export function monthlyLimitOf(tenant: CapFields | null, feature: CapKey): { limit: number; from: CapSource } {
  return monthlyLimitWith(tenant, feature);
}

/** The cap in force for a brand. Pure. */
export function monthlyLimit(tenant: CapFields | null, feature: CapKey): number {
  return monthlyLimitOf(tenant, feature).limit;
}

/** The signed-in brand's cap. Reads the brand record; a failed read falls back to the copy's cap. */
export async function brandMonthlyLimit(
  ctx: Pick<TenantContext, "tenantId">,
  feature: CapKey,
  load: (id: string) => Promise<Tenant | null> = getTenantById,
): Promise<number> {
  const tenant = await load(ctx.tenantId).catch(() => null);
  return monthlyLimit(tenant, feature);
}

/** `--limit` for scripts/grant-feature.ts: a cap, null for "default" (the copy's cap), or "invalid". */
export function parseLimitArg(raw: string): number | null | "invalid" {
  const v = raw.trim().toLowerCase();
  if (v === "default") return null;
  if (!/^\d+$/.test(v)) return "invalid";
  const n = Number(v);
  return validCap(n) ? n : "invalid";
}

/**
 * How many of a list one brand may watch at once (competitors now, publishers in a later piece):
 *
 *   1. the brand's own value (`tenant.featureLimits["competitors_watched"]`, set with
 *      `scripts/grant-feature.ts --feature competitors_watched --limit`), else
 *   2. with PLANS_ENABLED and WATCH_LIMITS_ENABLED, its plan's watched number (catalog.ts `watch`), else
 *   3. the most a brand could ever watch (MAX_WATCHED), as before plans had a say.
 *
 * Always at most MAX_WATCHED, the hard ceiling. A brand already over its limit keeps everything it
 * watches; it adds another only once it is under.
 */
export const WATCHED_KEYS = { competitors: "competitors_watched", publishers: "publishers_watched" } as const satisfies Record<WatchList, string>;
export type WatchedKey = (typeof WATCHED_KEYS)[WatchList];

/** The hard ceiling for each list: COMPETITOR_LIMITS.MAX_PER_BRAND and PUBLISHER_LIMITS.MAX_PER_BRAND. */
export const MAX_WATCHED: Record<WatchList, number> = { competitors: COMPETITOR_LIMITS.MAX_PER_BRAND, publishers: PUBLISHER_LIMITS.MAX_PER_BRAND };

export type WatchSource = "brand" | "plan" | "default";

export function isWatchedKey(k: string): k is WatchedKey {
  return (Object.values(WATCHED_KEYS) as string[]).includes(k);
}

/** The list a watched key counts. */
export function watchListOf(key: WatchedKey): WatchList {
  return (Object.keys(WATCHED_KEYS) as WatchList[]).find((list) => WATCHED_KEYS[list] === key)!;
}

const wholeCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

/** The watched limit in force for a brand, and where it came from. Pure (reads the settings). */
export function watchedLimit(tenant: CapFields | null | undefined, list: WatchList, opts: LimitOptions = {}): { limit: number; from: WatchSource } {
  const { plansOn, watchOn } = limitLayers(opts);
  const ceiling = MAX_WATCHED[list];
  const own = tenant?.featureLimits?.[WATCHED_KEYS[list]];
  if (wholeCount(own)) return { limit: Math.min(own, ceiling), from: "brand" };
  const watched = watchOn ? planWatch(activePlanOf(tenant, plansOn), list)?.watched : null;
  if (wholeCount(watched)) return { limit: Math.min(watched, ceiling), from: "plan" };
  return { limit: ceiling, from: "default" };
}

/** The signed-in brand's watched limit. Reads the brand record; a failed read answers as for a brand with no record. */
export async function brandWatchedLimit(
  ctx: Pick<TenantContext, "tenantId">,
  list: WatchList,
  load: (id: string) => Promise<Tenant | null> = getTenantById,
): Promise<{ limit: number; from: WatchSource }> {
  const tenant = await load(ctx.tenantId).catch(() => null);
  return watchedLimit(tenant, list);
}

/** `--limit` for a watched key in scripts/grant-feature.ts: 0 to the list's ceiling, null for "default", or "invalid". */
export function parseWatchedLimitArg(raw: string, list: WatchList): number | null | "invalid" {
  const v = raw.trim().toLowerCase();
  if (v === "default") return null;
  if (!/^\d+$/.test(v)) return "invalid";
  const n = Number(v);
  return n <= MAX_WATCHED[list] ? n : "invalid";
}
