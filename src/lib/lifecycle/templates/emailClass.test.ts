import { describe, it, expect } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import { SANDBOX_CATALOG } from "@/lib/connect/sandbox";
import type { ContentPool } from "@/lib/types/lifecycle";
import { architectLifecycleDraft, keepMarketing } from "../architect";
import { marketingAfterWelcome } from "../testing/fixtures";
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

  describe("a journey that exists, rebuilt from the template", () => {
    const connection = { name: "Fernhill", catalog: SANDBOX_CATALOG };
    const fresh = buildProductOnboardingDraft(SANDBOX_CATALOG);
    const old = { ...fresh, pools: marketingAfterWelcome(fresh.pools) };

    it("keeps its marketing emails marketing, and their writer isn't told they're service", async () => {
      const prompts: string[] = [];
      const r = await architectLifecycleDraft({ connection, usage: NO_USAGE, current: old, generate: async (p) => (prompts.push(p), null) });
      if ("error" in r) throw new Error(r.detail);
      expect(classes(r.draft.pools)).toEqual(classes(old.pools));
      expect(prompts.filter((p) => p.includes("A service email"))).toHaveLength(1);
    });

    it("keeps an email that comes back into a marketing pool marketing, and a journey for people with consent theirs", () => {
      const short = {
        pools: old.pools.map((p) => (p.id === "reminders" ? { ...p, items: p.items.slice(0, 1) } : p)),
        settings: { ...old.settings, entry: { requireMarketingConsent: true } },
      };
      const kept = keepMarketing(fresh, short);
      expect(kept.pools.find((p) => p.id === "reminders")!.items.map((i) => i.messageClass)).toEqual(["marketing", "marketing", "marketing"]);
      expect(kept.settings.entry).toMatchObject({ requireMarketingConsent: true });
    });

    it("makes an email marketing when the brand had deleted its pool, or had only pools of its own", () => {
      const deleted = { ...old, pools: old.pools.filter((p) => p.id !== "recap" && p.id !== "last_note") };
      expect(classes(keepMarketing(fresh, deleted).pools)).toEqual(classes(old.pools));
      const own = { ...old, pools: [{ id: "pool_k3x9", label: "Ours", items: [{ ...fresh.pools[0]!.items[0]!, id: "hello", messageClass: "marketing" as const }] }] };
      expect(new Set(classes(keepMarketing(fresh, own).pools).map(([, c]) => c))).toEqual(new Set(["marketing"]));
    });

    it("keeps one a brand made service as service, and leaves a new journey's emails as the template has them", () => {
      const mixed = { ...old, pools: old.pools.map((p) => ({ ...p, items: p.items.map((i) => (i.id === "r1" ? { ...i, messageClass: "service" as const } : i)) })) };
      expect(Object.fromEntries(classes(keepMarketing(fresh, mixed).pools))).toMatchObject({ w: "service", r1: "service", r2: "marketing", e1: "marketing" });
      expect(keepMarketing(fresh, fresh)).toEqual(fresh);
    });
  });
});
