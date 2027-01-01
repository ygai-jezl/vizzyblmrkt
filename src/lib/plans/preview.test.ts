import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { METERED_FEATURES } from "./brandAccess";
import { DEFAULT_MONTHLY_LIMITS } from "./limits";
import { EXCLUDED_EFFECT, accessChangeLines, accessChanges, guardChanges, previewSettingsLines, watchPreviewLine, watchPreviewOf } from "./preview";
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
    // Every metered feature but Talk with Vizzy by voice, which every plan includes, the four
    // checked with AI credits, which no plan takes while those are off, and Publishers and Publisher
    // articles, and hosting pages, listed only while their switches are on (off, a move reads as it did before them).
    const checked = ["company_lookup", "lifecycle_ai_lines", "repo_rerun", "waitlist_voice"];
    expect(lost.sort()).toEqual(METERED_FEATURES.filter((f) => f !== "onboarding_voice" && f !== "brand_skills" && f !== "carousels" && f !== "press_releases" && f !== "publishers" && f !== "publisher_articles" && f !== "site_hosting" && !checked.includes(f)).sort());
    // With AI credits on, Free also leaves out company lookups and learning an app again.
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    const withCredits = accessChanges(brand(), "free").features.filter((f) => f.before && !f.after).map((f) => f.feature);
    expect(withCredits).toEqual(expect.arrayContaining(["company_lookup", "repo_rerun"]));
    expect(withCredits).not.toContain("waitlist_voice");
    expect(accessChanges(brand(), "free").features.find((f) => f.feature === "repo_rerun")?.hidden).toBe(EXCLUDED_EFFECT.repo_rerun);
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
    expect(c.features.filter((f) => f.after).map((f) => f.feature).sort()).toEqual(["article_autopilot", "article_outline", "article_refresh", "competitor_articles", "competitor_finder", "competitors", "edit_vizzy_learning", "next_up", "raise_kit", "room_chat", "site_build", "translations"]);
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
    expect(c.features.filter((f) => f.before && !f.after).map((f) => f.feature).sort()).toEqual(["article_autopilot", "article_outline", "article_refresh", "competitor_articles", "competitor_finder", "competitors", "edit_vizzy_learning", "next_up", "raise_kit", "room_chat", "site_build", "translations"]);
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

describe("plan change previews with the watch limits (WATCH_LIMITS_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    // Previews work a plan out as on whatever PLANS_ENABLED says; the watch limits follow their own switch.
    vi.stubEnv("PLANS_ENABLED", "false");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reads exactly as before with the switch off: no watched list, Competitors lost on Pro", () => {
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    const c = accessChanges(brand({ orgPlan: "ultra" }), "pro");
    expect("watched" in c).toBe(false);
    expect(c.features.map((f) => f.feature)).toEqual(expect.arrayContaining(["competitors", "competitor_articles"]));
    expect(accessChanges(brand(), "ultra")).toEqual({ features: [], caps: [], narrower: false, wider: false });
    // Passing watchOn false gives the same answer with the switch on.
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(accessChanges(brand({ orgPlan: "ultra" }), "pro", { watchOn: false })).toEqual(c);
  });

  it("keeps Competitors from Ultra to Pro, and lists the lower articles cap and fewer watched as narrower", () => {
    const c = accessChanges(brand({ orgPlan: "ultra" }), "pro");
    const lost = c.features.filter((f) => f.before && !f.after).map((f) => f.feature);
    expect(lost).not.toContain("competitors");
    expect(lost).not.toContain("competitor_articles");
    expect(lost).toContain("competitor_finder");
    expect(c.caps).toContainEqual({ feature: "competitor_articles", before: 80, after: 20, beforeFrom: "plan", afterFrom: "plan" });
    expect(c.watched).toEqual([{ list: "competitors", before: 10, after: 3, beforeFrom: "plan", afterFrom: "plan" }]);
    expect(c.narrower).toBe(true);
    const lines = accessChangeLines(c);
    expect(lines).toContain("competitor_articles cap lowered from 80 to 20 a month (from the plan's cap)");
    expect(lines).toContain("competitors watched lowered from 10 to 3 (from the plan's limit). Those already watched are kept.");
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("lists Free to Ultra as wider: more watched and more articles read", () => {
    const c = accessChanges(brand({ orgPlan: "free" }), "ultra");
    expect(c.features.map((f) => f.feature)).not.toContain("competitors");
    expect(c.caps).toContainEqual({ feature: "competitor_articles", before: 10, after: 80, beforeFrom: "plan", afterFrom: "plan" });
    expect(c.watched).toEqual([{ list: "competitors", before: 1, after: 10, beforeFrom: "plan", afterFrom: "plan" }]);
    expect(c.wider).toBe(true);
    expect(accessChangeLines(c)).toContain("competitors watched raised from 1 to 10 (from the plan's limit)");
  });

  it("lists a brand with no plan moved to Free as narrower on watching, and keeps Competitors", () => {
    const c = accessChanges(brand(), "free");
    expect(c.features.filter((f) => f.before && !f.after).map((f) => f.feature)).not.toContain("competitors");
    expect(c.caps).toContainEqual({ feature: "competitor_articles", before: DEFAULT_MONTHLY_LIMITS.competitor_articles, after: 10, beforeFrom: "default", afterFrom: "plan" });
    expect(c.watched).toEqual([{ list: "competitors", before: 10, after: 1, beforeFrom: "default", afterFrom: "plan" }]);
    expect(c.narrower).toBe(true);
  });

  it("finds no watched change when the brand's own number holds, or the list isn't usable on both", () => {
    const own = accessChanges(brand({ orgPlan: "ultra", featureLimits: { competitors_watched: 4 } }), "pro");
    expect(own.watched).toEqual([]);
    // Moving from Ultra to Enterprise: no plan limit, so this copy's caps and the most any brand may watch.
    const up = accessChanges(brand({ orgPlan: "ultra" }), "enterprise");
    expect(up.watched).toEqual([]);
    expect(up.caps).toContainEqual({ feature: "competitor_articles", before: 80, after: DEFAULT_MONTHLY_LIMITS.competitor_articles, beforeFrom: "plan", afterFrom: "default" });
    // Held back for granted brands and not granted: Competitors is never usable, so nothing to compare.
    vi.stubEnv("GRANTED_ONLY_FEATURES", "competitors");
    expect(accessChanges(brand({ orgPlan: "ultra" }), "pro").watched).toEqual([]);
  });

  it("lists Publishers as gained or lost only with PUBLISHERS_ENABLED on (off, every move reads as before)", () => {
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    const off = accessChanges(brand({ orgPlan: "pro" }), "ultra");
    expect(off.features.map((f) => f.feature)).not.toContain("publishers");
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    const up = accessChanges(brand({ orgPlan: "pro" }), "ultra");
    expect(up.features.filter((f) => f.after).map((f) => f.feature)).toContain("publishers");
    const down = accessChanges(brand({ orgPlan: "ultra" }), "pro");
    expect(down.features.find((f) => f.feature === "publishers")).toEqual({ feature: "publishers", before: true, after: false, hidden: EXCLUDED_EFFECT.publishers });
    expect(accessChangeLines(down)).toContain(`loses Publishers (publishers): ${EXCLUDED_EFFECT.publishers}`);
  });

  it("lists publishers watched only with Publishers switched on, and keeps Publishers from Ultra to Pro", () => {
    expect(accessChanges(brand({ orgPlan: "ultra" }), "pro").watched?.map((w) => w.list)).toEqual(["competitors"]);
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    const c = accessChanges(brand({ orgPlan: "ultra" }), "pro");
    expect(c.features.filter((f) => f.before && !f.after).map((f) => f.feature)).not.toContain("publishers");
    expect(c.watched).toEqual([
      { list: "competitors", before: 10, after: 3, beforeFrom: "plan", afterFrom: "plan" },
      { list: "publishers", before: 5, after: 2, beforeFrom: "plan", afterFrom: "plan" },
    ]);
    expect(accessChangeLines(c)).toContain("publishers watched lowered from 5 to 2 (from the plan's limit). Those already watched are kept.");
    // Free to Pro: one more publisher; a brand's own number holds on both.
    expect(accessChanges(brand({ orgPlan: "free" }), "pro").watched).toContainEqual({ list: "publishers", before: 1, after: 2, beforeFrom: "plan", afterFrom: "plan" });
    expect(accessChanges(brand({ orgPlan: "ultra", featureLimits: { publishers_watched: 4 } }), "pro").watched?.map((w) => w.list)).toEqual(["competitors"]);
  });

  it("lists Publisher articles and their reads cap only with PUBLISHER_ARTICLES_ENABLED on (off, every move reads as before)", () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    const off = accessChanges(brand({ orgPlan: "ultra" }), "pro");
    expect(off.features.map((f) => f.feature)).not.toContain("publisher_articles");
    expect(off.caps.map((c) => c.feature)).not.toContain("publisher_articles");
    expect(accessChanges(brand({ orgPlan: "pro" }), "free").caps.map((c) => c.feature)).not.toContain("publisher_articles");
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "true");
    const on = accessChanges(brand({ orgPlan: "ultra" }), "pro");
    // Pro watches publishers, so it keeps reading them, at its own reads.
    expect(on.features.map((f) => f.feature)).not.toContain("publisher_articles");
    expect(on.caps).toContainEqual({ feature: "publisher_articles", before: 80, after: 20, beforeFrom: "plan", afterFrom: "plan" });
    expect(accessChangeLines(on)).toContain("publisher_articles cap lowered from 80 to 20 a month (from the plan's cap)");
    // Without the watch limits, Pro has no Publishers, so it loses both, each saying what stops.
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    const lost = accessChanges(brand({ orgPlan: "ultra" }), "pro");
    expect(lost.features.find((f) => f.feature === "publisher_articles")).toEqual({ feature: "publisher_articles", before: true, after: false, hidden: EXCLUDED_EFFECT.publisher_articles });
    // Granted Publisher articles alone: lost with the Publishers they need.
    const alone = accessChanges(brand({ orgPlan: "ultra", grantedFeatures: ["publisher_articles"] }), "pro");
    expect(alone.features.find((f) => f.feature === "publisher_articles")?.hidden).toBe("It needs Publishers (publishers), which is lost too.");
  });

  it("prints the switch it read with the other settings", () => {
    const lines = previewSettingsLines({ WATCH_LIMITS_ENABLED: "true" });
    expect(lines).toContain('WATCH_LIMITS_ENABLED="true"');
    expect(previewSettingsLines({})).toContain("WATCH_LIMITS_ENABLED=(unset)");
  });
});

describe("the watch limits dry run (scripts/watch-limits-preview.ts)", () => {
  beforeEach(() => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "");
    vi.stubEnv("FEATURE_MONTHLY_LIMITS", "");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("works out each brand off and on, whatever this shell's switch says, and flags one that would be over", () => {
    const free = watchPreviewOf(brand({ orgPlan: "free" }), 3);
    expect(free.before).toEqual({ competitors: false, articles: false, articlesCap: { limit: 200, from: "default" }, watched: { limit: 10, from: "default" } });
    expect(free.after).toEqual({ competitors: true, articles: true, articlesCap: { limit: 10, from: "plan" }, watched: { limit: 1, from: "plan" } });
    expect(free.over).toBe(true);
    expect(watchPreviewLine("ten_A", "free", 3, free)).toBe(
      "ten_A | plan free | may use Competitors no to yes | watches 3 | articles a month 200 (default) to 10 (plan) | may watch 10 (default) to 1 (plan) | OVER by 2: keeps them all, adds none until under",
    );
    const ultra = watchPreviewOf(brand({ orgPlan: "ultra" }), 4);
    expect(ultra.over).toBe(false);
    expect(watchPreviewLine("ten_B", "ultra", 4, ultra)).toBe("ten_B | plan ultra | may use Competitors yes | watches 4 | articles a month 200 (default) to 80 (plan) | may watch 10 (default) to 10 (plan)");
    // No plan, and a count that failed: never flagged over.
    const open = watchPreviewOf(brand(), null);
    expect(open.over).toBe(false);
    expect(watchPreviewLine("ten_C", null, null, open)).toBe("ten_C | plan none | may use Competitors yes | watches (couldn't count) | articles a month 200 (default) | may watch 10 (default)");
    // A brand's own number holds either way.
    expect(watchPreviewOf(brand({ orgPlan: "free", featureLimits: { competitors_watched: 3 } }), 3).over).toBe(false);
    for (const line of [watchPreviewLine("ten_A", "free", 3, free)]) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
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
