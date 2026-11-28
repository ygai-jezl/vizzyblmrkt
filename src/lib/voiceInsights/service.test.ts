import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { canSumUp, PASSED_OVER_MS, summarizeChat } from "./service";
import { LANE, runVoiceInsights } from "./tick";
import { VOICE_INSIGHT_TRIES } from "./read";

/** Made-up people only. */
const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const tenant = { id: "ten_A", tenantName: "Fernhill", region: "eu" } as unknown as Tenant;
const CHAT = [
  { role: "model", text: "What brought you here?" },
  { role: "user", text: "I mostly grow herbs on my balcony." },
];
const ANSWER = JSON.stringify({ points: [{ text: "Grows herbs on a balcony", quote: "grow herbs on my balcony" }], topics: [{ topic: "What they grow", quote: "grow herbs" }], fields: [] });

let db: FakeFirestore;
function seed(signup: Record<string, unknown> = {}, launch: Record<string, unknown> = {}) {
  db = new FakeFirestore();
  db.seed("tenants", "ten_A", { tenantName: "Fernhill", region: "eu" });
  db.seed("campaigns", "spring", {
    tenantId: "ten_A",
    waitlistName: "Spring sale",
    aiConversation: { enabled: true, leaderboardBonus: 0, readWithAi: true, probeTopics: ["What they grow"] },
    createdAt: "2026-11-01T00:00:00Z",
    ...launch,
  });
  db.seed("signups", "su1", {
    tenantId: "ten_A",
    campaignId: "spring",
    firstName: "Alex",
    email: "alex@example.com",
    status: "verified_active",
    referralToken: "R1",
    aiConversation: { completed: true, transcript: CHAT, capturedAt: "2026-11-28T09:00:00.000Z", bonusApplied: false, notice: "v1" },
    voiceInsightDue: true,
    createdAt: "2026-11-28T08:00:00Z",
    ...signup,
  });
}
const signup = () => db.raw("signups", "su1") as { aiConversation: { insight?: { state: string; tries: number; summary: string; topics: string[] } }; voiceInsightDue?: boolean };
const deps = (generate: () => Promise<string | null>) => ({ db: db as never, tenant, generate: vi.fn(generate), nowMs: Date.parse("2026-11-28T09:05:00Z") });

beforeEach(() => {
  vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
  vi.stubEnv("USAGE_METER_ENABLED", "false");
});
afterEach(() => vi.unstubAllEnvs());

describe("summing up a chat", () => {
  it("keeps the summary and topics on the sign-up and takes the marker off", async () => {
    seed();
    const out = await summarizeChat(ctx, "su1", {}, deps(async () => ANSWER));
    expect(out.ok).toBe(true);
    expect(signup().aiConversation.insight).toMatchObject({ state: "done", tries: 1, summary: "Grows herbs on a balcony.", topics: ["What they grow"] });
    expect(signup().voiceInsightDue).toBe(false);
  });

  it("never reads a chat saved without the notice, by the lane or by an admin", async () => {
    seed({ aiConversation: { completed: true, transcript: CHAT, capturedAt: "2026-11-28T09:00:00.000Z", bonusApplied: false } });
    const d = deps(async () => ANSWER);
    expect(await summarizeChat(ctx, "su1", {}, d)).toEqual({ ok: false, error: "not_under_notice" });
    expect(await summarizeChat(ctx, "su1", { manual: true }, d)).toEqual({ ok: false, error: "not_under_notice" });
    expect(d.generate).not.toHaveBeenCalled();
    expect(signup().voiceInsightDue).toBe(false);
  });

  it("reads nothing once the launch's box is unticked, or with the switch off", async () => {
    seed({}, { aiConversation: { enabled: true, leaderboardBonus: 0, readWithAi: false } });
    const d = deps(async () => ANSWER);
    expect(await summarizeChat(ctx, "su1", {}, d)).toEqual({ ok: false, error: "not_reading" });
    seed();
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "false");
    expect(await summarizeChat(ctx, "su1", {}, d)).toEqual({ ok: false, error: "disabled" });
    expect(d.generate).not.toHaveBeenCalled();
  });

  it(`gives up after ${VOICE_INSIGHT_TRIES} tries, and then only an admin's Sum up reads it`, async () => {
    seed();
    const d = deps(async () => null);
    for (let i = 1; i <= VOICE_INSIGHT_TRIES; i += 1) {
      expect(await summarizeChat(ctx, "su1", {}, d)).toEqual({ ok: false, error: "failed" });
      expect(signup().aiConversation.insight).toMatchObject({ tries: i, state: i < VOICE_INSIGHT_TRIES ? "pending" : "failed" });
      expect(signup().voiceInsightDue).toBe(i < VOICE_INSIGHT_TRIES);
    }
    expect(await summarizeChat(ctx, "su1", {}, d)).toEqual({ ok: false, error: "not_waiting" });
    expect(d.generate).toHaveBeenCalledTimes(VOICE_INSIGHT_TRIES);
    const manual = await summarizeChat(ctx, "su1", { manual: true }, deps(async () => ANSWER));
    expect(manual.ok).toBe(true);
    expect(signup().aiConversation.insight).toMatchObject({ state: "done", tries: VOICE_INSIGHT_TRIES + 1 });
  });

  it("offers Sum up this chat only for a chat under the notice that the lane passed over or gave up on", () => {
    const chat = { completed: true, transcript: CHAT as never, capturedAt: "2026-11-28T09:00:00.000Z", bonusApplied: false, notice: "v1" };
    const at = Date.parse(chat.capturedAt);
    expect(canSumUp({ aiConversation: chat, voiceInsightDue: true }, at + 60_000)).toBe(false);
    expect(canSumUp({ aiConversation: chat, voiceInsightDue: true }, at + PASSED_OVER_MS)).toBe(true);
    expect(canSumUp({ aiConversation: chat, voiceInsightDue: false }, at)).toBe(true);
    expect(canSumUp({ aiConversation: { ...chat, notice: undefined }, voiceInsightDue: false }, at)).toBe(false);
    const done = { summary: "x", topics: [], model: "m", promptVersion: 1, at: chat.capturedAt, state: "done" as const, tries: 1 };
    expect(canSumUp({ aiConversation: { ...chat, insight: done }, voiceInsightDue: false }, at)).toBe(false);
    expect(canSumUp({ aiConversation: { ...chat, insight: { ...done, state: "failed" } }, voiceInsightDue: false }, at)).toBe(true);
  });
});

describe("the lane", () => {
  const tick = Date.parse("2026-11-28T09:00:00Z");
  // A time the lane runs on: Math.floor(now / 120_000) % 5 === 3.
  const onTick = tick + ((((LANE.OFFSET - (Math.floor(tick / LANE.TICK_MS) % LANE.EVERY)) % LANE.EVERY) + LANE.EVERY) % LANE.EVERY) * LANE.TICK_MS;
  const run = (over: Partial<Parameters<typeof runVoiceInsights>[1]> = {}) =>
    runVoiceInsights(
      { deadlineMs: onTick + 100_000 },
      { db: db as never, controlDb: db as never, clock: () => onTick, listTenants: async () => [tenant], generate: vi.fn(async () => ANSWER), ...over },
    );

  it("does nothing with the switch off or between its ticks", async () => {
    seed();
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "false");
    expect((await run()).skipped).toBe("off");
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
    expect((await run({ clock: () => onTick + LANE.TICK_MS })).skipped).toBe("tick");
    expect(signup().aiConversation.insight).toBeUndefined();
  });

  it("sums up the chats marked due and counts them against the brand's day", async () => {
    seed();
    const r = await run();
    expect(r).toMatchObject({ brands: 1, read: 1, summed: 1, capped: 0 });
    expect(signup().aiConversation.insight?.state).toBe("done");
    expect(db.raw("tenants", "ten_A")?.voiceInsightCalls).toEqual({ day: "2026-11-28", count: 1 });
  });

  it("stops at the brand's daily cap and keeps the marker for later", async () => {
    seed();
    db.seed("tenants", "ten_A", { tenantName: "Fernhill", region: "eu", voiceInsightCalls: { day: "2026-11-28", count: LANE.DAILY_CAP } });
    const generate = vi.fn(async () => ANSWER);
    const r = await run({ generate });
    expect(r).toMatchObject({ read: 0, summed: 0, capped: 1 });
    expect(generate).not.toHaveBeenCalled();
    expect(signup().voiceInsightDue).toBe(true);
  });

  it("reads only brands that may use voice_insights", async () => {
    seed();
    vi.stubEnv("GRANTED_ONLY_FEATURES", "voice_insights");
    expect((await run()).brands).toBe(0);
    expect((await run({ listTenants: async () => [{ ...tenant, grantedFeatures: ["voice_insights"] } as Tenant] })).brands).toBe(1);
  });
});
