import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TenantCollection } from "@/lib/tenant/repository";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { PostPerformance } from "@/lib/types/postPerformance";
import { usageThisMonth } from "@/lib/plans/meter";

// Search vectors (USAGE_METER_ENABLED): a reward pass embeds each settled post's copy (and each
// exemplar it keeps), and the meter takes the whole pass as one batch: one write, not one a post.
// The post stores and vector search are stubbed: findNearest needs real Firestore.
vi.mock("@/lib/agents/embeddings", async (orig) => {
  const { countEmbedding } = await import("@/lib/agents/embeddingTally");
  return {
    ...(await orig<typeof import("@/lib/agents/embeddings")>()),
    embedDocument: vi.fn(async () => {
      countEmbedding("text-embedding-005", 12);
      return [1, 0, 0];
    }),
  };
});
vi.mock("@/lib/tenant/postVectors", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant/postVectors")>()),
  findNearestPostVectors: vi.fn(async () => []),
  writePostPerfVector: vi.fn(async () => undefined),
}));
vi.mock("./patterns", async (orig) => ({ ...(await orig<typeof import("./patterns")>()), refreshLearnedPostPatterns: vi.fn(async () => undefined) }));
vi.mock("@/lib/tenant", async (orig) => {
  const real = await orig<typeof import("@/lib/tenant")>();
  return {
    ...real,
    listSettledForReward: vi.fn(async (_ctx: unknown, channel: string) => (channel === "linkedin" ? POSTS : [])),
    listBaselineCohort: vi.fn(async () => []),
    writePostReward: vi.fn(async () => undefined),
    writePerformanceExemplar: vi.fn(async () => undefined),
  };
});

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };

const post = (n: number): PostPerformance =>
  ({
    id: `pp_${n}`,
    tenantId: "ten_A",
    channel: "linkedin",
    body: `Post number ${n} on getting cited by AI answers.`,
    publishedAt: "2026-11-10T09:00:00.000Z",
    measurement: { ER: 0.05, metrics: { impressions: 2000, likes: 60, comments: 10, shares: 5, clicks: 20 } },
  }) as unknown as PostPerformance;
const POSTS = Array.from({ length: 6 }, (_, i) => post(i + 1));

beforeEach(() => {
  vi.stubEnv("USAGE_METER_ENABLED", "true");
  vi.stubEnv("DISTRIBUTE_CLOSED_LOOP_ENABLED", "true");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a reward pass on the meter", () => {
  it("writes every post's embedding once, as one search_index batch", async () => {
    const { reconcileTenantRewards } = await import("./reconcile");
    const db = new FakeFirestore();
    const writes = vi.spyOn(TenantCollection.prototype, "increment");
    expect(await reconcileTenantRewards(A, db)).toBe(POSTS.length);
    const embeddingWrites = writes.mock.calls.filter(([, deltas]) => "embedding_tokens" in ((deltas as { meters?: object }).meters ?? {}));
    expect(embeddingWrites).toHaveLength(1);
    const month = (await usageThisMonth(A, { db })).embedding_tokens;
    // At least one embedding a post; a kept exemplar embeds its copy once more, in the same batch.
    expect(month?.calls).toBeGreaterThanOrEqual(POSTS.length);
    expect(month).toMatchObject({ total: 12 * (month?.calls ?? 0), byPurpose: { search_index: 12 * (month?.calls ?? 0) } });
  });
});
