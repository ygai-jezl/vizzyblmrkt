import { afterEach, describe, expect, it, vi } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import type { Campaign } from "@/lib/types/campaign";
import { tokenProblem } from "./voiceChat";
import { withVoiceChatAsOffered } from "./voiceOffered";

const ctx = { tenantId: "ten_A" };
const launch = { aiConversation: { enabled: true, introLine: "Tell us what you need." } } as Pick<Campaign, "aiConversation">;
const brand = (over: Partial<Tenant> = {}) => ({ id: "ten_A", orgPlan: "ultra", grantedFeatures: [], ...over }) as unknown as Tenant;

afterEach(() => vi.unstubAllEnvs());

describe("the sign-up voice chat as the pages offer it (AI credits, decision 34)", () => {
  const plansOn = () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("USAGE_METER_ENABLED", "true");
  };

  it("is offered as stored while AI credits are off, even where it is held back", async () => {
    plansOn();
    vi.stubEnv("GRANTED_ONLY_FEATURES", "waitlist_voice");
    expect(await withVoiceChatAsOffered(ctx, launch, brand())).toBe(launch);
  });

  it("is turned off on the page for a brand whose plan leaves it out, and kept for one that has it", async () => {
    plansOn();
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "waitlist_voice");
    const held = await withVoiceChatAsOffered(ctx, launch, brand());
    expect(held.aiConversation).toEqual({ enabled: false, introLine: "Tell us what you need." });
    // The launch itself is never changed.
    expect(launch.aiConversation?.enabled).toBe(true);
    const granted = await withVoiceChatAsOffered(ctx, launch, brand({ grantedFeatures: ["waitlist_voice"] } as Partial<Tenant>));
    expect(granted).toBe(launch);
    // A launch with no voice chat stays as it is.
    const none = { aiConversation: undefined } as Pick<Campaign, "aiConversation">;
    expect(await withVoiceChatAsOffered(ctx, none, brand())).toBe(none);
  });

  it("tells a page opened before the change that the voice chat isn't available", () => {
    expect(tokenProblem(403, "not_included")).toBe("unavailable");
    expect(tokenProblem(403, "forbidden")).toBe("start_failed");
  });
});
