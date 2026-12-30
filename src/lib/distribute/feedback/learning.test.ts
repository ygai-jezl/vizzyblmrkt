import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketIntelView } from "@/components/admin/MarketIntelView";
import { POST_PERFORMANCE } from "@/lib/tenant/postPerformance";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { indexCheckingFirestore, withNoIndex, type QueryRun } from "@/lib/tenant/testing/queryIndex";
import type { TenantContext } from "@/lib/tenant/types";

// What a brand learns from its posts' results, read from the store as a deployed copy reads it:
// through queries its index can serve. Only the embeddings are stubbed (off, as with no model).
vi.mock("@/lib/agents/embeddings", async (orig) => ({ ...(await orig<typeof import("@/lib/agents/embeddings")>()), embedDocument: vi.fn(async () => null) }));
vi.mock("./recordExemplar", async (orig) => ({ ...(await orig<typeof import("./recordExemplar")>()), recordExemplar: vi.fn(async () => undefined) }));
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/tenant/trendingTopics", () => ({ readTrendingTopicsRaw: async () => null }));

const A: TenantContext = { tenantId: "ten_kiln", region: "us", source: "system" };
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-30T12:00:00.000Z");

/** A post `days` old whose readers did something `actions` times for 1,000 views. */
const post = (days: number, actions: number, over: Record<string, unknown> = {}) => {
  const at = new Date(NOW - days * DAY).toISOString();
  return {
    tenantId: "ten_kiln",
    channel: "linkedin",
    sourcePostId: `post ${days}`,
    workspaceId: "w",
    contentPlanId: "p",
    nodeId: "n",
    body: `What a ${days} day old kiln teaches.`,
    hashtags: ["kilns"],
    rewardStatus: "scored",
    publishedAt: at,
    createdAt: at,
    updatedAt: at,
    measurement: {
      windowClosedAt: at,
      ageHoursAtMeasure: 168,
      metrics: { impressions: 1000, likes: actions, comments: 0, shares: 0 },
      actions,
      ER: actions / 1000,
      composite: actions / 1000,
    },
    ...over,
  };
};

let fake: FakeFirestore;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("DISTRIBUTE_CLOSED_LOOP_ENABLED", "true");
  vi.stubEnv("HASHTAG_LEADERBOARD_ENABLED", "true");
  session.requireAdminContext.mockResolvedValue(A);
  fake = new FakeFirestore();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("scoring a post against the brand's own", () => {
  it("reads the brand's scored posts, so a post that beats them is told from one that doesn't", async () => {
    const { reconcileTenantRewards } = await import("./reconcile");
    const { recordExemplar } = await import("./recordExemplar");
    for (const days of [20, 30, 40, 50, 60, 70]) fake.seed(POST_PERFORMANCE, `old${days}`, post(days, 10));
    fake.seed(POST_PERFORMANCE, "better", post(9, 40, { rewardStatus: "settled" }));
    fake.seed(POST_PERFORMANCE, "same", post(8, 10, { rewardStatus: "settled" }));
    const runs: QueryRun[] = [];
    expect(await reconcileTenantRewards(A, indexCheckingFirestore(fake, runs))).toBe(2);
    expect(withNoIndex(runs)).toEqual([]);
    const reward = (id: string) => (fake.raw(POST_PERFORMANCE, id) as { reward: { tier: string; R_baseline: number } }).reward;
    expect(reward("better")).toMatchObject({ tier: "scored" });
    expect(reward("better").R_baseline).toBeGreaterThan(0.5);
    expect(reward("same").tier).toBe("below");
    // The one that beat them is kept as an example to write from.
    expect(vi.mocked(recordExemplar).mock.calls.map(([, kept]) => kept.sourcePostId)).toEqual(["post 9"]);
  });
});

describe("the hashtag leaderboard", () => {
  it("counts the brand's scored posts by hashtag", async () => {
    const { getHashtagLeaderboard } = await import("./hashtags");
    fake.seed(POST_PERFORMANCE, "a", post(20, 10));
    fake.seed(POST_PERFORMANCE, "b", post(200, 40, { hashtags: ["kilns", "glaze"] }));
    const runs: QueryRun[] = [];
    const list = await getHashtagLeaderboard(A, { db: indexCheckingFirestore(fake, runs) });
    expect(withNoIndex(runs)).toEqual([]);
    expect(list.map((e) => [e.tag, e.postCount, e.topPosts.map((p) => p.postId)])).toEqual([
      ["kilns", 2, ["post 200", "post 20"]],
      ["glaze", 1, ["post 200"]],
    ]);
  });

  it("says when the posts couldn't be read, on both pages, and never that there are none yet", async () => {
    const { getHashtagLeaderboard } = await import("./hashtags");
    await expect(getHashtagLeaderboard(A, { db: failingFirestore(fake, { collections: [POST_PERFORMANCE] }) })).rejects.toThrow();

    const NONE = "No hashtag performance yet.";
    const UNREAD = "couldn&#x27;t be read just now";
    const shown = (leaderboard: [] | null) => renderToStaticMarkup(MarketIntelView({ leaderboard, trends: [] }));
    expect(shown([])).toContain(NONE);
    expect(shown([])).not.toContain(UNREAD);
    expect(shown(null)).toContain(UNREAD);
    expect(shown(null)).not.toContain(NONE);

    // Neither page has a database here, so neither can read them.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const on of ["NAV_V2", "NAV_V2_PHASE2", "NAV_V2_PHASE3", "NAV_V2_PHASE4", "INSIGHTS_HUB"]) vi.stubEnv(`NEXT_PUBLIC_${on}_ENABLED`, "true");
    for (const page of ["@/app/admin/analytics/market/page", "@/app/admin/intelligence/page"]) {
      const { default: Page } = (await import(page)) as { default: () => Promise<ReactNode> };
      expect(renderToStaticMarkup(await Page())).toContain(UNREAD);
    }
  });
});
