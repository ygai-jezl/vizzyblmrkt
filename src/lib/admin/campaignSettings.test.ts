import { describe, it, expect } from "vitest";
import {
  CampaignIdSchema,
  CampaignSettingsSchema,
  defaultCampaignSettings,
  newLaunchId,
  toCampaignSettings,
  withStrategyPick,
} from "./campaignSettings";
import { createLaunch } from "./createLaunch";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant/repository";
import type { Campaign } from "@/lib/types/campaign";

const VALID: unknown = {
  waitlistName: "Vizzybl Beta",
  waitlistUrlLocation: null,
  spotsToMoveUponReferral: 10,
  usesFirstnameLastname: false,
  usesLeaderboard: true,
  usesSignupVerification: false,
  hideCounts: false,
  removeWidgetHeaders: false,
  requiredContactDetail: "EMAIL",
  questions: [
    { question_value: "What for?", optional: true, answer_value: null },
  ],
  twitterMessage: "I joined!",
  sendEmailCongratulationsOnReferral: true,
  leaderboardLength: 5,
  configurationStyleJson: { widgetButtonColor: "#111827" },
};

describe("CampaignSettingsSchema", () => {
  it("accepts a well-formed settings payload", () => {
    const parsed = CampaignSettingsSchema.safeParse(VALID);
    expect(parsed.success).toBe(true);
  });

  it("rejects unknown fields (no smuggling tenantId/id/createdAt)", () => {
    for (const extra of ["tenantId", "id", "createdAt", "anything"]) {
      const parsed = CampaignSettingsSchema.safeParse({
        ...(VALID as object),
        [extra]: "x",
      });
      expect(parsed.success, `should reject ${extra}`).toBe(false);
    }
  });

  it("rejects an empty waitlist name", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      waitlistName: "   ",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects spotsToMoveUponReferral out of 0..1000 and non-integers", () => {
    for (const bad of [-1, 1001, 3.5]) {
      const parsed = CampaignSettingsSchema.safeParse({
        ...(VALID as object),
        spotsToMoveUponReferral: bad,
      });
      expect(parsed.success, `should reject ${bad}`).toBe(false);
    }
  });

  it("rejects an unknown requiredContactDetail value", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      requiredContactDetail: "FAX",
    });
    expect(parsed.success).toBe(false);
  });

  it("collapses an empty options array to free-text (answer_value=null)", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      questions: [{ question_value: "Q", optional: false, answer_value: [] }],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.questions[0]!.answer_value).toBeNull();
    }
  });

  it("keeps and trims non-empty multiple-choice options", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      questions: [
        { question_value: "Q", optional: false, answer_value: [" a ", "b"] },
      ],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.questions[0]!.answer_value).toEqual(["a", "b"]);
    }
  });

  it("rejects a question with empty text", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      questions: [{ question_value: "  ", optional: false, answer_value: null }],
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts an empty twitterMessage (so an admin can clear the share copy)", () => {
    const parsed = CampaignSettingsSchema.safeParse({ ...(VALID as object), twitterMessage: "" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.twitterMessage).toBe("");
  });

  it("round-trips an optional productName, and accepts it absent or cleared", () => {
    const set = CampaignSettingsSchema.safeParse({ ...(VALID as object), productName: "Acme Beta" });
    expect(set.success).toBe(true);
    if (set.success) expect(set.data.productName).toBe("Acme Beta");

    // Absent (VALID omits it) and cleared ("") are both valid.
    expect(CampaignSettingsSchema.safeParse(VALID).success).toBe(true);
    expect(
      CampaignSettingsSchema.safeParse({ ...(VALID as object), productName: "" }).success,
    ).toBe(true);
  });

  it("rejects a non-hex widget colour", () => {
    for (const bad of ["red", "#fff", "4937E7", "#GGGGGG"]) {
      const parsed = CampaignSettingsSchema.safeParse({
        ...(VALID as object),
        configurationStyleJson: { widgetButtonColor: bad },
      });
      expect(parsed.success, `should reject colour ${bad}`).toBe(false);
    }
  });

  it("accepts valid hex colours (with or without each colour set)", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      configurationStyleJson: {
        widgetBackgroundColor: "#4937E7",
        widgetButtonColor: "#111827",
        widgetFontColor: "#abcdef",
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("accepts a configurationStyleJson with a pill joinButtonShape", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      configurationStyleJson: {
        widgetButtonColor: "#111827",
        joinButtonShape: "pill",
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.configurationStyleJson.joinButtonShape).toBe("pill");
    }
  });

  it("rejects an unknown joinButtonShape", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      configurationStyleJson: {
        widgetButtonColor: "#111827",
        joinButtonShape: "square",
      },
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts a configurationStyleJson with socialLinks", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      configurationStyleJson: {
        widgetButtonColor: "#111827",
        socialLinks: { twitter: "https://x.com/vizzybl", site: "https://vizzybl.ai" },
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.configurationStyleJson.socialLinks).toEqual({
        twitter: "https://x.com/vizzybl",
        site: "https://vizzybl.ai",
      });
    }
  });
});

describe("CampaignSettingsSchema — AI Strategy & Context", () => {
  it("applies strategy defaults when `strategy` is omitted", () => {
    const parsed = CampaignSettingsSchema.safeParse(VALID);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.strategy).toEqual({
        campaignGoal: "PRE_LAUNCH_WAITLIST",
        targetCount: 10000,
        defaultLocale: "en",
        supportedLocales: ["en"],
      });
    }
  });

  it("stores no audience and no tone however an idea is made or saved, until a person picks one", async () => {
    const oldDefaults = { targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER" };
    const saved = (strategy?: object) => CampaignSettingsSchema.parse({ ...(VALID as object), ...(strategy ? { strategy } : {}) });
    const stored = { ...(VALID as object), id: "biscuits", tenantId: "ten_x", createdAt: "2026-06-18T00:00:00Z" } as Campaign;
    const ways = {
      "a new idea": defaultCampaignSettings(),
      "a new idea, saved": CampaignSettingsSchema.parse({ ...defaultCampaignSettings(), waitlistName: "Dog biscuits" }),
      "a save that leaves strategy out": saved(),
      "a save with an empty strategy": saved({}),
      "a tab opened before this change": saved(oldDefaults),
      "an idea made before strategy existed": toCampaignSettings(stored),
      "an idea stored with the old defaults": toCampaignSettings({ ...stored, strategy: { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, ...oldDefaults } as Campaign["strategy"] }),
    };
    for (const [way, settings] of Object.entries(ways)) {
      for (const field of ["targetAudience", "brandTone", "chosen"]) expect(settings.strategy, way).not.toHaveProperty(field);
    }
    // And what reaches the store when one is made.
    const db = new FakeFirestore();
    const ctx = { tenantId: "ten_x", region: "us", source: "system" } as const;
    const id = await createLaunch(forTenant(ctx, db).campaigns, "dog-biscuits", { ...ways["a new idea, saved"], createdAt: "2026-06-18T00:00:00Z" }, { explicit: false });
    expect(db.raw("campaigns", id)!.strategy).toEqual({ campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, defaultLocale: "en", supportedLocales: ["en"] });
  });

  it("keeps a pick a person made, developers included, through a save and back", () => {
    const pick = (strategy: object) => {
      const settings = CampaignSettingsSchema.parse({ ...(VALID as object), strategy });
      const back = toCampaignSettings({ ...settings, id: "x", tenantId: "ten_x", createdAt: "2026-06-18T00:00:00Z" } as Campaign);
      expect(back.strategy).toEqual(settings.strategy);
      const { targetAudience, brandTone, chosen } = back.strategy;
      return { targetAudience, brandTone, chosen };
    };
    expect(pick({ targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER", chosen: ["audience", "tone"] })).toEqual({
      targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS",
      brandTone: "TECHNICAL_PEER",
      chosen: ["audience", "tone"],
    });
    expect(pick({ targetAudience: "GENERAL_CONSUMERS", brandTone: "TECHNICAL_PEER" })).toEqual({ targetAudience: "GENERAL_CONSUMERS", brandTone: undefined, chosen: ["audience"] });
  });

  it("marks what a person picks in Settings, and clears it when they choose the brand's own words", () => {
    const { strategy } = defaultCampaignSettings();
    const developers = withStrategyPick(strategy, "audience", "DEVELOPERS_TECHNICAL_FOUNDERS");
    expect(developers).toEqual({ ...strategy, targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", chosen: ["audience"] });
    const both = withStrategyPick(developers, "tone", "BOLD_CHALLENGER");
    expect(both).toEqual({ ...developers, brandTone: "BOLD_CHALLENGER", chosen: ["audience", "tone"] });
    expect(withStrategyPick(both, "tone", "")).toEqual(developers);
    expect(withStrategyPick(developers, "audience", "")).toEqual(strategy);
    // Touching one never turns the other's old default into a pick.
    expect(withStrategyPick({ ...strategy, brandTone: "TECHNICAL_PEER" }, "audience", "GENERAL_CONSUMERS")).toEqual({ ...strategy, targetAudience: "GENERAL_CONSUMERS", chosen: ["audience"] });
  });

  it("rejects a mark for anything but the audience and the tone", () => {
    expect(CampaignSettingsSchema.safeParse({ ...(VALID as object), strategy: { chosen: ["goal"] } }).success).toBe(false);
  });

  it("accepts and round-trips explicit strategy values (trimming instructions)", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      strategy: {
        campaignGoal: "ENTERPRISE_LEAD_GEN",
        targetCount: 500,
        targetAudience: "ENTERPRISE_DECISION_MAKERS",
        brandTone: "ENTERPRISE_TRUST",
        customToneInstructions: "  Be concise.  ",
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.strategy.campaignGoal).toBe("ENTERPRISE_LEAD_GEN");
      expect(parsed.data.strategy.targetCount).toBe(500);
      expect(parsed.data.strategy.brandTone).toBe("ENTERPRISE_TRUST");
      expect(parsed.data.strategy.customToneInstructions).toBe("Be concise.");
    }
  });

  it("accepts a supported content language and round-trips it", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      strategy: { defaultLocale: "fr", supportedLocales: ["fr"] },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.strategy.defaultLocale).toBe("fr");
      expect(parsed.data.strategy.supportedLocales).toEqual(["fr"]);
    }
  });

  it("rejects an unsupported content language", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      strategy: { defaultLocale: "xx", supportedLocales: ["xx"] },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a default language that is not in the supported set", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      strategy: { defaultLocale: "fr", supportedLocales: ["en"] },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects an unknown campaignGoal or brandTone", () => {
    for (const bad of [{ campaignGoal: "WORLD_DOMINATION" }, { brandTone: "SHOUTY" }]) {
      const parsed = CampaignSettingsSchema.safeParse({
        ...(VALID as object),
        strategy: bad,
      });
      expect(parsed.success, `should reject ${JSON.stringify(bad)}`).toBe(false);
    }
  });

  it("rejects a negative or non-integer targetCount", () => {
    for (const bad of [-1, 3.5]) {
      const parsed = CampaignSettingsSchema.safeParse({
        ...(VALID as object),
        strategy: { targetCount: bad },
      });
      expect(parsed.success, `should reject targetCount ${bad}`).toBe(false);
    }
  });
});

describe("CampaignSettingsSchema — AI Conversation", () => {
  it("keeps Read voice chats with AI as saved, off unless ticked (ADR-0032)", () => {
    const parsed = CampaignSettingsSchema.safeParse({ ...(VALID as object), aiConversation: { enabled: true, leaderboardBonus: 0, readWithAi: true } });
    expect(parsed.success && parsed.data.aiConversation.readWithAi).toBe(true);
    const settings = toCampaignSettings({ ...(VALID as object), id: "c1", tenantId: "t", aiConversation: { enabled: true, leaderboardBonus: 0, readWithAi: true } } as never);
    expect(settings.aiConversation.readWithAi).toBe(true);
  });

  it("defaults to a disabled, no-bonus conversation when omitted", () => {
    const parsed = CampaignSettingsSchema.safeParse(VALID);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.aiConversation).toEqual({
        enabled: false,
        probeTopics: [],
        leaderboardBonus: 0,
        readWithAi: false,
      });
    }
  });

  it("round-trips explicit conversation config (trimming + topic dedupe-of-blanks)", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      aiConversation: {
        enabled: true,
        introLine: "  Boost your spot  ",
        conversationGoal: "Learn why they joined",
        probeTopics: ["  budget  ", "timeline"],
        leaderboardBonus: 5,
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.aiConversation.enabled).toBe(true);
      expect(parsed.data.aiConversation.introLine).toBe("Boost your spot");
      expect(parsed.data.aiConversation.probeTopics).toEqual(["budget", "timeline"]);
      expect(parsed.data.aiConversation.leaderboardBonus).toBe(5);
    }
  });

  it("rejects a leaderboardBonus out of 0..1000 or non-integer", () => {
    for (const bad of [-1, 1001, 2.5]) {
      const parsed = CampaignSettingsSchema.safeParse({
        ...(VALID as object),
        aiConversation: { enabled: true, leaderboardBonus: bad },
      });
      expect(parsed.success, `should reject bonus ${bad}`).toBe(false);
    }
  });

  it("rejects more than 10 probe topics", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      aiConversation: {
        enabled: true,
        leaderboardBonus: 0,
        probeTopics: Array.from({ length: 11 }, (_, i) => `topic ${i}`),
      },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("toCampaignSettings", () => {
  it("projects a stored campaign to its editable settings and round-trips", () => {
    const campaign: Campaign = {
      id: "beta-launch",
      tenantId: "ten_vzb",
      createdAt: "2026-06-15T00:00:00.000Z",
      waitlistName: "Vizzybl Beta",
      waitlistUrlLocation: null,
      spotsToMoveUponReferral: 10,
      usesFirstnameLastname: false,
      usesLeaderboard: true,
      usesSignupVerification: false,
      hideCounts: false,
      removeWidgetHeaders: false,
      requiredContactDetail: "EMAIL",
      questions: [
        { question_value: "What for?", optional: true, answer_value: null },
      ],
      twitterMessage: "I joined!",
      sendEmailCongratulationsOnReferral: true,
      leaderboardLength: 5,
      configurationStyleJson: { widgetButtonColor: "#111827" },
    };
    const settings = toCampaignSettings(campaign);
    // No identity/immutable fields leak into the editable projection.
    expect(settings).not.toHaveProperty("id");
    expect(settings).not.toHaveProperty("tenantId");
    expect(settings).not.toHaveProperty("createdAt");
    // A legacy campaign with no `strategy` backfills sensible defaults, and no pick nobody made.
    expect(settings.strategy.campaignGoal).toBe("PRE_LAUNCH_WAITLIST");
    expect(settings.strategy.brandTone).toBeUndefined();
    // A legacy campaign with no `aiConversation` backfills the disabled default.
    expect(settings.aiConversation).toEqual({
      enabled: false,
      introLine: undefined,
      conversationGoal: undefined,
      probeTopics: [],
      leaderboardBonus: 0,
      readWithAi: false,
    });
    // And the projection itself is a valid settings payload.
    expect(CampaignSettingsSchema.safeParse(settings).success).toBe(true);
  });
});

describe("CampaignSettingsSchema — social share config", () => {
  it("accepts a share message and known platform ids", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      configurationStyleJson: {
        widgetButtonColor: "#111827",
        shareMessage: "Join {{waitlist_name}} — I'm #{{current_rank}}",
        enabledSharePlatforms: ["twitter", "reddit", "email"],
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.configurationStyleJson.enabledSharePlatforms).toEqual([
        "twitter",
        "reddit",
        "email",
      ]);
    }
  });

  it("rejects an unknown share platform id", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      configurationStyleJson: {
        widgetButtonColor: "#111827",
        enabledSharePlatforms: ["twitter", "myspace"],
      },
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a share message longer than 280 chars", () => {
    const parsed = CampaignSettingsSchema.safeParse({
      ...(VALID as object),
      configurationStyleJson: {
        widgetButtonColor: "#111827",
        shareMessage: "x".repeat(281),
      },
    });
    expect(parsed.success).toBe(false);
  });

  it("treats both share fields as optional (omitting them is valid)", () => {
    const parsed = CampaignSettingsSchema.safeParse(VALID);
    expect(parsed.success).toBe(true);
  });
});

describe("CampaignIdSchema's reserved ids", () => {
  it("refuses new (a route) and any (the launch:any tag every person on a launch has)", () => {
    expect(CampaignIdSchema.safeParse("new").success).toBe(false);
    expect(CampaignIdSchema.safeParse("any").success).toBe(false);
    for (const id of ["anything", "many", "any-launch"]) expect(CampaignIdSchema.safeParse(id).success, id).toBe(true);
  });

  it("lets a name like Any or New through with no slug typed, for createLaunch to suffix", async () => {
    expect(newLaunchId("", "Any")).toEqual({ ok: true, id: "any", explicit: false });
    expect(newLaunchId("  ", "New")).toEqual({ ok: true, id: "new", explicit: false });
    expect(newLaunchId("", "Plant care box")).toEqual({ ok: true, id: "plant-care-box", explicit: false });
    const db = new FakeFirestore();
    const made = await createLaunch(forTenant({ tenantId: "ten_A", region: "us", source: "system" }, db).campaigns, "any", { ...defaultCampaignSettings(), waitlistName: "Any", createdAt: "2026-11-25T09:00:00.000Z" }, { explicit: false });
    expect(made).toBe("any-2");
    expect(db.raw("campaigns", "any")).toBeUndefined();
  });

  it("still refuses a reserved or broken slug the admin typed, and a name with nothing to make one from", () => {
    expect(newLaunchId("any", "Any")).toEqual({ ok: false, message: "that id is reserved" });
    expect(newLaunchId("New", "Something")).toEqual({ ok: false, message: "that id is reserved" });
    expect(newLaunchId("", "!!!")).toMatchObject({ ok: false });
    expect(newLaunchId("Plant_Box", "x")).toMatchObject({ ok: false });
    expect(newLaunchId("Plant-Box", "x")).toEqual({ ok: true, id: "plant-box", explicit: true });
  });
});

describe("toCampaignSettings and a launch's idea", () => {
  it("never carries the idea, so the settings Save leaves it alone", () => {
    const campaign = {
      ...defaultCampaignSettings(),
      id: "team-spaces",
      tenantId: "ten_A",
      waitlistName: "Team spaces",
      createdAt: "2026-10-28T00:00:00.000Z",
      idea: { status: "testing", hypothesis: "Teams pay." },
    } as Campaign;
    expect(toCampaignSettings(campaign)).not.toHaveProperty("idea");
    expect(CampaignSettingsSchema.safeParse({ ...toCampaignSettings(campaign), idea: { status: "testing" } }).success).toBe(false);
  });
});
