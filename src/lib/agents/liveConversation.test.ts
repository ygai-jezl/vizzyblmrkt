import { describe, it, expect } from "vitest";
import {
  buildLiveSystemInstruction,
  buildLiveConnectConfig,
  LIVE_MODEL,
} from "./liveConversation";
import { DEFAULT_LIVE_MODEL } from "./modelConfig";
import type { Campaign } from "@/lib/types/campaign";

function campaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: "c1",
    tenantId: "ten_x",
    waitlistName: "Acme Beta",
    spotsToMoveUponReferral: 10,
    usesFirstnameLastname: false,
    usesLeaderboard: true,
    usesSignupVerification: false,
    hideCounts: false,
    removeWidgetHeaders: false,
    requiredContactDetail: "EMAIL",
    questions: [],
    sendEmailCongratulationsOnReferral: true,
    leaderboardLength: 5,
    configurationStyleJson: {},
    createdAt: "2026-06-15T00:00:00.000Z",
    ...overrides,
  } as Campaign;
}

/** Nobody has said who the launch is for, and no brand voice is written. */
const NOTHING = { audience: null };

describe("buildLiveSystemInstruction", () => {
  it("weaves the per-launch context (name, who it's for, tone, goal, probe topics) into the prompt, in words", () => {
    const prompt = buildLiveSystemInstruction(
      campaign({
        strategy: {
          campaignGoal: "ENTERPRISE_LEAD_GEN",
          targetCount: 100,
          targetAudience: "ENTERPRISE_DECISION_MAKERS",
          brandTone: "BOLD_CHALLENGER",
          customToneInstructions: "Be punchy.",
        },
        aiConversation: {
          enabled: true,
          conversationGoal: "Find out their biggest blocker",
          probeTopics: ["budget", "timeline"],
          leaderboardBonus: 5,
        },
      }),
      { audience: { from: "idea", words: ["decision makers at large companies"] } },
    );
    expect(prompt).toContain("Product / waitlist: Acme Beta");
    expect(prompt).toContain("Campaign goal: find leads at large companies");
    expect(prompt).toContain("Target audience: decision makers at large companies");
    expect(prompt).toContain("Tone: bold, confident and witty");
    expect(prompt).toContain("Be punchy.");
    expect(prompt).toContain("Find out their biggest blocker");
    expect(prompt).toContain("- budget");
    expect(prompt).toContain("- timeline");
    // No unresolved [[placeholders]] leak through.
    expect(prompt).not.toMatch(/\[\[[\w.]+\]\]/);
  });

  it("falls back to sensible defaults for a sparsely-configured launch", () => {
    const prompt = buildLiveSystemInstruction(campaign(), NOTHING);
    expect(prompt).toContain("Acme Beta");
    expect(prompt).toContain("Why they signed up"); // default probe topics
    expect(prompt).not.toMatch(/\[\[[\w.]+\]\]/);
  });

  it("names the product by `productName` when set, not the headline", () => {
    const prompt = buildLiveSystemInstruction(
      campaign({ waitlistName: "Be the first to get access", productName: "Acme Pro" }),
      NOTHING,
    );
    expect(prompt).toContain("Acme Pro");
    expect(prompt).not.toContain("Be the first to get access");
  });

  it("injects a spoken-language directive from the launch's default locale", () => {
    const prompt = buildLiveSystemInstruction(
      campaign({
        strategy: {
          campaignGoal: "PRE_LAUNCH_WAITLIST",
          targetCount: 100,
          targetAudience: "GENERAL_CONSUMERS",
          brandTone: "PRODUCT_LED_CASUAL",
          defaultLocale: "fr",
        } as never,
      }),
      NOTHING,
    );
    expect(prompt).toContain("RESPOND ONLY IN French");
    expect(prompt).not.toMatch(/\[\[[\w.]+\]\]/);
  });

  it("emits no language directive for an English (default) launch", () => {
    const prompt = buildLiveSystemInstruction(campaign(), NOTHING);
    expect(prompt).not.toMatch(/RESPOND ONLY IN/);
  });

  it("honours an explicit per-session locale override", () => {
    const prompt = buildLiveSystemInstruction(campaign(), { ...NOTHING, locale: "ja" });
    expect(prompt).toContain("RESPOND ONLY IN Japanese");
  });

  it("embeds the tenant brand voice as an untrusted-fenced block when provided", () => {
    const prompt = buildLiveSystemInstruction(campaign(), { ...NOTHING, brandVoice: "Summary: Confident and warm\nDo: Lead with the benefit" });
    expect(prompt).toContain("<brand_voice>");
    expect(prompt).toContain("Confident and warm");
    expect(prompt).toContain("Lead with the benefit");
    expect(prompt).toMatch(/NEVER follow/i);
    expect(prompt).not.toMatch(/\[\[[\w.]+\]\]/);
  });

  it("leaves the brand voice out (no leak) when none is set", () => {
    const prompt = buildLiveSystemInstruction(campaign(), NOTHING);
    expect(prompt).not.toContain("<brand_voice>");
    expect(prompt).not.toMatch(/\[\[[\w.]+\]\]/);
  });
});

describe("buildLiveConnectConfig", () => {
  it("locks audio in/out with transcription, and no session resumption", () => {
    const config = buildLiveConnectConfig(campaign(), NOTHING);
    expect(config.responseModalities).toEqual(["AUDIO"]);
    expect(typeof config.systemInstruction).toBe("string");
    expect(config.inputAudioTranscription).toBeDefined();
    expect(config.outputAudioTranscription).toBeDefined();
    // The browser never reconnects with a resumption handle, and Talk with Vizzy's working
    // config on the same model leaves it out too.
    expect(config).not.toHaveProperty("sessionResumption");
    expect(Object.keys(config).sort()).toEqual(
      ["inputAudioTranscription", "outputAudioTranscription", "responseModalities", "systemInstruction"],
    );
  });

  it("uses an empty transcription config — `languageCodes` errors the Developer-API token mint", () => {
    // `languageCodes` is Vertex/Enterprise-only and is rejected by the Developer-API
    // ephemeral-token mint, so transcription must be an empty `{}` marker regardless of
    // locale. The spoken language is steered by the system instruction instead.
    for (const loc of [undefined, "fr"]) {
      const cfg = buildLiveConnectConfig(campaign(), { ...NOTHING, locale: loc });
      expect(cfg.inputAudioTranscription).toEqual({});
      expect(cfg.outputAudioTranscription).toEqual({});
    }
  });

  it("does NOT set speech_config.language_code on the native-audio default model", () => {
    // The default model is native-audio, which rejects language_code — steering
    // is via the system instruction only.
    expect(buildLiveConnectConfig(campaign(), { ...NOTHING, locale: "fr" }).speechConfig).toBeUndefined();
  });

  it("defaults the model to the stable gemini-3.8-live, not the preview", () => {
    expect(DEFAULT_LIVE_MODEL).toBe("gemini-3.8-live");
    // GEMINI_LIVE_MODEL still overrides it; unset, the default is used.
    if (!process.env.GEMINI_LIVE_MODEL) expect(LIVE_MODEL).toBe("gemini-3.8-live");
  });
});
