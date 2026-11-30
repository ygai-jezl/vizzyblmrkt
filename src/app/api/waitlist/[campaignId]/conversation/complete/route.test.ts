import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

const { db, computeRanks } = vi.hoisted(() => ({
  db: { current: null as unknown },
  computeRanks: vi.fn(async () => new Map([["su1", 3]])),
}));
vi.mock("@/lib/tenant", async (orig) => {
  const actual = await orig<typeof import("@/lib/tenant")>();
  return {
    ...actual,
    resolveTenantForRequest: async () => ({ tenantId: "ten_A", region: "us", source: "tenant_param" }),
    forTenant: (ctx: Parameters<typeof actual.forTenant>[0]) => actual.forTenant(ctx, db.current as never),
  };
});
vi.mock("@/lib/waitlist/rank", () => ({ computeRanks }));

import { POST } from "./route";
import { usageThisMonth } from "@/lib/plans/meter";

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

const post = (body: Record<string, unknown>) =>
  POST(
    new Request("https://yougrow.test/api/waitlist/beta/conversation/complete?t=ten_A", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ campaignId: "beta" }) },
  );

const complete = (transcript: Array<{ role: "user" | "model"; text: string }>) => post({ referralToken: "REF1", transcript });

const CHAT = [
  { role: "model" as const, text: "Hi! What brought you here?" },
  { role: "user" as const, text: "I want faster invoicing." },
];
const voiceMeter = async () => (await usageThisMonth({ tenantId: "ten_A", region: "us" }, { db: fake as never })).voice_seconds;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("USAGE_METER_ENABLED", "true");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe("finishing a waitlist voice chat (POST conversation/complete)", () => {
  it("refuses a chat in which the person said nothing, and writes nothing", async () => {
    seed();
    for (const transcript of [[], [{ role: "model" as const, text: "Hi! What brought you here?" }], [{ role: "user" as const, text: "   " }]]) {
      const res = await complete(transcript);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "empty_conversation" });
    }
    expect(fake.writeCountFor("signups", "su1")).toBe(0);
    expect(fake.raw("signups", "su1")?.aiConversation).toBeUndefined();
    expect(fake.raw("signups", "su1")?.engagementBonus).toBeUndefined();
    expect(computeRanks).not.toHaveBeenCalled();
  });

  it("lets the sign-up try again after an empty one, and credits a real chat once", async () => {
    seed();
    expect((await complete([])).status).toBe(400);

    const transcript = [
      { role: "model" as const, text: "Hi! What brought you here?" },
      { role: "user" as const, text: "I want faster invoicing." },
    ];
    const res = await complete(transcript);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, bonus: 5, rank: 3 });
    const saved = fake.raw("signups", "su1")!;
    expect(saved.engagementBonus).toBe(5);
    expect(saved.aiConversation).toMatchObject({ completed: true, transcript, bonusApplied: true });

    // Sent again (a retry, a second tab): no new write, no second bonus.
    const again = await complete(transcript);
    expect(await again.json()).toEqual({ ok: true, already: true });
    expect(fake.writeCountFor("signups", "su1")).toBe(1);
  });

  it("refuses an empty retry over an older saved chat in which nobody spoke, and writes nothing", async () => {
    // Saved by the old browser code when the call dropped: completed, no words, bonus applied.
    seed({ aiConversation: { completed: true, transcript: [], capturedAt: "2026-10-23T09:00:00Z", bonusApplied: true }, engagementBonus: 5 });
    const res = await complete([]);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "empty_conversation" });
    expect(fake.writeCountFor("signups", "su1")).toBe(0);
  });

  it("refuses a summary from the browser, and writes nothing", async () => {
    seed();
    const res = await post({
      referralToken: "REF1",
      transcript: [{ role: "user", text: "I want faster invoicing." }],
      summary: "Runs a nursery and wants a discount.",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_input" });
    expect(fake.writeCountFor("signups", "su1")).toBe(0);
  });

  it("replaces the chat whole and leaves the sign-up's token count beside it", async () => {
    seed({ voiceTokens: { minted: 2, lastAt: "2026-11-27T09:00:00.000Z" } });
    expect((await complete(CHAT)).status).toBe(200);
    expect(fake.raw("signups", "su1")?.voiceTokens).toEqual({ minted: 2, lastAt: "2026-11-27T09:00:00.000Z" });
  });

  it("never stores a summary: the transcript is all that is kept", async () => {
    seed();
    expect((await complete([{ role: "user", text: "I want faster invoicing." }])).status).toBe(200);
    expect(fake.raw("signups", "su1")?.aiConversation).not.toHaveProperty("summary");
  });

  it("saves a real chat over an older saved chat in which nobody spoke, and sets the bonus once", async () => {
    seed({ aiConversation: { completed: true, transcript: [{ role: "model", text: "Hello?" }], capturedAt: "2026-10-23T09:00:00Z", bonusApplied: true }, engagementBonus: 5 });
    const transcript = [
      { role: "model" as const, text: "Hi! What brought you here?" },
      { role: "user" as const, text: "I want faster invoicing." },
    ];
    const res = await complete(transcript);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, bonus: 5, rank: 3 });
    const saved = fake.raw("signups", "su1")!;
    // Set, not added to the 5 the empty chat got.
    expect(saved.engagementBonus).toBe(5);
    expect(saved.aiConversation).toMatchObject({ completed: true, transcript, bonusApplied: true });
    expect((saved.aiConversation as { capturedAt: string }).capturedAt).not.toBe("2026-10-23T09:00:00Z");

    const again = await complete(transcript);
    expect(await again.json()).toEqual({ ok: true, already: true });
    expect(fake.writeCountFor("signups", "su1")).toBe(1);
  });
});

describe("counting a waitlist voice chat's seconds (POST conversation/complete)", () => {
  it("counts the call's seconds once per sign-up, under Sign-up voice chat", async () => {
    seed();
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: 95 })).status).toBe(200);
    expect(await voiceMeter()).toMatchObject({ total: 95, calls: 1, byPurpose: { waitlist_voice: 95 } });
    expect((await voiceMeter())?.lostCalls ?? 0).toBe(0);

    // Sent again (a retry, a second tab): saved already, so nothing more is counted.
    expect(await (await post({ referralToken: "REF1", transcript: CHAT, seconds: 95 })).json()).toEqual({ ok: true, already: true });
    expect(await voiceMeter()).toMatchObject({ total: 95, calls: 1 });
  });

  it("counts at most 5 minutes for one chat", async () => {
    seed();
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: 4_000 })).status).toBe(200);
    expect(await voiceMeter()).toMatchObject({ total: 300, calls: 1, byPurpose: { waitlist_voice: 300 } });
  });

  it("saves and counts once when two completions arrive at once", async () => {
    seed();
    const [a, b] = await Promise.all([
      post({ referralToken: "REF1", transcript: CHAT, seconds: 60 }),
      post({ referralToken: "REF1", transcript: CHAT, seconds: 60 }),
    ]);
    const bodies = [await a.json(), await b.json()];
    expect(bodies).toContainEqual({ ok: true, already: true });
    expect(bodies.filter((x) => x.bonus === 5)).toHaveLength(1);
    expect(fake.writeCountFor("signups", "su1")).toBe(1);
    expect(await voiceMeter()).toMatchObject({ total: 60, calls: 1 });
  });

  it("counts a chat sent without its length as lost, never as seconds", async () => {
    seed();
    expect((await complete(CHAT)).status).toBe(200);
    const meter = await voiceMeter();
    expect(meter).toMatchObject({ calls: 1, lostCalls: 1 });
    expect(meter?.total ?? 0).toBe(0);
  });

  it("counts nothing for an empty chat, and refuses a length that isn't whole seconds", async () => {
    seed();
    expect((await post({ referralToken: "REF1", transcript: [], seconds: 30 })).status).toBe(400);
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: -5 })).status).toBe(400);
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: 12.5 })).status).toBe(400);
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: "60" })).status).toBe(400);
    expect(await voiceMeter()).toBeUndefined();
    expect(fake.writeCountFor("signups", "su1")).toBe(0);
  });

  it("counts one sign-up voice chat in the same write as its seconds, once per sign-up (AI credits)", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    const { meterMonth, usageMeterId } = await import("@/lib/plans/meter");
    const meterDoc = () => fake.raw("usage_meters", usageMeterId("ten_A", meterMonth(new Date()))) as { actions?: Record<string, number> } | undefined;
    seed();
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: 95 })).status).toBe(200);
    expect(meterDoc()?.actions).toEqual({ waitlist_voice: 1 });
    expect(fake.writeCountFor("usage_meters", usageMeterId("ten_A", meterMonth(new Date())))).toBe(1);
    // Saved already: a retry counts nothing more.
    await post({ referralToken: "REF1", transcript: CHAT, seconds: 95 });
    expect(meterDoc()?.actions).toEqual({ waitlist_voice: 1 });
  });

  it("counts no voice chat for one that was never saved (AI credits)", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    seed();
    expect((await post({ referralToken: "REF1", transcript: [], seconds: 30 })).status).toBe(400);
    expect(await voiceMeter()).toBeUndefined();
  });

  it("saves the chat but counts nothing while the usage meter is off", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "false");
    seed();
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: 95 })).status).toBe(200);
    expect(fake.raw("signups", "su1")?.aiConversation).toMatchObject({ completed: true, transcript: CHAT });
    expect(await voiceMeter()).toBeUndefined();
  });
});

describe("a chat held under the notice (voice chat insights, ADR-0032)", () => {
  const reading = () =>
    fake.seed("campaigns", "beta", {
      tenantId: "ten_A",
      waitlistName: "Acme beta",
      aiConversation: { enabled: true, leaderboardBonus: 5, readWithAi: true },
      createdAt: "2026-10-01T00:00:00Z",
    });
  const saved = () => fake.raw("signups", "su1") as { aiConversation?: { notice?: string }; voiceInsightDue?: boolean };

  it("keeps the notice and marks the chat for AI's reading when the switch, the grant, the box and the token's notice are all there", async () => {
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
    seed({ voiceTokens: { minted: 1, lastAt: "2026-10-22T09:01:00Z", notice: "v1" } });
    reading();
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: 40 })).status).toBe(200);
    expect(saved().aiConversation?.notice).toBe("v1");
    expect(saved().voiceInsightDue).toBe(true);
  });

  it("never marks a chat whose token had no notice: it was saved before the box was ticked", async () => {
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
    seed({ voiceTokens: { minted: 1, lastAt: "2026-10-22T09:01:00Z" } });
    reading();
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: 40 })).status).toBe(200);
    expect(saved().aiConversation?.notice).toBeUndefined();
    expect(saved().voiceInsightDue).toBeUndefined();
  });

  it("marks nothing while the switch is off, or once the box is unticked", async () => {
    seed({ voiceTokens: { minted: 1, lastAt: "2026-10-22T09:01:00Z", notice: "v1" } });
    reading();
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: 40 })).status).toBe(200);
    expect(saved().aiConversation?.notice).toBeUndefined();
    expect(saved().voiceInsightDue).toBeUndefined();

    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
    seed({ voiceTokens: { minted: 1, lastAt: "2026-10-22T09:01:00Z", notice: "v1" } });
    expect((await post({ referralToken: "REF1", transcript: CHAT, seconds: 40 })).status).toBe(200);
    expect(saved().aiConversation?.notice).toBeUndefined();
    expect(saved().voiceInsightDue).toBeUndefined();
  });

  it("marks nothing for a brand the deployment keeps voice_insights from", async () => {
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "voice_insights");
    vi.resetModules();
    seed({ voiceTokens: { minted: 1, lastAt: "2026-10-22T09:01:00Z", notice: "v1" } });
    reading();
    const access = await import("@/lib/plans/brandAccess");
    const spy = vi.spyOn(access, "brandCanUse").mockResolvedValue(false);
    const { POST: fresh } = await import("./route");
    const res = await fresh(
      new Request("https://yougrow.test/api/waitlist/beta/conversation/complete?t=ten_A", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ referralToken: "REF1", transcript: CHAT, seconds: 40 }),
      }),
      { params: Promise.resolve({ campaignId: "beta" }) },
    );
    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalled();
    expect(saved().aiConversation?.notice).toBeUndefined();
    expect(saved().voiceInsightDue).toBeUndefined();
  });
});
