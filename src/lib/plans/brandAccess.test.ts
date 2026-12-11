import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import {
  brandCanUse,
  CREDIT_CHECKED_FEATURES,
  FEATURE_NEEDS,
  FEATURE_SWITCHES,
  featureOfSwitch,
  featuresOfSwitch,
  grantedOnlyFeatures,
  heldBackHere,
  mayReachWith,
  METERED_FEATURES,
  tenantMayUse,
  TWO_FEATURE_SWITCHES,
} from "./brandAccess";
import { INCLUDED_IN_EVERY_PLAN } from "./catalog";

const ctx = { tenantId: "ten_test" };

describe("brand access", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("lets every brand use every feature when nothing is kept for granted brands", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    const load = vi.fn();
    expect(await brandCanUse(ctx, "edit_vizzy_learning", load)).toBe(true);
    expect(load).not.toHaveBeenCalled();
  });

  it("reads the list with spaces and empty entries", () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", " edit_vizzy_learning, ,edit_vizzy ");
    expect([...grantedOnlyFeatures()].sort()).toEqual(["edit_vizzy", "edit_vizzy_learning"]);
  });

  it("keeps a listed feature for brands granted it", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "edit_vizzy_learning");
    const granted = vi.fn(async () => ({ grantedFeatures: ["edit_vizzy_learning"] }) as never);
    const notGranted = vi.fn(async () => ({ grantedFeatures: ["something_else"] }) as never);
    expect(await brandCanUse(ctx, "edit_vizzy_learning", granted)).toBe(true);
    expect(await brandCanUse(ctx, "edit_vizzy_learning", notGranted)).toBe(false);
    expect(granted).toHaveBeenCalledWith("ten_test");
  });

  it("leaves a feature that isn't listed open while another is kept", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "edit_vizzy_learning");
    const load = vi.fn(async () => null);
    expect(await brandCanUse(ctx, "edit_vizzy", load)).toBe(true);
    expect(load).not.toHaveBeenCalled();
  });

  it("says no when the brand can't be read or has no grants", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "edit_vizzy");
    expect(await brandCanUse(ctx, "edit_vizzy", async () => Promise.reject(new Error("down")))).toBe(false);
    expect(tenantMayUse(null, "edit_vizzy")).toBe(false);
    expect(tenantMayUse({}, "edit_vizzy")).toBe(false);
  });
});

describe("brand access with plans off", () => {
  afterEach(() => vi.unstubAllEnvs());

  /** Exactly the answer before plans: held back features need a grant, the rest are open. */
  const today = (granted: boolean, heldBack: boolean) => !heldBack || granted;

  it("gives exactly today's answers, whatever plan copy a brand carries", async () => {
    vi.stubEnv("PLANS_ENABLED", "false");
    for (const feature of METERED_FEATURES) {
      for (const granted of [false, true]) {
        for (const heldBack of [false, true]) {
          vi.stubEnv("GRANTED_ONLY_FEATURES", heldBack ? feature : "");
          for (const orgPlan of [undefined, "free", "platinum"] as const) {
            const tenant = { grantedFeatures: granted ? [feature] : [], orgPlan } as Pick<Tenant, "grantedFeatures" | "orgPlan">;
            const want = today(granted, heldBack);
            expect(tenantMayUse(tenant, feature), `${feature} granted=${granted} held=${heldBack} plan=${orgPlan}`).toBe(want);
            const load = vi.fn(async () => tenant as Tenant);
            expect(await brandCanUse(ctx, feature, load)).toBe(want);
            if (!heldBack) expect(load).not.toHaveBeenCalled();
          }
        }
      }
    }
  });
});

describe("brand access with plans on", () => {
  beforeEach(() => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  const on = (orgPlan: unknown, grantedFeatures: string[] = []) => ({ orgPlan, grantedFeatures }) as Pick<Tenant, "grantedFeatures" | "orgPlan">;

  it("follows the plan: included is yes, left out is no", async () => {
    expect(tenantMayUse(on("ultra"), "competitors")).toBe(true);
    expect(tenantMayUse(on("pro"), "competitors")).toBe(false);
    expect(tenantMayUse(on("pro"), "brand_search")).toBe(true);
    expect(tenantMayUse(on("pro"), "article_autopilot")).toBe(false);
    expect(tenantMayUse(on("ultra"), "article_autopilot")).toBe(true);
    expect(tenantMayUse(on("free"), "edit_vizzy")).toBe(false);
    expect(tenantMayUse(on("self_hosted"), "next_up")).toBe(true);
    expect(await brandCanUse(ctx, "next_up", async () => on("pro") as Tenant)).toBe(false);
    expect(await brandCanUse(ctx, "next_up", async () => on("ultra") as Tenant)).toBe(true);
  });

  it("lets a brand's own grant add a feature its plan lacks", async () => {
    expect(tenantMayUse(on("free", ["competitors"]), "competitors")).toBe(true);
    expect(await brandCanUse(ctx, "competitors", async () => on("free", ["competitors"]) as Tenant)).toBe(true);
  });

  it("still holds back a GRANTED_ONLY feature the plan includes, unless the brand is granted it", () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "edit_vizzy_learning");
    expect(tenantMayUse(on("ultra"), "edit_vizzy_learning")).toBe(false);
    expect(tenantMayUse(on("ultra", ["edit_vizzy_learning"]), "edit_vizzy_learning")).toBe(true);
    expect(tenantMayUse(on("free", ["edit_vizzy_learning"]), "edit_vizzy_learning")).toBe(true);
  });

  it("is open with no plan copy or an unknown plan", () => {
    expect(tenantMayUse(on(undefined), "competitors")).toBe(true);
    expect(tenantMayUse(on("platinum"), "competitors")).toBe(true);
    expect(tenantMayUse({}, "next_up")).toBe(true);
    expect(tenantMayUse(null, "next_up")).toBe(true);
  });

  it("reads the brand unless every plan includes the feature", async () => {
    const load = vi.fn(async () => on("ultra") as Tenant);
    for (const feature of METERED_FEATURES) {
      load.mockClear();
      await brandCanUse(ctx, feature, load);
      expect(load.mock.calls.length, feature).toBe(INCLUDED_IN_EVERY_PLAN.includes(feature) ? 0 : 1);
    }
  });

  it("reaches the autopilot only with the Next up it needs, and leaves the autopilot's own check alone", () => {
    expect(FEATURE_NEEDS).toEqual({ article_autopilot: "next_up", publisher_articles: "publishers", room_chat: "raise_kit" });
    // No plan has the autopilot without Next up, but a brand's own grant can give it alone.
    expect(tenantMayUse(on("pro", ["article_autopilot"]), "article_autopilot")).toBe(true);
    expect(mayReachWith(on("pro", ["article_autopilot"]), "article_autopilot", true)).toBe(false);
    expect(mayReachWith(on("pro", ["article_autopilot", "next_up"]), "article_autopilot", true)).toBe(true);
    expect(mayReachWith(on("pro", ["next_up"]), "article_autopilot", true)).toBe(false);
    expect(mayReachWith(on("ultra"), "article_autopilot", true)).toBe(true);
    expect(mayReachWith(on("free", ["article_autopilot"]), "article_autopilot", true)).toBe(false);
    expect(mayReachWith(on("pro"), "article_autopilot", false)).toBe(true);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "next_up");
    expect(mayReachWith(on("ultra"), "article_autopilot", true)).toBe(false);
    expect(mayReachWith(on("ultra", ["next_up"]), "article_autopilot", true)).toBe(true);
  });

  it("reaches Publisher articles only with the Publishers they read from", () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publishers,publisher_articles");
    expect(mayReachWith(on("ultra", ["publisher_articles"]), "publisher_articles", true)).toBe(false);
    expect(mayReachWith(on("ultra", ["publishers", "publisher_articles"]), "publisher_articles", true)).toBe(true);
    expect(mayReachWith(on("ultra", ["publishers"]), "publisher_articles", true)).toBe(false);
  });

  it("answers a failed read as no for a held back feature and yes otherwise", async () => {
    const down = async () => Promise.reject(new Error("down"));
    expect(await brandCanUse(ctx, "competitors", down)).toBe(true);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitors");
    expect(await brandCanUse(ctx, "competitors", down)).toBe(false);
  });
});

describe("the four costly paths checked with AI credits (decision 34)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const brandOn = (plan: string) => vi.fn(async () => ({ orgPlan: plan, grantedFeatures: [] }) as unknown as Tenant);
  const plansOn = () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
  };

  it("leaves all four to every Free and Pro brand while AI_CREDITS_ENABLED is off, plans on, with no read", async () => {
    plansOn();
    const { brandCanUseCostly, CREDIT_CHECKED_FEATURES, meteredFeaturesInForce } = await import("./brandAccess");
    for (const plan of ["free", "pro"]) {
      const load = brandOn(plan);
      for (const f of CREDIT_CHECKED_FEATURES) expect(await brandCanUseCostly(ctx, f, load), `${plan} ${f}`).toBe(true);
      expect(load).not.toHaveBeenCalled();
    }
    // Plan and usage and the dry runs don't list them either.
    expect(meteredFeaturesInForce()).not.toContain("company_lookup");
    // Even a copy that keeps one for granted brands: off, nobody loses it.
    vi.stubEnv("GRANTED_ONLY_FEATURES", "waitlist_voice");
    expect(await brandCanUseCostly(ctx, "waitlist_voice", brandOn("free"))).toBe(true);
  });

  it("follows the plan with AI credits on: Free keeps the voice chat and AI lines, Pro and up keep all four", async () => {
    plansOn();
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    const { brandCanUseCostly, meteredFeaturesInForce } = await import("./brandAccess");
    expect(meteredFeaturesInForce()).toEqual(expect.arrayContaining(["company_lookup", "lifecycle_ai_lines", "repo_rerun", "waitlist_voice"]));
    const free = brandOn("free");
    expect(await brandCanUseCostly(ctx, "waitlist_voice", free)).toBe(true);
    expect(await brandCanUseCostly(ctx, "lifecycle_ai_lines", free)).toBe(true);
    expect(await brandCanUseCostly(ctx, "company_lookup", free)).toBe(false);
    expect(await brandCanUseCostly(ctx, "repo_rerun", free)).toBe(false);
    for (const plan of ["pro", "ultra", "enterprise", "self_hosted"]) {
      for (const f of ["company_lookup", "lifecycle_ai_lines", "repo_rerun", "waitlist_voice"] as const) expect(await brandCanUseCostly(ctx, f, brandOn(plan)), `${plan} ${f}`).toBe(true);
    }
    // A grant adds one the plan leaves out, and GRANTED_ONLY_FEATURES holds one back.
    expect(await brandCanUseCostly(ctx, "company_lookup", vi.fn(async () => ({ orgPlan: "free", grantedFeatures: ["company_lookup"] }) as unknown as Tenant))).toBe(true);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "waitlist_voice");
    expect(await brandCanUseCostly(ctx, "waitlist_voice", brandOn("ultra"))).toBe(false);
  });
});

describe("brand access with the watch limits (WATCH_LIMITS_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  const on = (orgPlan: unknown, grantedFeatures: string[] = []) => ({ orgPlan, grantedFeatures }) as Pick<Tenant, "grantedFeatures" | "orgPlan">;

  it("lets Free and Pro use Competitors and their articles, and nothing more", async () => {
    for (const plan of ["free", "pro"]) {
      expect(tenantMayUse(on(plan), "competitors"), plan).toBe(true);
      expect(tenantMayUse(on(plan), "competitor_articles"), plan).toBe(true);
      expect(tenantMayUse(on(plan), "competitor_finder"), plan).toBe(false);
      expect(tenantMayUse(on(plan), "next_up"), plan).toBe(false);
      expect(await brandCanUse(ctx, "competitors", async () => on(plan) as Tenant), plan).toBe(true);
    }
    expect(tenantMayUse(on("ultra"), "competitors")).toBe(true);
    expect(tenantMayUse(on("enterprise"), "competitors")).toBe(true);
  });

  it("needs plans: with plans off every brand gets exactly today's answers, the switch on", () => {
    vi.stubEnv("PLANS_ENABLED", "false");
    for (const feature of METERED_FEATURES) {
      for (const heldBack of [false, true]) {
        vi.stubEnv("GRANTED_ONLY_FEATURES", heldBack ? feature : "");
        for (const orgPlan of [undefined, "free", "pro", "platinum"]) {
          for (const granted of [false, true]) {
            expect(tenantMayUse(on(orgPlan, granted ? [feature] : []), feature), `${feature} ${orgPlan} held=${heldBack} granted=${granted}`).toBe(!heldBack || granted);
          }
        }
      }
    }
  });

  it("changes nothing with the switch off, or with plans off", async () => {
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    expect(tenantMayUse(on("pro"), "competitors")).toBe(false);
    expect(tenantMayUse(on("free"), "competitor_articles")).toBe(false);
    expect(await brandCanUse(ctx, "competitors", async () => on("free") as Tenant)).toBe(false);
    // Passing it explicitly works the same way.
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(mayReachWith(on("pro"), "competitors", true, false)).toBe(false);
    expect(mayReachWith(on("pro"), "competitors", true, true)).toBe(true);
    // Plans off: every brand may use it, as before plans.
    vi.stubEnv("PLANS_ENABLED", "false");
    expect(tenantMayUse(on("free"), "competitor_finder")).toBe(true);
    expect(mayReachWith(on("free"), "competitor_finder", false, true)).toBe(true);
  });

  it("still lets GRANTED_ONLY_FEATURES decide first: only a grant counts", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitors");
    expect(tenantMayUse(on("free"), "competitors")).toBe(false);
    expect(tenantMayUse(on("ultra"), "competitors")).toBe(false);
    expect(tenantMayUse(on("pro", ["competitors"]), "competitors")).toBe(true);
    expect(await brandCanUse(ctx, "competitors", async () => on("free") as Tenant)).toBe(false);
    expect(await brandCanUse(ctx, "competitors", async () => on("free", ["competitors"]) as Tenant)).toBe(true);
    // Articles aren't held back here, so the plan's watch block opens them.
    expect(tenantMayUse(on("free"), "competitor_articles")).toBe(true);
  });
});

describe("the switches each metered feature sits behind (Work's delivery line, ADR-0038)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const listed = new Set([...readFileSync(join(process.cwd(), "apphosting.yaml"), "utf8").matchAll(/- variable: ([A-Z0-9_]+)/g)].map((m) => m[1]!));

  it("names at least one switch for every metered feature but the four checked with AI credits, each one apphosting.yaml lists", () => {
    const withSwitches = METERED_FEATURES.filter((f) => !(CREDIT_CHECKED_FEATURES as readonly string[]).includes(f));
    expect(Object.keys(FEATURE_SWITCHES).sort()).toEqual([...withSwitches].sort());
    for (const [feature, names] of Object.entries(FEATURE_SWITCHES)) {
      expect(names.length, feature).toBeGreaterThan(0);
      for (const n of names) expect(listed.has(n), `${feature}: ${n}`).toBe(true);
    }
  });

  it("finds a switch's feature, and none for a switch no metered feature sits behind", () => {
    expect(featureOfSwitch("COMPETITORS_ENABLED")).toBe("competitors");
    expect(featureOfSwitch("NEXT_PUBLIC_COMPETITORS_ENABLED")).toBe("competitors");
    // Each browser copy is listed with its feature: the Search panel and card find nothing without brand_search.
    expect(featureOfSwitch("NEXT_PUBLIC_SEARCH_ENABLED")).toBe("brand_search");
    expect(featureOfSwitch("RAISE_KIT_ENABLED")).toBe("raise_kit");
    expect(featureOfSwitch("PUBLISHER_ARTICLES_ENABLED")).toBe("publisher_articles");
    expect(featureOfSwitch("WORK_DELIVERY_ENABLED")).toBeNull();
    expect(featureOfSwitch("GEMINI_API_KEY")).toBeNull();
  });

  it("finds the feature for a switch that turns on part of it, checked per brand by that feature", () => {
    // Suggested publishers check publishers, planning from competitors' articles and what they cover
    // check competitor_articles, pages in other languages check translations, and Vizzy's competitor
    // tools check competitors.
    expect(featureOfSwitch("PUBLISHER_SUGGEST_ENABLED")).toBe("publishers");
    expect(featureOfSwitch("COMPETITOR_ARTICLES_PLANNING_ENABLED")).toBe("competitor_articles");
    expect(featureOfSwitch("COMPETITOR_COVERAGE_ENABLED")).toBe("competitor_articles");
    expect(featureOfSwitch("PAGE_LANGUAGES_ENABLED")).toBe("translations");
    expect(featureOfSwitch("COMPETITORS_CHAT_ENABLED")).toBe("competitors");
    // Vizzy's brand search checks brand_search, Google lookups next_up, and Edit mode learning
    // that follows Vizzy edit_vizzy.
    expect(featureOfSwitch("VIZZY_SEARCH_ENABLED")).toBe("brand_search");
    expect(featureOfSwitch("SIGNALS_DATAFORSEO_ENABLED")).toBe("next_up");
    expect(featureOfSwitch("EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED")).toBe("edit_vizzy");
    // Parts that run only inside their feature: Vizzy's article review starts a refresh, Vizzy's
    // deck drafting lives in Raise kit decks, Stop repeats, Keep up and the content plan's picks
    // live in Next up, reranking in brand search, themes in voice chat summaries, and session
    // names, status and transcripts in sessions only keys that write back record.
    const parts: Array<[string, string]> = [
      ["BLOG_REFRESH_CHAT_ENABLED", "article_refresh"],
      ["VIZZY_RAISE_ENABLED", "raise_kit"],
      ["NEXT_UP_REPEATS_ENABLED", "next_up"],
      ["NEXT_UP_KEEP_UP_ENABLED", "next_up"],
      ["CONTENT_STRATEGY_NEXT_UP_ENABLED", "next_up"],
      ["SEARCH_RERANK_ENABLED", "brand_search"],
      ["VOICE_INSIGHTS_THEMES_ENABLED", "voice_insights"],
      ["WORK_SESSION_TITLES_ENABLED", "work_keys_write"],
      ["WORK_SESSION_STATUS_ENABLED", "work_keys_write"],
      ["WORK_TRANSCRIPTS_ENABLED", "work_keys_write"],
    ];
    for (const [name, feature] of parts) expect(featureOfSwitch(name), name).toBe(feature);
    // Real numbers reach every brand through Vizzy's get_raise_evidence, which never asks for raise_kit.
    expect(featureOfSwitch("RAISE_NUMBERS_ENABLED")).toBeNull();
    vi.stubEnv("PLANS_ENABLED", "");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publishers");
    expect(heldBackHere(featureOfSwitch("PUBLISHER_SUGGEST_ENABLED")!)).toBe(true);
  });

  it("lists each switch under one feature only", () => {
    const all = Object.values(FEATURE_SWITCHES).flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it("finds both features for a part that checks two, each switch one apphosting.yaml lists and no other list names", () => {
    expect(featuresOfSwitch("REFRESH_THEIR_POINTS_ENABLED")).toEqual(["article_refresh", "competitor_articles"]);
    expect(featuresOfSwitch("STRATEGY_CHECK_ENABLED")).toEqual(["competitors", "competitor_articles"]);
    // Voice chats in search: summed up only for brands with voice_insights, then indexed and found
    // only for brands with brand_search.
    expect(featureOfSwitch("SEARCH_KIND_VOICE_CHAT_ENABLED")).toBeNull();
    expect(featuresOfSwitch("SEARCH_KIND_VOICE_CHAT_ENABLED")).toEqual(["voice_insights", "brand_search"]);
    expect(featuresOfSwitch("COMPETITORS_ENABLED")).toEqual(["competitors"]);
    expect(featuresOfSwitch("WORK_DELIVERY_ENABLED")).toEqual([]);
    const single = new Set(Object.values(FEATURE_SWITCHES).flat());
    for (const [name, features] of Object.entries(TWO_FEATURE_SWITCHES)) {
      expect(listed.has(name), name).toBe(true);
      expect(single.has(name), name).toBe(false);
      expect(new Set(features).size, name).toBe(2);
      for (const f of features) expect(METERED_FEATURES, `${name}: ${f}`).toContain(f);
    }
  });

  it("holds a feature back here when what it needs is held back, as brands reach it", () => {
    vi.stubEnv("PLANS_ENABLED", "");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publishers,next_up");
    expect(heldBackHere("publisher_articles")).toBe(true);
    expect(heldBackHere("article_autopilot")).toBe(true);
    // A plain brand can't reach either, so a switch for them is on only for brands that have them.
    expect(mayReachWith({}, "publisher_articles", false)).toBe(false);
    expect(mayReachWith({}, "article_autopilot", false)).toBe(false);
    for (const f of METERED_FEATURES) {
      const needs = FEATURE_NEEDS[f];
      if (!needs) continue;
      vi.stubEnv("GRANTED_ONLY_FEATURES", needs);
      expect(heldBackHere(f), f).toBe(true);
      vi.stubEnv("GRANTED_ONLY_FEATURES", "");
      expect(heldBackHere(f), f).toBe(false);
    }
  });

  it("holds competitors' articles back with competitors, leaving Plan and usage as they were", () => {
    vi.stubEnv("PLANS_ENABLED", "");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitors");
    expect(heldBackHere("competitor_articles")).toBe(true);
    // Brands read their articles only with competitors too; what Plan and usage reports stays.
    expect(FEATURE_NEEDS.competitor_articles).toBeUndefined();
    expect(mayReachWith({}, "competitor_articles", false)).toBe(true);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitor_articles");
    expect(heldBackHere("competitors")).toBe(false);
  });

  it("holds a feature back here when GRANTED_ONLY_FEATURES names it, or plans are on and not every plan has it", () => {
    vi.stubEnv("PLANS_ENABLED", "");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    for (const f of METERED_FEATURES) expect(heldBackHere(f), f).toBe(false);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "raise_kit");
    expect(heldBackHere("raise_kit")).toBe(true);
    expect(heldBackHere("competitors")).toBe(false);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    vi.stubEnv("PLANS_ENABLED", "true");
    for (const f of METERED_FEATURES) expect(heldBackHere(f), f).toBe(!INCLUDED_IN_EVERY_PLAN.includes(f));
  });
});
