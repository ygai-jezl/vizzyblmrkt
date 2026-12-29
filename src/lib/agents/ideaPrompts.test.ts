import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IdeaAudience } from "@/lib/ideas/audience";
import { AUDIENCE_WORDS, GOAL_WORDS, TONE_WORDS } from "@/lib/ideas/strategyWords";
import { SEVEN_IDEAS } from "@/lib/ideas/testing/sevenIdeas";
import { BrandToneType, CampaignGoalType, TargetAudienceType, type Campaign, type Strategy } from "@/lib/types/campaign";

// What our AI is told about an idea (Work task 87), on seven made-up ideas from an app to a
// festival: who it's for in the brand's own words or a person's, or nothing at all. Never a code,
// and never developers nobody chose.
vi.mock("./gemini", () => ({
  generateText: vi.fn(async () => null),
  generateImage: vi.fn(async () => null),
  isUsageLimited: () => false,
  NO_USAGE: { check: async () => null },
}));
const { draftCopy, generateHeroImage } = await import("./creative");
const { generateText, NO_USAGE } = await import("./gemini");
const { buildLiveSystemInstruction } = await import("./liveConversation");

/** An idea as every one made before this is stored: for developers, in their tone, picked by nobody. */
const OLD: Strategy = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER", defaultLocale: "en", supportedLocales: ["en"] };
const CODE = /\b[A-Z]+(?:_[A-Z]+)+\b/;

/** The three prompts written for an idea: an email, a picture and the voice chat. */
async function promptsFor(name: string, strategy: Strategy, audience: IdeaAudience | null, brandVoice: string | null = null) {
  const campaign = { id: "idea", tenantId: "ten_x", waitlistName: name, strategy } as Campaign;
  const sent = () => String(vi.mocked(generateText).mock.calls.at(-1)![0]);
  await draftCopy({ campaign, brief: "Welcome them", audience, brandVoice, usage: NO_USAGE });
  const email = sent();
  await generateHeroImage({ campaign, brief: "A kitchen table", tenantId: "ten_x", audience, brandVoice, usage: NO_USAGE });
  return { email, picture: sent(), voice: buildLiveSystemInstruction(campaign, { audience, brandVoice }) };
}

beforeEach(() => vi.mocked(generateText).mockClear());

describe("what our AI is told about an idea nobody picked an audience for", () => {
  it("is who the brand is for, in the brand's own words", async () => {
    for (const idea of SEVEN_IDEAS) {
      for (const audience of [{ from: "brand_map", words: idea.people }, { from: "brand_line", words: [idea.line] }] satisfies IdeaAudience[]) {
        for (const [kind, prompt] of Object.entries(await promptsFor(idea.name, OLD, audience, "Warm and plain"))) {
          const at = `${idea.key}, ${audience.from}, ${kind}`;
          expect(prompt, at).toContain(`<audience>\n${audience.words.join("; ")}\n</audience>`);
          expect(prompt, at).toContain("<brand_voice>\nWarm and plain\n</brand_voice>");
          expect(prompt, at).not.toMatch(CODE);
          expect(prompt, at).not.toMatch(/developer/i);
          expect(prompt, at).not.toMatch(/^(Tone|Target audience):/m);
          expect(prompt, at).not.toMatch(/\[\[/);
        }
      }
    }
  });

  it("is nothing when the brand hasn't said, and the line is gone, not blank", async () => {
    for (const idea of SEVEN_IDEAS) {
      const { email, picture, voice } = await promptsFor(idea.name, OLD, null);
      for (const prompt of [email, picture, voice]) {
        expect(prompt, idea.key).not.toMatch(CODE);
        expect(prompt, idea.key).not.toMatch(/developer|general public/i);
        expect(prompt, idea.key).not.toMatch(/<audience>|<brand_voice>|^(Tone|Target audience|Extra tone notes)/m);
      }
      expect(email).toContain("\nCampaign goal: build a waitlist before launch\nPrior send performance");
      expect(picture).toContain(".\n\nBrief: A kitchen table\n");
      expect(voice).toContain(`\nProduct / waitlist: ${idea.name}\nCampaign goal: build a waitlist before launch\n\nTopics to gently explore`);
    }
  });
});

describe("what our AI is told when a person picked", () => {
  it("is their pick, in words, for every goal, audience and tone there is", async () => {
    const goals = CampaignGoalType.options;
    const tones = BrandToneType.options;
    for (const [i, targetAudience] of TargetAudienceType.options.entries()) {
      const strategy: Strategy = { ...OLD, campaignGoal: goals[i]!, targetAudience, brandTone: tones[i]!, chosen: ["audience", "tone"] };
      const { email, picture, voice } = await promptsFor("Vegan dog biscuits", strategy, { from: "idea", words: [AUDIENCE_WORDS[targetAudience]] });
      for (const prompt of [email, picture, voice]) {
        expect(prompt, targetAudience).toContain(`\nTarget audience: ${AUDIENCE_WORDS[targetAudience]}\nTone: ${TONE_WORDS[tones[i]!]}\n`);
        expect(prompt, targetAudience).not.toMatch(CODE);
      }
      for (const prompt of [email, voice]) expect(prompt).toContain(`\nCampaign goal: ${GOAL_WORDS[goals[i]!]}\n`);
    }
    // Five of each, so the loop above covered them all.
    expect([goals.length, tones.length, TargetAudienceType.options.length]).toEqual([5, 5, 5]);
  });
});
