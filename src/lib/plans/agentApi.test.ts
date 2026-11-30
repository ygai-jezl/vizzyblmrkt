import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { MEANINGS, numberKeys } from "@/lib/metrics/meanings";
import type { TenantContext } from "@/lib/tenant/types";
import { agentUsage } from "./agentApi";
import type { UsageSummary } from "./usage";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "agent", userId: "u1", role: "admin" };

const summary = (over: Partial<UsageSummary> = {}): UsageSummary =>
  ({
    month: "2026-11",
    plansOn: true,
    plan: "pro",
    thisBrand: {} as never,
    organisation: null,
    brands: null,
    allowances: null,
    features: [],
    monthly: [
      { feature: "next_up", label: "Next up", used: 12, limit: 100, from: "default", included: true, needs: null, byPurpose: { get_from_google: 9, autopilot: 3 } },
      { feature: "web_searches", label: "Web searches for research", unit: "searches", used: 140, limit: 1500, from: "plan", included: true, needs: null, byPurpose: { blog_research: 120, brand_map_research: 20 } },
      { feature: "model_tokens", label: "AI model use", unit: "tokens", used: 250_000, limit: null, from: null, included: true, needs: null, byPurpose: { blog_write: 200_000, vizzy_chat: 50_000 }, byModel: { "gemini-3.8-flash": 250_000 } },
    ],
    ...over,
  }) as UsageSummary;

describe("get_usage", () => {
  it("gives each row with what's left and what used it, every number with a meaning", async () => {
    const r = await agentUsage(ctx, { summary: async () => summary() });
    const body = r.body as { thisBrand: Array<Record<string, unknown>>; meanings: Record<string, unknown> };
    expect(r.status).toBe(200);
    expect(body.thisBrand.find((x) => x.key === "web_searches")).toMatchObject({
      usedThisMonth: 140,
      monthlyLimit: 1500,
      leftThisMonth: 1360,
      byFeature: [
        { feature: "Blog research", usedThisMonth: 120 },
        { feature: "Brand map research", usedThisMonth: 20 },
      ],
    });
    expect(body.thisBrand.find((x) => x.key === "model_tokens")).toMatchObject({ monthlyLimit: null, leftThisMonth: null, byModel: [{ model: "gemini-3.8-flash", usedThisMonth: 250_000 }] });
    // The contract: every number in the answer has a meaning, and nothing else is a number.
    for (const key of numberKeys(r.body)) expect(MEANINGS, key).toHaveProperty(key);
    expect(Object.keys(body.meanings).sort()).toEqual(["leftThisMonth", "monthlyLimit", "usedThisMonth"]);
  });

  it("names what used model time in a month counted before and after the writing split, and keeps a key it doesn't know", async () => {
    const model = (byPurpose: Record<string, number>) =>
      summary({ monthly: [{ feature: "model_tokens", label: "AI model use", unit: "tokens", used: 1000, limit: null, from: null, included: true, needs: null, byPurpose }] });
    const r = await agentUsage(ctx, {
      summary: async () => model({ content_write: 500, content_email: 200, content_hub: 150, content_brief: 80, content_angle: 50, retired_feature: 20 }),
    });
    const rows = (r.body as { thisBrand: Array<{ key: string; byFeature: unknown }> }).thisBrand;
    expect(rows.find((x) => x.key === "model_tokens")?.byFeature).toEqual([
      { feature: "Writing posts", usedThisMonth: 500 },
      { feature: "Writing workflow emails", usedThisMonth: 200 },
      { feature: "Writing hub content", usedThisMonth: 150 },
      { feature: "Writing briefs", usedThisMonth: 80 },
      { feature: "Suggesting angles", usedThisMonth: 50 },
      { feature: "retired_feature", usedThisMonth: 20 },
    ]);
    // Tokens counted before the split sit under content_write, so the note says Writing posts may hold them.
    expect((r.body as { note: string }).note).toMatch(/before workflow writing was split .*Writing posts also holds the workflow emails, hub content, briefs and angles/);
  });

  it("adds the organisation's totals only when the summary has them (owners)", async () => {
    const plain = await agentUsage(ctx, { summary: async () => summary() });
    expect(plain.body).not.toHaveProperty("organisation");
    const owner = await agentUsage(ctx, {
      summary: async () =>
        summary({
          organisation: { id: "org_1", name: "Acme", plan: "pro", planSince: "", owner: true, view: "organisation" },
          brands: [{ id: "ten_A", name: "Acme", region: "us", status: "active", isThis: true } as never],
          organisationResources: [{ resource: "web_searches", label: "Web searches for research", unit: "searches", used: 400 }],
        }),
    });
    expect(owner.body).toMatchObject({ organisation: { name: "Acme", brandNames: ["Acme"], thisMonth: [{ key: "web_searches", usedThisMonth: 400 }] } });
  });

  it("splits AI model use into tokens read, written, thinking and cached, each with its meaning", async () => {
    const plain = (await agentUsage(ctx, { summary: async () => summary() })).body as { note: string; thisBrand: Array<Record<string, unknown>> };
    // A month with no kinds yet: no split, and no sentence about it.
    expect(plain.thisBrand.find((x) => x.key === "model_tokens")).not.toHaveProperty("byKind");
    expect(plain.note).not.toContain("byKind");

    const split = summary();
    split.monthly[2] = { ...split.monthly[2]!, used: 1_200_000, byPurpose: { blog_write: 900_000, vizzy_chat: 300_000 }, byKind: { input: 900_000, output: 200_000, thinking: 100_000, cached: 50_000 } };
    split.monthly.push({ feature: "embedding_tokens", label: "Search vectors", unit: "tokens", used: 42_000, limit: null, from: null, included: true, needs: null, byPurpose: { search_index: 40_000, search_lookup: 2000 }, byModel: { "gemini-embedding-001": 42_000 } });
    const r = await agentUsage(ctx, { summary: async () => split });
    const body = r.body as { note: string; thisBrand: Array<Record<string, unknown>>; meanings: Record<string, { name: string }> };
    expect(body.thisBrand.find((x) => x.key === "model_tokens")).toMatchObject({
      usedThisMonth: 1_200_000,
      byKind: { inputTokens: 900_000, outputTokens: 200_000, thinkingTokens: 100_000, cachedTokens: 50_000 },
    });
    expect(body.thisBrand.find((x) => x.key === "embedding_tokens")).toMatchObject({
      label: "Search vectors",
      usedThisMonth: 42_000,
      monthlyLimit: null,
      byFeature: [
        { feature: "Keeping search up to date", usedThisMonth: 40_000 },
        { feature: "Finding by meaning", usedThisMonth: 2000 },
      ],
    });
    for (const key of numberKeys(r.body)) expect(MEANINGS, key).toHaveProperty(key);
    expect(Object.keys(body.meanings).sort()).toEqual(["cachedTokens", "inputTokens", "leftThisMonth", "monthlyLimit", "outputTokens", "thinkingTokens", "usedThisMonth"]);
    expect(body.meanings.inputTokens!.name).toBe("Tokens read");
    expect(body.note).toContain("cachedTokens the part of inputTokens read from a cache");
    expect(body.note).toContain("Search vectors counts the tokens the embedding models read");
    expect(dashesIn(body.note)).toEqual([]);
    expect(aiTellsIn(body.note)).toEqual([]);
  });

  it("gives an organisation's owners its brands' token kinds added up", async () => {
    const r = await agentUsage(ctx, {
      summary: async () =>
        summary({
          organisation: { id: "org_1", name: "Acme", plan: "pro", planSince: "", owner: true, view: "organisation" },
          brands: [{ id: "ten_A", name: "Acme", region: "us", status: "active", isThis: true } as never],
          organisationResources: [
            { resource: "model_tokens", label: "AI model use", unit: "tokens", used: 3000, byKind: { input: 2000, output: 600, thinking: 400, cached: 100 } },
            { resource: "web_searches", label: "Web searches for research", unit: "searches", used: 400 },
          ],
        }),
    });
    const body = r.body as { note: string; organisation: { thisMonth: Array<Record<string, unknown>> }; meanings: Record<string, { grain: string; definition: string }> };
    // The same keys hold the organisation's sum: their meanings say so, so it is never read as one brand's.
    for (const key of ["inputTokens", "outputTokens", "thinkingTokens", "cachedTokens"]) {
      expect(body.meanings[key]?.grain, key).toContain("under organisation, all its brands");
      expect(body.meanings[key]?.definition, key).toContain("under organisation, all its brands");
    }
    expect(body.organisation.thisMonth).toEqual([
      { key: "model_tokens", label: "AI model use", unit: "tokens", usedThisMonth: 3000, byKind: { inputTokens: 2000, outputTokens: 600, thinkingTokens: 400, cachedTokens: 100 } },
      { key: "web_searches", label: "Web searches for research", unit: "searches", usedThisMonth: 400 },
    ]);
    // The brand's own row has no kinds here, so the sentence comes from the organisation's.
    expect(body.note).toContain("cachedTokens the part of inputTokens read from a cache");
    for (const key of numberKeys(r.body)) expect(MEANINGS, key).toHaveProperty(key);
  });

  it("explains the voice seconds only when their row is there", async () => {
    const plain = (await agentUsage(ctx, { summary: async () => summary() })).body as { note: string };
    expect(plain.note).not.toContain("Talk with Vizzy");
    const voice = summary();
    voice.monthly.push({ feature: "voice_seconds", label: "Voice conversations", unit: "seconds", used: 252, limit: null, from: null, included: true, needs: null, byPurpose: { onboarding_voice: 252 } });
    const withVoice = (await agentUsage(ctx, { summary: async () => voice })).body as { note: string; thisBrand: Array<Record<string, unknown>> };
    expect(withVoice.note).toContain("Voice conversations counts the seconds of each Talk with Vizzy call, from its start to its end, and of each sign-up voice chat");
    expect(withVoice.note).toContain("A sign-up voice chat is counted once per sign-up, when the chat is saved; a chat that is never saved");
    expect(withVoice.note).toContain("is not counted.");
    expect(withVoice.thisBrand.find((x) => x.key === "voice_seconds")).toMatchObject({ usedThisMonth: 252, byFeature: [{ feature: "Talk with Vizzy", usedThisMonth: 252 }] });
  });

  it("answers how many AI credits are left, by brand and by action, every number with a meaning (AI credits)", async () => {
    const r = await agentUsage(ctx, {
      summary: async () =>
        summary({
          organisation: { id: "org_ten_A", name: "Fernhill", plan: "ultra", planSince: "2026-11-01T00:00:00.000Z", owner: true, view: "organisation" },
          credits: {
            month: "2026-11",
            resetsOn: "2026-12-01",
            used: 215,
            limit: 1200,
            setForOrganisation: false,
            byBrand: [{ id: "ten_A", name: "Fernhill Plants", credits: 215, moved: false }],
            byAction: [
              { action: "blog_article", label: "Blog article", count: 3, each: 35, credits: 105 },
              { action: "vizzy_message", label: "Ask Vizzy", count: 21, each: 4, credits: 84 },
            ],
            thisBrand: 215,
            provisional: true,
          },
        }),
    });
    const body = r.body as { note: string; credits: Record<string, unknown>; meanings: Record<string, unknown> };
    expect(body.credits).toMatchObject({
      view: "organisation",
      resetsOn: "2026-12-01",
      charged: false,
      creditsUsedThisMonth: 215,
      creditAllowance: 1200,
      creditsLeft: 985,
      byBrand: [{ brand: "Fernhill Plants", movedOut: false, creditsUsedThisMonth: 215 }],
      byAction: [
        { action: "Blog article", actionsThisMonth: 3, creditsEach: 35, creditsUsedThisMonth: 105 },
        { action: "Ask Vizzy", actionsThisMonth: 21, creditsEach: 4, creditsUsedThisMonth: 84 },
      ],
    });
    for (const key of numberKeys(r.body)) expect(MEANINGS, key).toHaveProperty(key);
    for (const key of ["creditsUsedThisMonth", "creditAllowance", "creditsLeft", "actionsThisMonth", "creditsEach"]) expect(body.meanings, key).toHaveProperty(key);
    expect(body.note).toContain("Nothing is charged yet and nothing stops at the allowance.");
    expect(body.note).toContain("Free: setting up, Talk with Vizzy");
    expect(dashesIn(body.note)).toEqual([]);
    expect(aiTellsIn(body.note)).toEqual([]);
    expect(body.note).not.toContain("credits.view is brand");
    // Without credits: no block and no sentence.
    const plain = (await agentUsage(ctx, { summary: async () => summary() })).body as Record<string, unknown>;
    expect(plain).not.toHaveProperty("credits");
    expect(String(plain.note)).not.toContain("AI credits");
  });

  it("gives a member who isn't an owner only this brand's credits, with no total or allowance to misread as none (AI credits)", async () => {
    const r = await agentUsage(ctx, {
      summary: async () =>
        summary({
          organisation: { id: null, name: null, plan: "pro", planSince: "2026-11-01T00:00:00.000Z", owner: false, view: "brand" },
          credits: {
            month: "2026-11",
            resetsOn: "2026-12-01",
            used: null,
            limit: null,
            setForOrganisation: false,
            byBrand: null,
            byAction: [{ action: "waitlist_voice", label: "Voice chat on a sign-up page", count: 18, each: 20, credits: 360 }],
            thisBrand: 360,
            provisional: true,
          },
        }),
    });
    const body = r.body as { note: string; credits: Record<string, unknown> };
    expect(body.credits).toMatchObject({ view: "brand", thisBrand: { creditsUsedThisMonth: 360 }, byAction: [{ action: "Voice chat on a sign-up page", actionsThisMonth: 18, creditsUsedThisMonth: 360 }] });
    for (const key of ["creditsUsedThisMonth", "creditAllowance", "creditsLeft", "setForOrganisation", "byBrand"]) expect(body.credits, key).not.toHaveProperty(key);
    expect(body.note).toContain("shown only to its owners");
    expect(dashesIn(body.note)).toEqual([]);
    expect(aiTellsIn(body.note)).toEqual([]);
    for (const key of numberKeys(r.body)) expect(MEANINGS, key).toHaveProperty(key);
  });
});
