import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// A link only list (an investor updates list) says nothing about who is on it: its status lookup,
// leaderboard and voice chat token all answer as if it weren't there.
const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant", async (orig) => {
  const actual = await orig<typeof import("@/lib/tenant")>();
  return {
    ...actual,
    resolveTenantForRequest: async () => ({ tenantId: "ten_A", region: "us", source: "tenant_param" }),
    forTenant: (ctx: Parameters<typeof actual.forTenant>[0]) => actual.forTenant(ctx, h.db as never),
    getTenantById: async () => ({ id: "ten_A", tenantName: "Acme" }),
    isRateLimited: async () => false,
  };
});

const status = await import("./status/route");
const leaderboard = await import("./leaderboard/route");
const token = await import("./conversation/token/route");

const LIST = "ul-abcdefghij0123456789";
const params = { params: Promise.resolve({ campaignId: LIST }) };
const req = (path: string, method: string, body?: unknown) =>
  new Request(`https://app.example/api/waitlist/${LIST}/${path}?t=ten_A`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  const db = new FakeFirestore();
  db.seed("campaigns", LIST, {
    tenantId: "ten_A",
    waitlistName: "Get Acme's monthly update",
    linkOnly: true,
    raiseUpdates: true,
    usesLeaderboard: true,
    leaderboardLength: 5,
    aiConversation: { enabled: true, leaderboardBonus: 5 },
    createdAt: "2026-11-01T00:00:00Z",
  });
  db.seed("signups", "su1", { tenantId: "ten_A", campaignId: LIST, email: "investor@example.com", status: "verified_active", referralToken: "REF1", amountReferred: 0, score: 1, createdAt: "2026-11-02T00:00:00Z" });
  h.db = db;
});
afterEach(() => vi.unstubAllEnvs());

describe("a link only list's public lookups", () => {
  it("answer 404 for the status lookup, the leaderboard and a voice chat token", async () => {
    const answers = [
      await status.POST(req("status", "POST", { email: "investor@example.com" }), params),
      await leaderboard.GET(req("leaderboard", "GET"), params),
      await token.POST(req("conversation/token", "POST", { referralToken: "REF1" }), params),
    ];
    for (const res of answers) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "campaign_not_found" });
    }
  });
});
