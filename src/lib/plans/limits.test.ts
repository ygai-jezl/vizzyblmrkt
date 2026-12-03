import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import {
  brandMonthlyLimit,
  brandWatchedLimit,
  copyMonthlyLimits,
  DEFAULT_MONTHLY_LIMITS,
  isCapKey,
  isWatchedKey,
  LIMITED_FEATURES,
  LIMITED_RESOURCES,
  limitLayers,
  MAX_WATCHED,
  monthlyLimit,
  monthlyLimitOf,
  monthlyLimitWith,
  parseLimitArg,
  parseWatchedLimitArg,
  WATCH_READS,
  watchedLimit,
  watchListOf,
  type CapKey,
  type CapSource,
} from "./limits";
import { activePlanOf, PLANS } from "./catalog";
import { withPlanCaps } from "./testing/planCaps";

const brand = (featureLimits?: Record<string, number>) => ({ featureLimits }) as Pick<Tenant, "featureLimits">;

describe("monthly caps", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses the default when nothing else is set", () => {
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    expect(monthlyLimitOf(null, "next_up")).toEqual({ limit: DEFAULT_MONTHLY_LIMITS.next_up, from: "default" });
    expect(monthlyLimit(brand(), "competitor_articles")).toBe(200);
  });

  it("takes the copy's setting over the default, and the brand's own cap over both", () => {
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "next_up=40, competitor_articles=300");
    expect(monthlyLimitOf(brand(), "next_up")).toEqual({ limit: 40, from: "copy" });
    expect(monthlyLimitOf(brand({ next_up: 150 }), "next_up")).toEqual({ limit: 150, from: "brand" });
    expect(monthlyLimit(brand({ next_up: 150 }), "competitor_articles")).toBe(300);
  });

  it("lets a brand's cap of 0 stop the feature", () => {
    expect(monthlyLimit(brand({ next_up: 0 }), "next_up")).toBe(0);
  });

  it("ignores parts of the setting that don't parse, and caps that are out of range", () => {
    expect(copyMonthlyLimits("next_up=abc,unknown=5,competitor_articles=-1,next_up=7")).toEqual({ next_up: 7 });
    expect(copyMonthlyLimits("next_up=1000000")).toEqual({});
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    expect(monthlyLimitOf(brand({ next_up: 2.5 }), "next_up").from).toBe("default");
  });

  it("reads the brand record, and falls back when the read fails", async () => {
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "next_up=60");
    expect(await brandMonthlyLimit({ tenantId: "ten_A" }, "next_up", async () => brand({ next_up: 9 }) as Tenant)).toBe(9);
    expect(
      await brandMonthlyLimit({ tenantId: "ten_A" }, "next_up", async () => {
        throw new Error("down");
      }),
    ).toBe(60);
  });

  it("reads --limit for the grant script", () => {
    expect(parseLimitArg("150")).toBe(150);
    expect(parseLimitArg(" default ")).toBeNull();
    expect(parseLimitArg("0")).toBe(0);
    expect(parseLimitArg("-3")).toBe("invalid");
    expect(parseLimitArg("12.5")).toBe("invalid");
    expect(parseLimitArg("100001")).toBe("invalid");
  });
});

describe("monthly caps and plans", () => {
  afterEach(() => vi.unstubAllEnvs());

  const on = (orgPlan: unknown, featureLimits?: Record<string, number>) => ({ orgPlan, featureLimits }) as Pick<Tenant, "featureLimits" | "orgPlan">;

  it("ignores the plan with plans off, and never says it came from the plan", async () => {
    vi.stubEnv("PLANS_ENABLED", "false");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    // No plan sets a cap today, so Ultra gets one here: with plans off it still counts for nothing.
    await withPlanCaps("ultra", { article_autopilot: 4 }, () => {
      for (const p of PLANS) {
        for (const f of LIMITED_FEATURES) {
          expect(monthlyLimitOf(on(p.id), f)).toEqual({ limit: DEFAULT_MONTHLY_LIMITS[f], from: "default" });
        }
      }
      vi.stubEnv("FEATURE_MONTHLY_LIMITS", "article_autopilot=12");
      expect(monthlyLimitOf(on("ultra"), "article_autopilot")).toEqual({ limit: 12, from: "copy" });
      expect(monthlyLimit(on("ultra", { article_autopilot: 30 }), "article_autopilot")).toBe(30);
    });
  });

  it("with plans on: the brand's own cap, then the plan's, then the copy's, then the default", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "article_autopilot=12");
    await withPlanCaps("ultra", { article_autopilot: 4 }, () => {
      expect(monthlyLimitOf(on("ultra", { article_autopilot: 30 }), "article_autopilot")).toEqual({ limit: 30, from: "brand" });
      expect(monthlyLimitOf(on("ultra"), "article_autopilot")).toEqual({ limit: 4, from: "plan" });
    });
    expect(monthlyLimitOf(on("ultra"), "article_autopilot")).toEqual({ limit: 12, from: "copy" });
    expect(monthlyLimitOf(on(undefined), "article_autopilot")).toEqual({ limit: 12, from: "copy" });
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    expect(monthlyLimitOf(on(undefined), "article_autopilot")).toEqual({ limit: DEFAULT_MONTHLY_LIMITS.article_autopilot, from: "default" });
  });

  it("falls through to the copy and the default on plans that set no cap", () => {
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "next_up=40");
    for (const plan of [...PLANS.map((p) => p.id), "platinum"]) {
      expect(monthlyLimitWith(on(plan), "next_up", true), plan).toEqual({ limit: 40, from: "copy" });
      expect(monthlyLimitWith(on(plan), "competitor_articles", true), plan).toEqual({ limit: 200, from: "default" });
      expect(monthlyLimitWith(on(plan), "article_autopilot", true), plan).toEqual({ limit: DEFAULT_MONTHLY_LIMITS.article_autopilot, from: "default" });
    }
  });

  it("ignores a plan cap that isn't a valid cap", async () => {
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    for (const bad of [2.5, 1_000_000, -1]) {
      await withPlanCaps("ultra", { article_autopilot: bad }, () => {
        expect(monthlyLimitWith(on("ultra"), "article_autopilot", true), String(bad)).toEqual({ limit: DEFAULT_MONTHLY_LIMITS.article_autopilot, from: "default" });
      });
    }
    await withPlanCaps("ultra", { article_autopilot: 4 }, () => {
      expect(monthlyLimitWith(on("ultra"), "article_autopilot", true)).toEqual({ limit: 4, from: "plan" });
    });
    expect(PLANS.find((p) => p.id === "ultra")?.monthlyCaps).toEqual({});
  });

  it("reads the plan copy from the brand record", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    await withPlanCaps("ultra", { article_autopilot: 4 }, async () => {
      expect(await brandMonthlyLimit({ tenantId: "ten_A" }, "article_autopilot", async () => on("ultra") as Tenant)).toBe(4);
      expect(await brandMonthlyLimit({ tenantId: "ten_A" }, "article_autopilot", async () => on("pro") as Tenant)).toBe(DEFAULT_MONTHLY_LIMITS.article_autopilot);
    });
  });
});

/**
 * The cap order exactly as it was before the watch limits (brand, plan monthlyCaps, copy,
 * default), kept here so switch off can be compared with it, cap key by cap key.
 */
function beforeWatchLimits(tenant: Pick<Tenant, "featureLimits" | "orgPlan"> | null, feature: CapKey, plansOn: boolean): { limit: number; from: CapSource } {
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100_000;
  const own = tenant?.featureLimits?.[feature];
  if (valid(own)) return { limit: own, from: "brand" };
  const planCap = activePlanOf(tenant, plansOn)?.monthlyCaps[feature];
  if (valid(planCap)) return { limit: planCap, from: "plan" };
  const copy = copyMonthlyLimits()[feature];
  if (valid(copy)) return { limit: copy, from: "copy" };
  return { limit: DEFAULT_MONTHLY_LIMITS[feature], from: "default" };
}

describe("monthly caps and the watch limits (WATCH_LIMITS_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());

  const on = (orgPlan: unknown, featureLimits?: Record<string, number>) => ({ orgPlan, featureLimits }) as Pick<Tenant, "featureLimits" | "orgPlan">;
  const ALL_KEYS: CapKey[] = [...LIMITED_FEATURES, ...LIMITED_RESOURCES];
  const PLAN_COPIES = [...PLANS.map((p) => p.id), undefined, "platinum"];

  it("with the switch off, gives exactly today's cap for every plan and cap key", () => {
    for (const copy of ["", "competitor_articles=300,next_up=40,web_searches=700"]) {
      vi.stubEnv("FEATURE_MONTHLY_LIMITS", copy);
      for (const plans of ["true", "false"]) {
        vi.stubEnv("PLANS_ENABLED", plans);
        for (const watch of ["", "false"]) {
          vi.stubEnv("WATCH_LIMITS_ENABLED", watch);
          for (const orgPlan of PLAN_COPIES) {
            for (const own of [undefined, { competitor_articles: 7, next_up: 9 }]) {
              const t = on(orgPlan, own);
              for (const key of ALL_KEYS) {
                const where = `${copy} plans=${plans} watch=${watch} ${orgPlan} ${JSON.stringify(own)} ${key}`;
                expect(monthlyLimitOf(t, key), where).toEqual(beforeWatchLimits(t, key, plans === "true"));
                expect(monthlyLimitWith(t, key, plans === "true"), where).toEqual(beforeWatchLimits(t, key, plans === "true"));
                expect(monthlyLimitWith(t, key, true), where).toEqual(beforeWatchLimits(t, key, true));
              }
            }
          }
        }
      }
    }
  });

  it("with the switch on but plans off, or watchOn passed false, still gives today's caps", () => {
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    for (const orgPlan of PLAN_COPIES) {
      for (const key of ALL_KEYS) {
        vi.stubEnv("PLANS_ENABLED", "false");
        expect(monthlyLimitOf(on(orgPlan), key), `${orgPlan} ${key}`).toEqual(beforeWatchLimits(on(orgPlan), key, false));
        expect(monthlyLimitWith(on(orgPlan), key, { plansOn: false, watchOn: true }), `${orgPlan} ${key}`).toEqual(beforeWatchLimits(on(orgPlan), key, false));
        vi.stubEnv("PLANS_ENABLED", "true");
        expect(monthlyLimitWith(on(orgPlan), key, { watchOn: false }), `${orgPlan} ${key}`).toEqual(beforeWatchLimits(on(orgPlan), key, true));
      }
    }
  });

  it("with the switch on, caps competitor articles at the plan's reads, and leaves every other cap as it was", () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "competitor_articles=300");
    expect(monthlyLimitOf(on("free"), "competitor_articles")).toEqual({ limit: 10, from: "plan" });
    expect(monthlyLimitOf(on("pro"), "competitor_articles")).toEqual({ limit: 20, from: "plan" });
    expect(monthlyLimitOf(on("ultra"), "competitor_articles")).toEqual({ limit: 80, from: "plan" });
    expect(monthlyLimit(on("ultra"), "competitor_articles")).toBe(80);
    // No plan limit: this copy's cap, then the default, as before.
    expect(monthlyLimitOf(on("enterprise"), "competitor_articles")).toEqual({ limit: 300, from: "copy" });
    expect(monthlyLimitOf(on("self_hosted"), "competitor_articles")).toEqual({ limit: 300, from: "copy" });
    expect(monthlyLimitOf(on(undefined), "competitor_articles")).toEqual({ limit: 300, from: "copy" });
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    expect(monthlyLimitOf(on("enterprise"), "competitor_articles")).toEqual({ limit: DEFAULT_MONTHLY_LIMITS.competitor_articles, from: "default" });
    for (const orgPlan of PLAN_COPIES) {
      for (const key of ALL_KEYS.filter((k) => k !== "competitor_articles" && k !== "publisher_articles")) {
        expect(monthlyLimitOf(on(orgPlan), key), `${orgPlan} ${key}`).toEqual(beforeWatchLimits(on(orgPlan), key, true));
      }
    }
    expect(WATCH_READS).toEqual({ competitor_articles: "competitors", publisher_articles: "publishers" });
  });

  it("caps publisher articles at the plan's publisher reads with the switch on, and at 80 by default off", () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    for (const orgPlan of PLAN_COPIES) expect(monthlyLimitOf(on(orgPlan), "publisher_articles"), String(orgPlan)).toEqual({ limit: 80, from: "default" });
    expect(DEFAULT_MONTHLY_LIMITS.publisher_articles).toBe(80);
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(monthlyLimitOf(on("free"), "publisher_articles")).toEqual({ limit: 10, from: "plan" });
    expect(monthlyLimitOf(on("pro"), "publisher_articles")).toEqual({ limit: 20, from: "plan" });
    expect(monthlyLimitOf(on("ultra"), "publisher_articles")).toEqual({ limit: 80, from: "plan" });
    expect(monthlyLimitOf(on("enterprise"), "publisher_articles")).toEqual({ limit: 80, from: "default" });
    // The brand's own cap and the copy's setting come where they always do; the two lists' caps never mix.
    expect(monthlyLimitOf(on("free", { publisher_articles: 3, competitor_articles: 50 }), "publisher_articles")).toEqual({ limit: 3, from: "brand" });
    expect(monthlyLimitOf(on("free", { publisher_articles: 3 }), "competitor_articles")).toEqual({ limit: 10, from: "plan" });
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "publisher_articles=40");
    expect(monthlyLimitOf(on("self_hosted"), "publisher_articles")).toEqual({ limit: 40, from: "copy" });
    expect(monthlyLimitOf(on(undefined), "competitor_articles")).toEqual({ limit: DEFAULT_MONTHLY_LIMITS.competitor_articles, from: "default" });
  });

  it("lets the brand's own cap win over the plan's reads, a cap of 0 included", () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(monthlyLimitOf(on("free", { competitor_articles: 150 }), "competitor_articles")).toEqual({ limit: 150, from: "brand" });
    expect(monthlyLimitOf(on("ultra", { competitor_articles: 0 }), "competitor_articles")).toEqual({ limit: 0, from: "brand" });
  });

  it("reads the plan's reads from the brand record, and the copy's cap when the read fails", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    expect(await brandMonthlyLimit({ tenantId: "ten_A" }, "competitor_articles", async () => on("pro") as Tenant)).toBe(20);
    expect(await brandMonthlyLimit({ tenantId: "ten_A" }, "competitor_articles", async () => Promise.reject(new Error("down")))).toBe(200);
  });

  it("works out which layers are on from the options, a bare boolean being plans", () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(limitLayers()).toEqual({ plansOn: true, watchOn: true });
    expect(limitLayers(false)).toEqual({ plansOn: false, watchOn: false });
    expect(limitLayers(true)).toEqual({ plansOn: true, watchOn: true });
    expect(limitLayers({ watchOn: false })).toEqual({ plansOn: true, watchOn: false });
    expect(limitLayers({ plansOn: false, watchOn: true })).toEqual({ plansOn: false, watchOn: false });
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    expect(limitLayers(true)).toEqual({ plansOn: true, watchOn: false });
    vi.stubEnv("PLANS_ENABLED", "");
    expect(limitLayers()).toEqual({ plansOn: false, watchOn: false });
  });
});

describe("competitors watched", () => {
  afterEach(() => vi.unstubAllEnvs());

  const on = (orgPlan: unknown, featureLimits?: Record<string, number>) => ({ orgPlan, featureLimits }) as Pick<Tenant, "featureLimits" | "orgPlan">;

  it("is the most any brand may watch for every plan while the switch is off", () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    for (const orgPlan of [...PLANS.map((p) => p.id), undefined, "platinum"]) {
      expect(watchedLimit(on(orgPlan), "competitors"), String(orgPlan)).toEqual({ limit: 10, from: "default" });
    }
    expect(watchedLimit(null, "competitors")).toEqual({ limit: 10, from: "default" });
    expect(MAX_WATCHED.competitors).toBe(10);
  });

  it("follows the plan with the switch on, and needs plans", () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(watchedLimit(on("free"), "competitors")).toEqual({ limit: 1, from: "plan" });
    expect(watchedLimit(on("pro"), "competitors")).toEqual({ limit: 3, from: "plan" });
    expect(watchedLimit(on("ultra"), "competitors")).toEqual({ limit: 10, from: "plan" });
    expect(watchedLimit(on("self_hosted"), "competitors")).toEqual({ limit: 10, from: "default" });
    expect(watchedLimit(on("enterprise"), "competitors")).toEqual({ limit: 10, from: "default" });
    expect(watchedLimit(on(undefined), "competitors")).toEqual({ limit: 10, from: "default" });
    // Publishers are defined for the later piece: their numbers are there, nothing enforces them yet.
    expect(watchedLimit(on("pro"), "publishers")).toEqual({ limit: 2, from: "plan" });
    vi.stubEnv("PLANS_ENABLED", "false");
    expect(watchedLimit(on("free"), "competitors")).toEqual({ limit: 10, from: "default" });
    expect(watchedLimit(on("free"), "competitors", { plansOn: false, watchOn: true })).toEqual({ limit: 10, from: "default" });
    expect(watchedLimit(on("free"), "competitors", { plansOn: true, watchOn: true })).toEqual({ limit: 1, from: "plan" });
  });

  it("lets the brand's own number win, switch on or off, never above 10", () => {
    for (const watch of ["", "true"]) {
      vi.stubEnv("PLANS_ENABLED", "true");
      vi.stubEnv("WATCH_LIMITS_ENABLED", watch);
      expect(watchedLimit(on("free", { competitors_watched: 5 }), "competitors"), watch).toEqual({ limit: 5, from: "brand" });
      expect(watchedLimit(on("ultra", { competitors_watched: 2 }), "competitors"), watch).toEqual({ limit: 2, from: "brand" });
      expect(watchedLimit(on("pro", { competitors_watched: 25 }), "competitors"), watch).toEqual({ limit: 10, from: "brand" });
      expect(watchedLimit(on("pro", { competitors_watched: 0 }), "competitors"), watch).toEqual({ limit: 0, from: "brand" });
      // Another list's number, or a broken one, counts for nothing.
      expect(watchedLimit(on(undefined, { publishers_watched: 1, competitor_articles: 3 }), "competitors"), watch).toEqual({ limit: 10, from: "default" });
      expect(watchedLimit(on(undefined, { competitors_watched: 2.5 }), "competitors").from, watch).toBe("default");
      expect(watchedLimit(on(undefined, { competitors_watched: -1 }), "competitors").from, watch).toBe("default");
    }
  });

  it("reads the brand record, and answers as for no record when the read fails", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(await brandWatchedLimit({ tenantId: "ten_A" }, "competitors", async () => on("pro") as Tenant)).toEqual({ limit: 3, from: "plan" });
    expect(await brandWatchedLimit({ tenantId: "ten_A" }, "competitors", async () => Promise.reject(new Error("down")))).toEqual({ limit: 10, from: "default" });
  });

  it("reads --limit for the watched keys in the grant script, from 0 to 10", () => {
    expect(isWatchedKey("competitors_watched")).toBe(true);
    expect(isWatchedKey("publishers_watched")).toBe(true);
    expect(isWatchedKey("competitors")).toBe(false);
    expect(isCapKey("competitors_watched")).toBe(false);
    expect(watchListOf("competitors_watched")).toBe("competitors");
    expect(watchListOf("publishers_watched")).toBe("publishers");
    expect(parseWatchedLimitArg("5", "competitors")).toBe(5);
    expect(parseWatchedLimitArg(" 0 ", "competitors")).toBe(0);
    expect(parseWatchedLimitArg("10", "competitors")).toBe(10);
    expect(parseWatchedLimitArg("Default", "competitors")).toBeNull();
    expect(parseWatchedLimitArg("11", "competitors")).toBe("invalid");
    expect(parseWatchedLimitArg("-1", "competitors")).toBe("invalid");
    expect(parseWatchedLimitArg("2.5", "competitors")).toBe("invalid");
    expect(parseWatchedLimitArg("", "publishers")).toBe("invalid");
  });
});
