import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateAuthTokenParameters } from "@google/genai";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

const { db, create, live, isRateLimited, brand, voice } = vi.hoisted(() => {
  const create = vi.fn(async (_params: unknown) => ({ name: "auth_tokens/abc" }));
  return {
    db: { current: null as unknown },
    create,
    live: { current: { authTokens: { create } } as unknown },
    isRateLimited: vi.fn(async (_subject: string, _config: unknown) => false),
    // The brand's registry record, for the per brand check with AI credits (decision 34).
    brand: { current: { id: "ten_A", orgPlan: "free", grantedFeatures: [] as string[] } as Record<string, unknown> },
    // The brand's voice, as text. Null: it hasn't written one.
    voice: { current: null as string | null },
  };
});
vi.mock("@/lib/tenant", async (orig) => {
  const actual = await orig<typeof import("@/lib/tenant")>();
  return {
    ...actual,
    resolveTenantForRequest: async () => ({ tenantId: "ten_A", region: "us", source: "tenant_param" }),
    forTenant: (ctx: Parameters<typeof actual.forTenant>[0]) => actual.forTenant(ctx, db.current as never),
    getTenantById: async () => brand.current,
    isRateLimited,
  };
});
vi.mock("@/lib/agents/gemini", () => ({ getLiveTokenClient: () => live.current }));
vi.mock("@/lib/content/create/activeBrandVoice", () => ({ activeBrandVoiceText: async () => voice.current }));

import { POST } from "./route";
import { LIVE_MODEL } from "@/lib/agents/liveConversation";
import { languageDirective } from "@/lib/i18n/locale";
import { brandMapDocId } from "@/lib/types/brandMap";

let fake: FakeFirestore;

function seed(signup: Record<string, unknown> = {}) {
  fake = new FakeFirestore();
  fake.seed("campaigns", "beta", {
    tenantId: "ten_A",
    waitlistName: "Acme beta",
    aiConversation: { enabled: true, leaderboardBonus: 5 },
    createdAt: "2026-10-01T00:00:00Z",
  });
  fake.seed("signups", "su1", {
    tenantId: "ten_A",
    campaignId: "beta",
    email: "sam@example.com",
    status: "verified_active",
    referralToken: "REF1",
    createdAt: "2026-10-22T09:00:00Z",
    ...signup,
  });
  db.current = fake;
}

const token = () =>
  POST(
    new Request("https://yougrow.test/api/waitlist/beta/conversation/token?t=ten_A", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ referralToken: "REF1" }),
    }),
    { params: Promise.resolve({ campaignId: "beta" }) },
  );

const minted = () => (fake.raw("signups", "su1")?.voiceTokens as { minted?: number } | undefined)?.minted ?? 0;

beforeEach(() => {
  vi.clearAllMocks();
  live.current = { authTokens: { create } };
  isRateLimited.mockResolvedValue(false);
  brand.current = { id: "ten_A", orgPlan: "free", grantedFeatures: [] };
  voice.current = null;
});
afterEach(() => vi.unstubAllEnvs());

describe("who the voice chat is told the launch is for (Work task 87)", () => {
  const told = async () => {
    expect((await token()).status).toBe(200);
    return String((create.mock.calls.at(-1)![0] as CreateAuthTokenParameters).config!.liveConnectConstraints!.config!.systemInstruction);
  };
  const strategy = { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 10000, targetAudience: "DEVELOPERS_TECHNICAL_FOUNDERS", brandTone: "TECHNICAL_PEER" };

  it("is the people on the brand map until a person picks, and never the developers nobody chose", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    seed();
    fake.seed("campaigns", "beta", { ...fake.raw("campaigns", "beta")!, strategy });
    expect(await told()).not.toMatch(/developer|DEVELOPERS|TECHNICAL|<audience>/);
    fake.seed("brand_maps", brandMapDocId("ten_A"), { tenantId: "ten_A", rev: 1, names: [{ id: "n_owners01", name: "Dog owners", kind: "audience" }] });
    expect(await told()).toContain("<audience>\nDog owners\n</audience>");
    fake.seed("campaigns", "beta", { ...fake.raw("campaigns", "beta")!, strategy: { ...strategy, chosen: ["audience", "tone"] } });
    const picked = await told();
    expect(picked).toContain("Target audience: developers and technical founders");
    expect(picked).not.toContain("Dog owners");
  });

  it("comes with the brand's voice and the launch's language", async () => {
    voice.current = "Warm and plain";
    seed();
    fake.seed("campaigns", "beta", { ...fake.raw("campaigns", "beta")!, strategy: { ...strategy, defaultLocale: "fr" } });
    const said = await told();
    expect(said).toContain("<brand_voice>\nWarm and plain\n</brand_voice>");
    expect(said).toContain(languageDirective("fr"));
  });

  it("still opens the chat when the brand map can't be read, and leaves out who it's for", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    seed();
    fake.seed("brand_maps", brandMapDocId("ten_A"), { tenantId: "ten_A", names: "not a map" });
    expect(await told()).not.toMatch(/<audience>|Target audience/);
    expect(warn).toHaveBeenCalledWith("[ideas] the brand map couldn't be read, so what we write leaves out who the idea is for");
    warn.mockRestore();
  });
});

describe("the sign-up voice chat per brand, with AI credits (decision 34)", () => {
  const plansOn = () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("USAGE_METER_ENABLED", "true");
  };

  it("keeps it for a Free or Pro brand while AI_CREDITS_ENABLED is off, whatever is held back", async () => {
    plansOn();
    vi.stubEnv("GRANTED_ONLY_FEATURES", "waitlist_voice");
    for (const plan of ["free", "pro"]) {
      seed();
      brand.current = { id: "ten_A", orgPlan: plan, grantedFeatures: [] };
      expect((await token()).status, plan).toBe(200);
    }
  });

  it("refuses a brand that may not use it with AI credits on, before minting or counting anything", async () => {
    plansOn();
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "waitlist_voice");
    seed();
    const res = await token();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_included" });
    expect(create).not.toHaveBeenCalled();
    expect(minted()).toBe(0);
    // Granted to the brand: a token, and still nothing counted as a voice chat at the mint.
    brand.current = { id: "ten_A", orgPlan: "free", grantedFeatures: ["waitlist_voice"] };
    expect((await token()).status).toBe(200);
    expect(fake.dump("usage_meters")).toEqual([]);
  });
});

describe("starting a waitlist voice chat (POST conversation/token)", () => {
  it("mints a single-use token that locks the model and the config, with no session resumption", async () => {
    seed();
    const res = await token();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: "auth_tokens/abc", model: LIVE_MODEL });
    const { config } = create.mock.calls[0]![0] as CreateAuthTokenParameters;
    expect(config?.uses).toBe(1);
    expect(config?.httpOptions).toEqual({ apiVersion: "v1alpha" });
    expect(config?.liveConnectConstraints?.model).toBe(LIVE_MODEL);
    const locked = config?.liveConnectConstraints?.config;
    expect(locked?.responseModalities).toEqual(["AUDIO"]);
    expect(locked?.systemInstruction).toEqual(expect.stringContaining("Acme beta"));
    expect(locked).not.toHaveProperty("sessionResumption");
    expect(locked).not.toHaveProperty("speechConfig");
  });

  it("lets the chat send for 5 minutes, above the widget's own 3, and start within 1", async () => {
    seed();
    const before = Date.now();
    await token();
    const after = Date.now();
    const { config } = create.mock.calls[0]![0] as CreateAuthTokenParameters;
    const sendFor = Date.parse(String(config?.expireTime));
    expect(sendFor).toBeGreaterThanOrEqual(before + 5 * 60_000);
    expect(sendFor).toBeLessThanOrEqual(after + 5 * 60_000);
    const startWithin = Date.parse(String(config?.newSessionExpireTime));
    expect(startWithin).toBeGreaterThanOrEqual(before + 60_000);
    expect(startWithin).toBeLessThanOrEqual(after + 60_000);
  });

  it("says the chat is already done for a sign-up that finished one", async () => {
    seed({
      aiConversation: {
        completed: true,
        transcript: [{ role: "model", text: "Hi! What brought you here?" }, { role: "user", text: "Faster invoicing." }],
        capturedAt: "2026-10-23T09:00:00Z",
        bonusApplied: true,
      },
    });
    const res = await token();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already_completed" });
    expect(create).not.toHaveBeenCalled();
  });

  it("starts a new chat for a sign-up whose saved chat had no words from them", async () => {
    // Saved by the old browser code when the call dropped.
    seed({ aiConversation: { completed: true, transcript: [], capturedAt: "2026-10-23T09:00:00Z", bonusApplied: true }, engagementBonus: 5 });
    const res = await token();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ token: "auth_tokens/abc", model: LIVE_MODEL });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("says voice is unavailable when no Live key is set, or Google gives no token", async () => {
    seed();
    live.current = null;
    expect((await token()).status).toBe(503);
    live.current = { authTokens: { create } };
    create.mockRejectedValueOnce(new Error("refused"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await token();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable" });
  });
});

describe("how many voice chat tokens a sign-up and a brand get (POST conversation/token)", () => {
  it("gives one sign-up at most 3 tokens, and refuses a fourth with 429 before asking Google", async () => {
    seed();
    for (let i = 1; i <= 3; i++) {
      expect((await token()).status).toBe(200);
      expect(minted()).toBe(i);
    }
    const fourth = await token();
    expect(fourth.status).toBe(429);
    expect(await fourth.json()).toEqual({ error: "too_many_tokens" });
    expect(create).toHaveBeenCalledTimes(3);
    expect(minted()).toBe(3);
    // A sign-up that has had its tokens never uses up the brand's limit.
    expect(isRateLimited).toHaveBeenCalledTimes(3);
  });

  it("keeps the count beside the chat, with when the last token went", async () => {
    seed();
    await token();
    expect(fake.raw("signups", "su1")).toMatchObject({ voiceTokens: { minted: 1, lastAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) } });
    expect(fake.raw("signups", "su1")?.aiConversation).toBeUndefined();
  });

  it("counts two mints at once as two", async () => {
    seed({ voiceTokens: { minted: 1, lastAt: "2026-11-27T09:00:00.000Z" } });
    const [a, b] = await Promise.all([token(), token()]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(minted()).toBe(3);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("never lets mints at once pass the cap together", async () => {
    seed({ voiceTokens: { minted: 2, lastAt: "2026-11-27T09:00:00.000Z" } });
    const statuses = (await Promise.all([token(), token(), token()])).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 429, 429]);
    expect(minted()).toBe(3);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("refuses with 429 when the brand has had its chats for now, and counts nothing", async () => {
    seed();
    isRateLimited.mockResolvedValue(true);
    const res = await token();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate_limited" });
    expect(create).not.toHaveBeenCalled();
    expect(minted()).toBe(0);
    expect(isRateLimited).toHaveBeenCalledWith("tenant:ten_A", { prefix: "waitlist_voice_token", burstLimit: 20, hourlyLimit: 200 });
  });

  it("gives the try back when Google gives no token", async () => {
    seed();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    create.mockRejectedValueOnce(new Error("refused"));
    expect((await token()).status).toBe(503);
    expect(minted()).toBe(0);
    create.mockResolvedValueOnce({ name: "" });
    expect((await token()).status).toBe(503);
    expect(minted()).toBe(0);
    expect((await token()).status).toBe(200);
    expect(minted()).toBe(1);
  });

  it("counts nothing when no Live key is set", async () => {
    seed();
    live.current = null;
    expect((await token()).status).toBe(503);
    expect(minted()).toBe(0);
    expect(isRateLimited).not.toHaveBeenCalled();
  });
});

describe("the notice the widget showed (voice chat insights, ADR-0032)", () => {
  const withNotice = (notice?: string) =>
    POST(
      new Request("https://yougrow.test/api/waitlist/beta/conversation/token?t=ten_A", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ referralToken: "REF1", ...(notice ? { notice } : {}) }),
      }),
      { params: Promise.resolve({ campaignId: "beta" }) },
    );
  const reading = () =>
    fake.seed("campaigns", "beta", {
      tenantId: "ten_A",
      waitlistName: "Acme beta",
      aiConversation: { enabled: true, leaderboardBonus: 5, readWithAi: true },
      createdAt: "2026-10-01T00:00:00Z",
    });
  const kept = () => (fake.raw("signups", "su1")?.voiceTokens as { notice?: string } | undefined)?.notice;
  afterEach(() => vi.unstubAllEnvs());

  it("keeps the version on the sign-up while it is the one in force", async () => {
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
    seed();
    reading();
    expect((await withNotice("v1")).status).toBe(200);
    expect(kept()).toBe("v1");
    // A later token without it (the page no longer showed it) clears it.
    expect((await withNotice()).status).toBe(200);
    expect(kept()).toBeUndefined();
  });

  it("keeps nothing while the switch is off, the box is unticked, or the version isn't the one in force", async () => {
    seed();
    reading();
    expect((await withNotice("v1")).status).toBe(200);
    expect(kept()).toBeUndefined();
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
    seed();
    expect((await withNotice("v1")).status).toBe(200);
    expect(kept()).toBeUndefined();
    reading();
    expect((await withNotice("v0")).status).toBe(200);
    expect(kept()).toBeUndefined();
  });

  it("refuses a notice longer than a version", async () => {
    seed();
    expect((await withNotice("v1".repeat(10))).status).toBe(400);
  });
});
