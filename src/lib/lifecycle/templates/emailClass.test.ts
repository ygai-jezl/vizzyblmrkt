import { describe, it, expect } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import { SANDBOX_CATALOG } from "@/lib/connect/sandbox";
import type { ContentPool } from "@/lib/types/lifecycle";
import { architectLifecycleDraft } from "../architect";
import { buildFollowOnDraft } from "./followOn";
import { buildProductOnboardingDraft } from "./productOnboarding";

/**
 * Who each template emails. Getting started emails are service emails: they need no yes to
 * marketing (the owner's decision, 1 Jan 2027). What comes after getting started is marketing.
 * Every guide, help page and prompt says this, so a change here changes them too.
 */
const classes = (pools: readonly ContentPool[]) => pools.flatMap((p) => p.items.map((i) => [i.id, i.messageClass]));

describe("the class of each template's emails", () => {
  it("makes every getting started email a service email", () => {
    expect(classes(buildProductOnboardingDraft(SANDBOX_CATALOG).pools)).toEqual(
      ["w", "r1", "r2", "q", "e1", "e2", "e3", "e4", "l"].map((id) => [id, "service"]),
    );
  });

  it("keeps every follow on email marketing, for people who said yes", () => {
    const first = buildProductOnboardingDraft(SANDBOX_CATALOG);
    const next = buildFollowOnDraft({ afterJourneyId: "lcj_first", from: { name: "Onboarding", settings: first.settings } });
    expect(new Set(classes(next.pools).map(([, c]) => c))).toEqual(new Set(["marketing"]));
    expect(next.settings.entry).toMatchObject({ requireMarketingConsent: true });
  });

  it("tells the writer of a service email to help and never sell, and leaves marketing ones as they were", async () => {
    const prompts: Record<"onboarding" | "followOn", string[]> = { onboarding: [], followOn: [] };
    const connection = { name: "Fernhill", catalog: SANDBOX_CATALOG };
    const first = buildProductOnboardingDraft(SANDBOX_CATALOG);
    await architectLifecycleDraft({ connection, usage: NO_USAGE, generate: async (p) => (prompts.onboarding.push(p), null) });
    await architectLifecycleDraft({
      connection,
      usage: NO_USAGE,
      template: "follow_on",
      after: { journeyId: "lcj_first", name: "Onboarding", settings: first.settings, sent: [] },
      generate: async (p) => (prompts.followOn.push(p), null),
    });
    expect(prompts.onboarding).toHaveLength(9);
    for (const p of prompts.onboarding) expect(p).toMatch(/Its job: .+\. A service email: it helps them use what they signed up for\. No selling, no offers, no upgrades\.\n/);
    expect(prompts.followOn.length).toBeGreaterThan(0);
    for (const p of prompts.followOn) expect(p).not.toContain("A service email");
  });
});
