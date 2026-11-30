import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { METERED_FEATURES } from "./brandAccess";
import { DEFAULT_MONTHLY_LIMITS } from "./limits";
import { EXCLUDED_EFFECT, accessChangeLines, accessChanges, guardChanges, previewSettingsLines } from "./preview";
import { withPlanCaps } from "./testing/planCaps";

type Fields = Pick<Tenant, "grantedFeatures" | "featureLimits" | "orgPlan">;
const brand = (over: Partial<Fields> = {}): Fields => ({ grantedFeatures: [], ...over });

describe("plan change previews", () => {
  beforeEach(() => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    // Previews always work with plans on, whatever the switch says.
    vi.stubEnv("PLANS_ENABLED", "false");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("lists what a brand with no plan loses on Free, with what each hides", () => {
    const c = accessChanges(brand(), "free");
    const lost = c.features.filter((f) => f.before && !f.after).map((f) => f.feature);
    expect(lost).toEqual(expect.arrayContaining(["next_up", "competitors"]));
    // Every metered feature but Talk with Vizzy by voice, which every plan includes, and the four
    // checked with AI credits, which no plan takes while those are off.
    const checked = ["company_lookup", "lifecycle_ai_lines", "repo_learn", "waitlist_voice"];
    expect(lost.sort()).toEqual(METERED_FEATURES.filter((f) => f !== "onboarding_voice" && !checked.includes(f)).sort());
    // With AI credits on, Free also leaves out company lookups and learning an app again.
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    const withCredits = accessChanges(brand(), "free").features.filter((f) => f.before && !f.after).map((f) => f.feature);
    expect(withCredits).toEqual(expect.arrayContaining(["company_lookup", "repo_learn"]));
    expect(withCredits).not.toContain("waitlist_voice");
    expect(accessChanges(brand(), "free").features.find((f) => f.feature === "repo_learn")?.hidden).toBe(EXCLUDED_EFFECT.repo_learn);
    vi.stubEnv("AI_CREDITS_ENABLED", "false");
    expect(c.features.find((f) => f.feature === "competitors")?.hidden).toBe(EXCLUDED_EFFECT.competitors);
    expect(c.features.find((f) => f.feature === "next_up")?.hidden).toBe(EXCLUDED_EFFECT.next_up);
    expect(c.narrower).toBe(true);
    expect(c.wider).toBe(false);
  });

  it("changes nothing for a brand with no plan moved to Ultra", () => {
    const c = accessChanges(brand(), "ultra");
    expect(c).toEqual({ features: [], caps: [], narrower: false, wider: false });
    expect(accessChangeLines(c)).toEqual([]);
  });

  it("changes nothing with the copy's caps set, or own grants and caps, moved to Ultra", () => {
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "next_up=40,article_autopilot=20");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "edit_vizzy_learning");
    const c = accessChanges(brand({ grantedFeatures: ["edit_vizzy_learning"], featureLimits: { article_autopilot: 45 } }), "ultra");
    expect(c.narrower).toBe(false);
    expect(c.wider).toBe(false);
  });

  it("lists what Pro to Ultra gains as wider, the autopilot with the Next up it needs", () => {
    const c = accessChanges(brand({ orgPlan: "pro" }), "ultra");
    expect(c.features.filter((f) => f.after).map((f) => f.feature).sort()).toEqual(["article_autopilot", "article_refresh", "competitor_articles", "competitor_finder", "competitors", "edit_vizzy_learning", "next_up", "raise_kit", "translations"]);
    expect(c.features.every((f) => !f.before && f.hidden === undefined)).toBe(true);
    // Pro caps web searches for research; Ultra sets no caps, so this copy's applies.
    expect(c.caps).toEqual([{ feature: "web_searches", before: 1500, after: DEFAULT_MONTHLY_LIMITS.web_searches, beforeFrom: "plan", afterFrom: "default" }]);
    expect(c.wider).toBe(true);
    expect(c.narrower).toBe(false);
    const lines = accessChangeLines(c);
    expect(lines).toContain("gains Next up (next_up)");
    expect(lines).toContain("gains Article autopilot (article_autopilot)");
    // Only web searches change cap: no feature's does.
    expect(lines.filter((l) => / cap /.test(l))).toEqual([`web_searches cap raised from 1500 to ${DEFAULT_MONTHLY_LIMITS.web_searches} a month (from the default)`]);
  });

  it("lists what Ultra to Pro loses, the autopilot with what it keeps, never as a lower cap", () => {
    const c = accessChanges(brand({ orgPlan: "ultra" }), "pro");
    expect(c.features.filter((f) => f.before && !f.after).map((f) => f.feature).sort()).toEqual(["article_autopilot", "article_refresh", "competitor_articles", "competitor_finder", "competitors", "edit_vizzy_learning", "next_up", "raise_kit", "translations"]);
    expect(c.features.find((f) => f.feature === "article_autopilot")?.hidden).toBe(EXCLUDED_EFFECT.article_autopilot);
    // Web searches drop to Pro's cap; no feature's cap is listed.
    expect(c.caps.map((x) => x.feature)).toEqual(["web_searches"]);
    expect(c.narrower).toBe(true);
    expect(c.wider).toBe(false);
    const lines = accessChangeLines(c);
    expect(lines).toContain(`loses Article autopilot (article_autopilot): ${EXCLUDED_EFFECT.article_autopilot}`);
    expect(lines.join("\n")).not.toMatch(/article_autopilot cap/);
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("lists a granted autopilot as lost with Next up, never as a lower cap", () => {
    // A brand's own grant can give the autopilot without Next up, which Pro lacks.
    const c = accessChanges(brand({ orgPlan: "ultra", grantedFeatures: ["article_autopilot"] }), "pro");
    const autopilot = c.features.find((f) => f.feature === "article_autopilot");
    expect(autopilot).toEqual({ feature: "article_autopilot", before: true, after: false, hidden: "It needs Next up (next_up), which is lost too." });
    expect(c.caps.map((x) => x.feature)).toEqual(["web_searches"]);
    const lines = accessChangeLines(c);
    expect(lines).toContain("loses Article autopilot (article_autopilot): It needs Next up (next_up), which is lost too.");
    expect(lines.join("\n")).not.toMatch(/article_autopilot cap/);
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  // No plan sets a cap today, so the cap lines are tested with one set on Ultra for the test.
  it("lists a raised cap as wider", async () => {
    await withPlanCaps("ultra", { article_autopilot: 4 }, () => {
      const c = accessChanges(brand({ orgPlan: "ultra" }), "enterprise");
      expect(c.features).toEqual([]);
      expect(c.caps).toEqual([{ feature: "article_autopilot", before: 4, after: DEFAULT_MONTHLY_LIMITS.article_autopilot, beforeFrom: "plan", afterFrom: "default" }]);
      expect(c.wider).toBe(true);
      expect(c.narrower).toBe(false);
      expect(accessChangeLines(c)).toEqual(["article_autopilot cap raised from 4 to 8 a month (from the default)"]);
    });
  });

  it("lists a cap that drops from the copy's setting to a lower plan cap as narrower", async () => {
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "article_autopilot=10");
    await withPlanCaps("ultra", { article_autopilot: 4 }, () => {
      const c = accessChanges(brand({ orgPlan: "enterprise" }), "ultra");
      expect(c.features).toEqual([]);
      expect(c.caps).toEqual([{ feature: "article_autopilot", before: 10, after: 4, beforeFrom: "copy", afterFrom: "plan" }]);
      expect(c.narrower).toBe(true);
      expect(c.wider).toBe(false);
      expect(accessChangeLines(c)).toEqual(["article_autopilot cap lowered from 10 to 4 a month (from the plan's cap)"]);
    });
  });

  it("keeps a granted feature and a brand's own cap whatever the plan", async () => {
    const granted = brand({ grantedFeatures: ["competitors", "next_up", "article_autopilot"], featureLimits: { article_autopilot: 2 } });
    await withPlanCaps("pro", { article_autopilot: 4 }, () => {
      const c = accessChanges(granted, "pro");
      expect(c.features.map((f) => f.feature)).not.toContain("competitors");
      expect(c.features.map((f) => f.feature)).not.toContain("article_autopilot");
      expect(c.caps).toEqual([]);
    });
  });

  it("never counts a held back feature the brand isn't granted", () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitors");
    expect(accessChanges(brand({ orgPlan: "free" }), "ultra").features.map((f) => f.feature)).not.toContain("competitors");
  });

  it("shows taking a plan away as wider", () => {
    const c = accessChanges(brand({ orgPlan: "free" }), null);
    expect(c.wider).toBe(true);
    expect(c.narrower).toBe(false);
    expect(accessChangeLines(c)[0]).toBe("gains Vizzy in Edit mode (edit_vizzy)");
  });

  it("lets a change through only with the flag for each direction", () => {
    const narrower = accessChanges(brand(), "free");
    const wider = accessChanges(brand({ orgPlan: "free" }), "ultra");
    const same = accessChanges(brand(), "ultra");
    expect(guardChanges([same], { narrower: false, wider: false })).toBeNull();
    expect(guardChanges([], { narrower: false, wider: false })).toBeNull();
    expect(guardChanges([same, narrower], { narrower: false, wider: false })).toMatch(/--allow-narrower/);
    expect(guardChanges([same, narrower], { narrower: true, wider: false })).toBeNull();
    expect(guardChanges([wider], { narrower: true, wider: false })).toMatch(/--allow-wider/);
    const both = guardChanges([narrower, wider], { narrower: false, wider: false })!;
    expect(both).toMatch(/--allow-narrower.*--allow-wider/);
    expect(guardChanges([narrower, wider], { narrower: true, wider: true })).toBeNull();
    expect(dashesIn(both)).toEqual([]);
    expect(aiTellsIn(both)).toEqual([]);
  });

  it("prints the settings it read, quoted, or unset", () => {
    const lines = previewSettingsLines({ GRANTED_ONLY_FEATURES: "competitors,next_up", FEATURE_MONTHLY_LIMITS: " " });
    expect(lines[0]).toBe('GRANTED_ONLY_FEATURES="competitors,next_up" FEATURE_MONTHLY_LIMITS=(unset)');
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("writes every hidden data line in house style", () => {
    for (const line of Object.values(EXCLUDED_EFFECT)) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
    expect(accessChangeLines(accessChanges(brand(), "free"))[0]).toMatch(/^loses .+ \(.+\): .+ kept\.$/);
  });
});

describe("set-plan --credits, in words", () => {
  it("says what the organisation's AI credits a month would be, its own or its plan's", async () => {
    const { creditsChangeLine } = await import("./preview");
    const { planById } = await import("./catalog");
    const ultra = planById("ultra")!;
    expect(creditsChangeLine(ultra, undefined, 2600)).toBe(
      "AI credits a month: the plan's 1,200 per user to 2,600, set for this organisation. Nothing is charged and nothing stops at the allowance yet.",
    );
    expect(creditsChangeLine(ultra, 2600, null)).toBe(
      "AI credits a month: 2,600, set for this organisation to the plan's 1,200 per user. Nothing is charged and nothing stops at the allowance yet.",
    );
    expect(creditsChangeLine(ultra, 2600, 2600)).toBe("AI credits a month: 2,600, set for this organisation already.");
  });
});
