import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketIntelView } from "@/components/admin/MarketIntelView";
import { PERFORMANCE_EXEMPLARS } from "@/lib/tenant/exemplars";
import { LEARNED_PATTERN_VERSIONS } from "@/lib/tenant/patternVersions";
import { listPostPerformance, listScoredForChannel, POST_PERFORMANCE, readPostPerformance } from "@/lib/tenant/postPerformance";
import type { PostPerfVectorRow } from "@/lib/tenant/postVectors";
import { slugifyTenantId } from "@/lib/tenant/tenantId";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { indexCheckingFirestore, withNoIndex, type QueryRun } from "@/lib/tenant/testing/queryIndex";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { LearnedPatternVersion } from "@/lib/types/learnedPatternVersion";
import { postPerformanceDocId, type PostReward } from "@/lib/types/postPerformance";
import { scheduledPostDedupeKey } from "@/lib/types/scheduledPost";
import { logOutcome } from "./reward";

// What a brand learns from its posts' results, read from the store as a deployed copy reads it:
// through queries its index can serve. The models are stand-ins: posts that start with the same word
// are the same kind of post, and the learner's judge calls everything safe. `down` names what fails
// just now: "embed" (Vertex), "search" (findNearest), or one of the three writes.
type Part = "embed" | "search" | "vector" | "example" | "reward";
const stand = vi.hoisted(() => ({ rows: new Map<string, PostPerfVectorRow & { topic: number }>(), asked: [] as string[], given: [] as number[], embedded: [] as string[], down: new Set<string>(), embedMs: 0 }));
const up = (part: Part) => {
  if (stand.down.has(part)) throw new Error(`${part} unavailable`);
};
const topicOf = (text: string) => [...text.split(" ")[0]!].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1_000_003, 7);
vi.mock("@/lib/agents/embeddings", async (orig) => ({
  ...(await orig<typeof import("@/lib/agents/embeddings")>()),
  embedDocument: vi.fn(async (text: string) => {
    stand.embedded.push(text);
    if (stand.embedMs) vi.setSystemTime(Date.now() + stand.embedMs);
    return stand.down.has("embed") ? null : [topicOf(text)];
  }),
}));
vi.mock("@/lib/tenant/postVectors", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant/postVectors")>()),
  findNearestPostVectors: vi.fn(async (_ctx: unknown, channel: string, [topic]: number[], k: number, not?: string) => {
    up("search");
    return [...stand.rows.values()].filter((r) => r.channel === channel && r.id !== not).map((r) => ({ ...r, sim: r.topic === topic ? 0.96 : 0.4 })).sort((a, b) => b.sim - a.sim).slice(0, k);
  }),
  writePostPerfVector: vi.fn(async (_ctx: unknown, row: PostPerfVectorRow, [topic]: number[]) => {
    up("vector");
    stand.rows.set(row.id, { ...row, topic: topic! });
  }),
}));
vi.mock("@/lib/agents/gemini", async (orig) => ({
  ...(await orig<typeof import("@/lib/agents/gemini")>()),
  generateTextWithDeadline: vi.fn(async (prompt: string, { timeoutMs }: { timeoutMs: number }) => {
    stand.asked.push(prompt);
    stand.given.push(timeoutMs);
    return prompt.includes("PROVEN PATTERNS")
      ? JSON.stringify({ directive: "Open with what went wrong, then the fix.", labels: ["What went wrong first"], avoid: [] })
      : JSON.stringify({ safe: true, score: 80, rationale: "It did better each time." });
  }),
}));
vi.mock("@/lib/tenant", async (orig) => {
  const real = await orig<typeof import("@/lib/tenant")>();
  return {
    ...real,
    setTenantLearnedChannelPatterns: vi.fn(async () => undefined),
    writePerformanceExemplar: vi.fn(async (...[ctx, exemplar, vector]: Parameters<typeof real.writePerformanceExemplar>) => {
      up("example");
      return real.writePerformanceExemplar(ctx, exemplar, vector, fake);
    }),
    writePostReward: vi.fn(async (...args: Parameters<typeof real.writePostReward>) => {
      up("reward");
      return real.writePostReward(...args);
    }),
  };
});
const session = vi.hoisted(() => ({ requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/tenant/trendingTopics", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/trendingTopics")>()), readTrendingTopicsRaw: async () => null }));

const A: TenantContext = { tenantId: "ten_kiln", region: "us", source: "system" };
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-30T12:00:00.000Z");
/** The brand's own record. */
const KILN = { tenantName: "Kiln", rootDomain: "kiln.example.com", status: "active", region: "us", allowedOrigins: [], ownerId: "usr_owner", createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z" };

/** A post `days` old whose readers did something `actions` times for 1,000 views. */
const post = (days: number, actions: number, over: Record<string, unknown> = {}, impressions = 1000) => {
  const at = new Date(NOW - days * DAY).toISOString();
  return {
    tenantId: "ten_kiln",
    channel: "linkedin",
    sourcePostId: `post ${days}`,
    workspaceId: "w",
    contentPlanId: "p",
    nodeId: "n",
    body: `${days} day old kilns teach this.`,
    hashtags: ["kilns"],
    rewardStatus: "scored",
    publishedAt: at,
    createdAt: at,
    updatedAt: at,
    measurement: {
      windowClosedAt: at,
      ageHoursAtMeasure: 168,
      metrics: { impressions, likes: actions, comments: 0, shares: 0 },
      actions,
      ER: actions / impressions,
      composite: actions / impressions,
    },
    ...over,
  };
};
const settled = { rewardStatus: "settled" };

let fake: FakeFirestore;
let runs: QueryRun[];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const on of ["DISTRIBUTE_CLOSED_LOOP_ENABLED", "HASHTAG_LEADERBOARD_ENABLED", "POST_PATTERNS_LEARN_ENABLED"]) vi.stubEnv(on, "true");
  session.requireAdminContext.mockResolvedValue(A);
  fake = new FakeFirestore();
  runs = [];
  stand.rows.clear();
  stand.down.clear();
  stand.asked.length = 0;
  stand.given.length = 0;
  stand.embedded.length = 0;
  stand.embedMs = 0;
});
afterEach(() => {
  expect(withNoIndex(runs)).toEqual([]);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** One scoring pass, as a drain runs it. `time` is what its run has left, when it drains many brands. */
const score = async (ctx = A, time?: { left: number }) => (await import("./reconcile")).reconcileTenantRewards(ctx, indexCheckingFirestore(fake, runs), time);
const reward = (id: string) => (fake.raw(POST_PERFORMANCE, id) as { reward: PostReward }).reward;
const kindOf = (id: string) => (fake.raw(POST_PERFORMANCE, id) as { clusterId?: string }).clusterId;
/** The posts kept as examples to write from. */
const kept = () => fake.dump(PERFORMANCE_EXEMPLARS).map((e) => e.sourcePostId);
/** What a build from before the brand's own posts could be read left on a post: no `usual`. */
const old = (tier: PostReward["tier"], over: Partial<PostReward> = {}) => ({ reward: { R_baseline: 0.9, R_final: 0.9, z: 3, z_cluster: 0, novelty: 1, tier, computedAt: "x", ...over } });
/** Six posts scored before that got the brand's usual, 10 actions for 1,000 views. */
const AS_USUAL = { reward: { usual: 0.01, example: false, R_baseline: 0, R_final: 0, z: 0, z_cluster: 0, novelty: 1, tier: "scored", computedAt: "x" } };
const usual = (days = [20, 30, 40, 50, 60, 70]) => days.forEach((at) => fake.seed(POST_PERFORMANCE, `usual${at}`, post(at, 10, { ...AS_USUAL, clusterId: `usual${at}` })));
/** Fifty of them, nearly one a day: enough to hold a kind of post to in any three weeks. */
const plenty = () => usual(Array.from({ length: 50 }, (_, i) => 14 + i * 1.25));

describe("scoring a post against the brand's own", () => {
  it("tells a post that beats them from one that does as they do and one that does worse", async () => {
    usual();
    fake.seed(POST_PERFORMANCE, "better", post(10, 40, settled));
    fake.seed(POST_PERFORMANCE, "same", post(9, 10, settled));
    fake.seed(POST_PERFORMANCE, "worse", post(8, 5, settled));
    expect(await score()).toBe(3);
    expect(["better", "same", "worse"].map((id) => reward(id).tier)).toEqual(["scored", "scored", "below"]);
    expect(reward("better").usual).toBeCloseTo(0.01, 6);
    // Only the one that beat them is kept as an example to write from, and its words are embedded once.
    expect(kept()).toEqual(["post 10"]);
    expect(stand.embedded).toHaveLength(3);
  });

  it("takes no notice, for the usual, of posts too few people saw", async () => {
    usual();
    for (const days of [21, 31, 41, 51, 61, 71, 81]) fake.seed(POST_PERFORMANCE, `few${days}`, post(days, 30, {}, 100));
    fake.seed(POST_PERFORMANCE, "new", post(8, 10, settled));
    await score();
    expect(reward("new")).toMatchObject({ usual: expect.closeTo(0.01, 6), z: expect.closeTo(0, 6) });
  });

  it("holds it to the posts of the last 90 days", async () => {
    usual();
    [100, 110, 120, 130, 140, 150, 160].forEach((days) => fake.seed(POST_PERFORMANCE, `older${days}`, post(days, 80)));
    fake.seed(POST_PERFORMANCE, "new", post(8, 10, settled));
    await score();
    expect(reward("new")).toMatchObject({ usual: expect.closeTo(0.01, 6), z: expect.closeTo(0, 6) });
  });

  it("counts one that next to nobody answered, and never takes a handful of likes for doing better", async () => {
    usual();
    fake.seed(POST_PERFORMANCE, "flop", post(10, 2, settled));
    fake.seed(POST_PERFORMANCE, "handful", post(9, 4, settled, 200));
    await score();
    expect(reward("flop").tier).toBe("below");
    // Twice the usual rate, on four likes: no example, and nothing the learner counts as better.
    expect(reward("handful")).toMatchObject({ tier: "scored", R_final: 0, example: false, R_baseline: expect.closeTo(0.79, 1) });
    expect(kept()).toEqual([]);
  });

  it("on an account where most posts get nothing, uses each one that gets something", async () => {
    // 400 views each; one in eight gets 6 likes or more.
    for (let i = 0; i < 40; i += 1) {
      vi.setSystemTime(NOW - (85 - i * 2) * DAY);
      fake.seed(POST_PERFORMANCE, `p${i}`, post(92 - i * 2, i % 8 === 7 ? 6 + (i % 3) : 0, settled, 400));
      await score();
    }
    const good = [7, 15, 23, 31, 39];
    expect(good.map((i) => reward(`p${i}`).tier)).toEqual(good.map(() => "scored"));
    expect(kept()).toEqual(good.map((i) => `post ${92 - i * 2}`));
  });
});

describe("a post like one before it", () => {
  const cracks = (id: string, days: number, actions: number) => fake.seed(POST_PERFORMANCE, id, post(days, actions, { ...settled, sourcePostId: id, body: "Cracks and how to stop them" }));

  it("is an example only when it clearly beats those before it, all of them scored in one pass", async () => {
    usual();
    [["first", 15, 20], ["second", 14, 20], ["third", 13, 60], ["fourth", 12, 25]].forEach(([id, days, actions]) => cracks(id as string, days as number, actions as number));
    expect(await score()).toBe(4);
    expect(["first", "second", "third", "fourth"].map(kindOf)).toEqual(["first", "first", "first", "first"]);
    expect(["first", "second", "third", "fourth"].map((id) => reward(id).example)).toEqual([true, false, true, false]);
    expect(kept()).toEqual(["first", "third"]);
  });
});

describe("posts held back when they were scored", () => {
  it("for want of others to compare them with are scored again once there are three", async () => {
    for (const [id, days, actions] of [["first", 30, 40], ["second", 20, 10], ["third", 10, 10]] as const) {
      fake.seed(POST_PERFORMANCE, id, post(days, actions, settled));
      await score();
    }
    expect(["first", "second", "third"].map((id) => reward(id).tier)).toEqual(["cold", "cold", "cold"]);
    expect(kept()).toEqual([]);

    fake.seed(POST_PERFORMANCE, "fourth", post(8, 11, settled));
    expect(await score()).toBe(4);
    // Each against the other three: the first did four times as well as they did, the two after it a little less.
    expect(["first", "second", "third", "fourth"].map((id) => reward(id).tier)).toEqual(["scored", "below", "below", "scored"]);
    expect(kept()).toEqual(["post 30"]);

    // Once is enough: the next pass scores its own post and no other.
    fake.seed(POST_PERFORMANCE, "fifth", post(7.5, 10, settled));
    expect(await score()).toBe(1);
  });

  it("for being too high to believe are looked at again when others do as well", async () => {
    usual();
    fake.seed(POST_PERFORMANCE, "leap", post(15, 400, settled));
    await score();
    expect(reward("leap").tier).toBe("quarantined");
    expect(kept()).toEqual([]);
    // As long as nothing else comes near it, it stays as it is, and costs nothing.
    fake.seed(POST_PERFORMANCE, "plain", post(14, 10, settled));
    expect(await score()).toBe(1);

    [13, 12, 11, 10, 9, 8.5, 8, 7.5].forEach((days, i) => fake.seed(POST_PERFORMANCE, `up${i}`, post(days, 60 + i * 20, settled)));
    expect(await score()).toBe(9);
    expect(reward("leap").tier).toBe("scored");
    expect(kept()).toContain("post 15");
  });

  it("are taken 20 at a time, the newest first", async () => {
    for (let i = 0; i < 25; i += 1) fake.seed(POST_PERFORMANCE, `old${i}`, post(20 + i, 10, old("cold")));
    fake.seed(POST_PERFORMANCE, "new", post(8, 10, settled));
    expect(await score()).toBe(21);
    expect(reward("old19").tier).toBe("scored");
    expect(reward("old20").tier).toBe("cold");
    fake.seed(POST_PERFORMANCE, "next", post(7.5, 10, settled));
    expect(await score()).toBe(6);
  });

  it("because too few people saw them are not, as that can't change", async () => {
    usual();
    fake.seed(POST_PERFORMANCE, "few", post(15, 5, settled, 100));
    fake.seed(POST_PERFORMANCE, "plain", post(8, 10, settled));
    expect(await score()).toBe(2);
    expect(reward("few").tier).toBe("quarantined");
    fake.seed(POST_PERFORMANCE, "next", post(7.5, 10, settled));
    expect(await score()).toBe(1);
  });

  it("keep the kind they were given, and aren't told as repeats of the posts that repeated them", async () => {
    // Twelve of a kind from when they had nothing to be compared with, then the usual, then one more post.
    const ids = Array.from({ length: 12 }, (_, i) => `kind${i}`);
    ids.forEach((id, i) => {
      const novelty = i ? 0 : 1;
      fake.seed(POST_PERFORMANCE, id, post(70 - i * 4, 40, { body: "Cracks and how to stop them", clusterId: "kind0", ...old("cold", { novelty }) }));
      stand.rows.set(id, { id, channel: "linkedin", u: logOutcome(0.04), day: post(70 - i * 4, 0).publishedAt.slice(0, 10), above: true, clusterId: "kind0", topic: topicOf("Cracks") });
    });
    usual();
    [15, 16, 17, 18, 19, 21, 22, 23, 24].forEach((days) => fake.seed(POST_PERFORMANCE, `more${days}`, post(days, 10)));
    fake.seed(POST_PERFORMANCE, "new", post(8, 10, settled));
    await score();
    expect(ids.map(kindOf)).toEqual(ids.map(() => "kind0"));
    expect(ids.map((id) => reward(id).novelty)).toEqual(ids.map((_, i) => (i ? 0 : 1)));
    // Only the first of them is an example: the rest did as well as it did, and no better.
    expect(kept()).toEqual(["post 70"]);
    // Nothing was asked again but the new post's own words, and the example's to keep it.
    expect(stand.embedded).toHaveLength(2);
  });

  it.each([0, 1])("and of two alike that came out at the same time, one is the other's repeat and not both (told %i before)", async (told) => {
    for (const [id, novelty] of [["a", 1], ["b", told]] as const) {
      fake.seed(POST_PERFORMANCE, id, { ...post(15, 40, { body: "Cracks and how to stop them", clusterId: "a", sourcePostId: id, ...old("cold", { novelty }) }) });
    }
    usual();
    fake.seed(POST_PERFORMANCE, "new", post(8, 10, settled));
    await score();
    expect(kept()).toEqual(["a"]);
  });

  it("and one whose first came out more than 90 days ago is still a repeat of it", async () => {
    fake.seed(POST_PERFORMANCE, "first", post(100, 40, { body: "Cracks and how to stop them", clusterId: "first", ...old("cold") }));
    fake.seed(POST_PERFORMANCE, "repeat", post(80, 40, { body: "Cracks and how to stop them", clusterId: "first", ...old("cold", { novelty: 0 }) }));
    usual();
    fake.seed(POST_PERFORMANCE, "new", post(8, 10, settled));
    expect(await score()).toBe(2);
    expect(reward("repeat")).toMatchObject({ tier: "scored", novelty: 0, example: false });
    expect(kept()).toEqual([]);
  });

  it("and one scored before the post it repeats is told as a repeat from then on", async () => {
    // The earlier of the two was measured last, say because its numbers couldn't be read at first.
    fake.seed(POST_PERFORMANCE, "repeat", post(12, 40, { ...settled, body: "Cracks and how to stop them" }));
    await score();
    fake.seed(POST_PERFORMANCE, "first", post(15, 40, { ...settled, body: "Cracks and how to stop them" }));
    await score();
    expect(["first", "repeat"].map((id) => [kindOf(id), reward(id).novelty, reward(id).tier])).toEqual([["repeat", 1, "cold"], ["repeat", 1, "cold"]]);

    usual();
    fake.seed(POST_PERFORMANCE, "new", post(8, 10, settled));
    expect(await score()).toBe(3);
    expect(["first", "repeat"].map((id) => reward(id).novelty)).toEqual([1, 0]);
    expect(kept()).toEqual(["post 15"]);
  });

  it("because an earlier build held them to a made up usual are scored again, and lose what it gave them", async () => {
    // It said better of them all, and kept one as an example. They did half as well as this brand's posts do.
    usual();
    fake.seed(POST_PERFORMANCE, "wrong", post(15, 5, old("scored")));
    fake.seed(POST_PERFORMANCE, "right", post(16, 40, old("scored")));
    for (const days of [15, 16]) fake.seed(PERFORMANCE_EXEMPLARS, `pex:ten_kiln:post ${days}`, { tenantId: "ten_kiln", channel: "linkedin", sourcePostId: `post ${days}` });
    fake.seed(PERFORMANCE_EXEMPLARS, "pex:ten_kiln:approved:w:p:n", { tenantId: "ten_kiln", channel: "linkedin", sourcePostId: "approved:w:p:n" });
    fake.seed(POST_PERFORMANCE, "new", post(8, 10, settled));
    expect(await score()).toBe(3);
    expect(reward("wrong")).toMatchObject({ tier: "below", example: false, usual: expect.closeTo(0.01, 6) });
    expect(reward("right")).toMatchObject({ tier: "scored", example: true });
    expect(kept().sort()).toEqual(["approved:w:p:n", "post 16"]);
  });
});

describe("when something fails while a post is scored", () => {
  /** A copy whose embeddings are set up, as every deployed one's are. */
  const deployed = () => vi.stubEnv("GOOGLE_CLOUD_PROJECT", "kiln-test");
  const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const waits = (id: string) => expect(fake.raw(POST_PERFORMANCE, id)).toMatchObject({ rewardStatus: "settled" });

  it.each(["embed", "search", "vector", "example"] as const)("(%s), it is scored against the usual alone, and a second look tells the rest", async (part) => {
    deployed();
    quiet();
    usual();
    fake.seed(POST_PERFORMANCE, "better", post(10, 40, settled));
    fake.seed(POST_PERFORMANCE, "same", post(9, 10, settled));
    stand.down.add(part);
    expect(await score()).toBe(2);
    // Its card has its answer, and no example is promised that wasn't kept.
    expect(fake.raw(POST_PERFORMANCE, "better")).toMatchObject({ rewardStatus: "scored", clusterId: null });
    expect(reward("better")).toMatchObject({ tier: "scored", usual: expect.closeTo(0.01, 6), R_final: expect.closeTo(0.97, 1), example: false });
    expect(reward("same")).toMatchObject({ tier: "scored", example: false });
    expect(kept()).toEqual([]);

    stand.down.clear();
    fake.seed(POST_PERFORMANCE, "next", post(8, 10, settled));
    // Only a post good enough to be an example had one to keep.
    expect(await score()).toBe(part === "example" ? 2 : 3);
    expect(reward("better")).toMatchObject({ tier: "scored", novelty: 1, example: true });
    expect(reward("same")).toMatchObject({ tier: "scored", novelty: 1, example: false });
    expect(kept()).toEqual(["post 10"]);
    expect(["better", "same"].map((id) => [kindOf(id), stand.rows.get(id)?.clusterId])).toEqual([["better", "better"], ["same", "same"]]);
  });

  it("(reward), it waits for the next pass, as nothing is known of it yet", async () => {
    deployed();
    quiet();
    usual();
    fake.seed(POST_PERFORMANCE, "better", post(10, 40, settled));
    stand.down.add("reward");
    expect(await score()).toBe(0);
    waits("better");
    expect(reward("better")).toBeUndefined();
    // Nor is it an example no card mentions.
    expect(kept()).toEqual([]);
    stand.down.clear();
    expect(await score()).toBe(1);
    expect(reward("better")).toMatchObject({ tier: "scored", novelty: 1, example: true });
    expect(kept()).toEqual(["post 10"]);
  });

  it.each(["embed", "vector", "reward"] as const)("(%s), a second look leaves the post as it was", async (part) => {
    deployed();
    quiet();
    usual();
    // One scored while its kind couldn't be told, and good enough to be an example once it is.
    const before = { ...AS_USUAL.reward, R_baseline: 0.97, R_final: 0.97 };
    fake.seed(POST_PERFORMANCE, "first", post(30, 40, { reward: before, clusterId: null }));
    fake.seed(POST_PERFORMANCE, "new", post(10, 10, { ...settled, body: "" }));
    stand.down.add(part);
    // One with no words is a kind of its own: there is nothing to ask of it.
    expect(await score()).toBe(part === "reward" ? 0 : 1);
    if (part !== "reward") expect(kindOf("new")).toBe("new");
    expect(fake.raw(POST_PERFORMANCE, "first")).toMatchObject({ reward: before, clusterId: null });
    expect(kept()).toEqual([]);

    stand.down.clear();
    fake.seed(POST_PERFORMANCE, "next", post(9, 10, settled));
    expect(await score()).toBe(part === "reward" ? 3 : 2);
    expect(reward("first")).toMatchObject({ tier: "scored", example: true });
    expect(kept()).toEqual(["post 30"]);
  });

  it("and one that was an example already stays one", async () => {
    deployed();
    quiet();
    usual();
    fake.seed(POST_PERFORMANCE, "first", post(30, 40, { ...old("cold", { example: true }), clusterId: "first" }));
    fake.seed(PERFORMANCE_EXEMPLARS, "pex:ten_kiln:post 30", { tenantId: "ten_kiln", channel: "linkedin", sourcePostId: "post 30" });
    fake.seed(POST_PERFORMANCE, "new", post(10, 10, { ...settled, body: "" }));
    stand.down.add("embed");
    expect(await score()).toBe(1);
    expect(reward("first")).toEqual(old("cold", { example: true }).reward);
    expect(kept()).toEqual(["post 30"]);
  });

  it("for as long as it fails, every new post is scored as it settles, and all are told their kind once it is back", async () => {
    deployed();
    quiet();
    plenty();
    stand.down.add("embed");
    const cracks = (id: string, days: number) => fake.seed(POST_PERFORMANCE, id, post(days, 40, { ...settled, sourcePostId: id, body: "Cracks and how to stop them" }));
    const ids = Array.from({ length: 9 }, (_, i) => `Cracks${i}`);
    for (const [i, id] of ids.entries()) {
      vi.setSystemTime(NOW - (72 - i * 8) * DAY);
      cracks(id, 79.5 - i * 8);
      expect(await score()).toBe(1);
    }
    expect(ids.map((id) => reward(id).tier)).toEqual(ids.map(() => "scored"));
    expect(ids.map(kindOf)).toEqual(ids.map(() => null));
    // With no kinds told there is nothing to learn from, however well they did.
    expect(stand.asked).toEqual([]);
    vi.setSystemTime(NOW);
    stand.down.clear();
    // The next that settles is one more of them, and is told as their repeat, never as the first of its kind.
    cracks("Cracks9", 7.5);
    expect(await score()).toBe(10);
    expect([...ids, "Cracks9"].map(kindOf)).toEqual([...ids, "Cracks9"].map(() => "Cracks0"));
    expect(reward("Cracks9")).toMatchObject({ novelty: 0, example: false });
    expect(kept()).toEqual(["Cracks0"]);
  });

  it("the ones that settled go next once a second look fails, so many of those never hold a new post up", async () => {
    deployed();
    quiet();
    usual();
    // Twenty that never got their kind, each of whose words take 6 seconds to turn down.
    for (let i = 0; i < 20; i += 1) fake.seed(POST_PERFORMANCE, `none${i}`, post(21 + i / 2, 10, { ...AS_USUAL, clusterId: null }));
    fake.seed(POST_PERFORMANCE, "new", post(8, 40, settled));
    stand.down.add("embed");
    stand.embedMs = 6_000;
    expect(await score()).toBe(1);
    expect(reward("new")).toMatchObject({ tier: "scored", usual: expect.closeTo(0.01, 6) });
    expect(stand.embedded).toHaveLength(5);
  });

  it("the others are scored all the same", async () => {
    deployed();
    quiet();
    usual();
    [12, 11, 10, 9].forEach((days) => fake.seed(POST_PERFORMANCE, `new${days}`, post(days, days === 12 ? 40 : 10, settled)));
    const tenant = await import("@/lib/tenant");
    const write = vi.mocked(tenant.writePostReward);
    const { writePostReward: real } = await vi.importActual<typeof import("@/lib/tenant")>("@/lib/tenant");
    write.mockImplementation(async (...args) => (args[1] === "new12" ? Promise.reject(new Error("unavailable")) : real(...args)));
    try {
      expect(await score()).toBe(3);
      waits("new12");
      // However often it fails: it is tried again beside the next that settles, and holds none of them up.
      fake.seed(POST_PERFORMANCE, "next", post(8, 10, settled));
      expect(await score()).toBe(1);
    } finally {
      write.mockImplementation(real);
    }
    expect(await score()).toBe(1);
    expect(reward("new12").tier).toBe("scored");
  });

  it("and so they are when the example it had just kept can't be taken back either", async () => {
    deployed();
    quiet();
    usual();
    fake.seed(POST_PERFORMANCE, "better", post(12, 40, settled));
    fake.seed(POST_PERFORMANCE, "next", post(11, 10, settled));
    const tenant = await import("@/lib/tenant");
    vi.mocked(tenant.writePostReward).mockRejectedValueOnce(new Error("unavailable"));
    vi.spyOn(tenant, "deletePerformanceExemplars").mockRejectedValueOnce(new Error("unavailable"));
    expect(await score()).toBe(1);
    waits("better");
    expect(reward("next").tier).toBe("scored");
    // The next pass keeps it again, in the same place, and its card says so.
    expect(await score()).toBe(1);
    expect(reward("better")).toMatchObject({ tier: "scored", example: true });
    expect(kept()).toEqual(["post 12"]);
  });

  it("but its example stays when its card promises it: the score was saved, and only the answer was lost", async () => {
    deployed();
    quiet();
    usual();
    fake.seed(POST_PERFORMANCE, "better", post(12, 40, settled));
    const tenant = await import("@/lib/tenant");
    const { writePostReward: real } = await vi.importActual<typeof import("@/lib/tenant")>("@/lib/tenant");
    vi.mocked(tenant.writePostReward).mockImplementationOnce(async (...args) => {
      await real(...args);
      throw new Error("no answer");
    });
    await score();
    expect(reward("better")).toMatchObject({ tier: "scored", example: true });
    expect(kept()).toEqual(["post 12"]);
  });

  it("none is scored against the few that wait beside it: they all wait until the brand's posts can be read", async () => {
    const warn = quiet();
    usual();
    [12, 11, 10, 9].forEach((days) => fake.seed(POST_PERFORMANCE, `up${days}`, post(days, 40, settled)));
    const tenant = await import("@/lib/tenant");
    const read = vi.spyOn(tenant, "listBaselineCohort").mockRejectedValueOnce(new Error("unavailable"));
    expect(await score()).toBe(0);
    ["up12", "up11", "up10", "up9"].forEach(waits);
    expect(warn).toHaveBeenCalledWith("[reconcile] posts unread:", "unavailable");
    read.mockRestore();
    expect(await score()).toBe(4);
    expect(["up12", "up9"].map((id) => reward(id).usual)).toEqual([expect.closeTo(0.01, 6), expect.closeTo(0.01, 6)]);
  });
});

it("a copy with no embeddings scores every post as new, and promises no example", async () => {
  usual();
  stand.down.add("embed");
  fake.seed(POST_PERFORMANCE, "better", post(10, 40, settled));
  expect(await score()).toBe(1);
  expect(reward("better")).toMatchObject({ tier: "scored", novelty: 1, example: false });
  expect(kindOf("better")).toBe("better");
  expect(kept()).toEqual([]);
});

describe("the time a run has", () => {
  const ten = () => {
    for (let i = 0; i < 10; i += 1) fake.seed(POST_PERFORMANCE, `new${i}`, post(18 - i, 10, settled));
  };

  it("begins no post once it has gone on for 25 seconds, and the next one goes on from there", async () => {
    usual();
    ten();
    stand.embedMs = 6_000;
    expect(await score()).toBe(5);
    expect(fake.raw(POST_PERFORMANCE, "new4")).toMatchObject({ rewardStatus: "scored" });
    expect(fake.raw(POST_PERFORMANCE, "new5")).toMatchObject({ rewardStatus: "settled" });
    expect(await score()).toBe(5);
  });

  it("goes to the posts that settled before any second look at one whose kind is known", async () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "kiln-test");
    plenty();
    // Twenty held back until now, each good enough to be an example, whose words take 6 seconds to embed.
    for (let i = 0; i < 20; i += 1) fake.seed(POST_PERFORMANCE, `cold${i}`, post(21 + i / 2, 40, { ...old("cold"), clusterId: `cold${i}` }));
    fake.seed(POST_PERFORMANCE, "new", post(8, 40, settled));
    stand.embedMs = 6_000;
    expect(await score()).toBe(5);
    expect(reward("new")).toMatchObject({ tier: "scored", example: true });
    expect(kept()).toHaveLength(5);
  });

  it("is one minute for all its brands: what one takes, the ones after it don't have", async () => {
    usual();
    ten();
    stand.embedMs = 6_000;
    const { LEARNING_MS } = await import("./reconcile");
    const time = { left: LEARNING_MS };
    expect(await score(A, time)).toBe(5);
    expect(time.left).toBe(30_000);
    // Not enough for the learner's two questions, so nothing is begun, or read.
    const asked = runs.length;
    expect(await score(A, time)).toBe(0);
    expect(runs).toHaveLength(asked);
    expect(time.left).toBe(30_000);
    // The next run has a minute of its own.
    expect(await score(A, { left: LEARNING_MS })).toBe(5);
  });

  it("isn't taken by a brand with nothing to score, however long that takes to see", async () => {
    usual();
    const tenant = await import("@/lib/tenant");
    const read = vi.spyOn(tenant, "listSettledForReward").mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 2_000);
      return [];
    });
    const time = { left: 60_000 };
    expect(await score(A, time)).toBe(0);
    expect(read.mock.calls.length).toBeGreaterThan(1);
    expect(time.left).toBe(60_000);
    read.mockRestore();
  });

  it("leaves the learner what is left of it", async () => {
    plenty();
    [36, 29, 22, 14].forEach((days, i) => fake.seed(POST_PERFORMANCE, `Cracks${i}`, post(days, 20, { ...settled, sourcePostId: `Cracks${i}`, body: "Cracks and what came of it" })));
    // Four posts, 4 seconds each.
    stand.embedMs = 4_000;
    await score();
    expect(stand.given).toEqual([44_000, 44_000]);
  });
});

describe("what the learner takes for proven", () => {
  /** Posts of one kind, `actions` each: four, a week apart, unless `days` says otherwise. */
  const several = (word: string, actions: number, over: Record<string, unknown> = {}, impressions = 1000, days = [36, 29, 22, 15]) =>
    days.forEach((at, i) => fake.seed(POST_PERFORMANCE, `${word}${i}`, post(at, actions, { ...settled, sourcePostId: `${word}${i}`, body: `${word} and what came of it, part ${i}`, ...over }, impressions)));

  it("is a kind of post that did better again and again, with how much better it really did", async () => {
    plenty();
    several("Cracks", 20);
    await score();
    const [synthesis, judge] = stand.asked;
    expect(stand.asked).toHaveLength(2);
    const words = "4 posts, typically with 100% more engagement per view than the brand's other posts from around the same time, 4 of them clearly above the brand's usual";
    expect(synthesis).toContain(`#1 [${words}]`);
    expect(judge).toContain(`#1 ${words}`);
    const [version] = fake.dump(LEARNED_PATTERN_VERSIONS) as unknown as LearnedPatternVersion[];
    expect(version).toMatchObject({
      directive: "Open with what went wrong, then the fix.",
      perform: [{ text: "What went wrong first", support: 4, meanLift: expect.closeTo(1, 2) }],
      evidence: [{ clusterId: "Cracks0", support: 4, meanLift: expect.closeTo(1, 2), samplePostIds: ["Cracks3", "Cracks2", "Cracks1", "Cracks0"] }],
    });
  });

  it("isn't three posts, or four beside too few others: that is luck as often as not", async () => {
    plenty();
    several("Cracks", 20, {}, 1000, [29, 22, 15]);
    await score();
    expect(["Cracks0", "Cracks1", "Cracks2"].map((id) => reward(id).R_baseline > 0.3)).toEqual([true, true, true]);
    expect(stand.asked).toEqual([]);

    fake = new FakeFirestore();
    stand.rows.clear();
    usual();
    several("Cracks", 20);
    await score();
    expect(stand.asked).toEqual([]);
  });

  it("isn't a launch: every post of two weeks, however many there were", async () => {
    plenty();
    several("Launch", 40, {}, 1000, [22, 21, 20, 19, 18, 17, 16]);
    await score();
    expect(kindOf("Launch6")).toBe("Launch0");
    expect(stand.asked).toEqual([]);
    // One more that does as well, weeks before, and it did so again and again.
    fake.seed(POST_PERFORMANCE, "Launch7", post(34, 40, { ...settled, sourcePostId: "Launch7", body: "Launch and what came of it, part 0" }));
    fake.seed(POST_PERFORMANCE, "Launch8", post(8, 40, { ...settled, sourcePostId: "Launch8", body: "Launch and what came of it, part 9" }));
    await score();
    expect(stand.asked).toHaveLength(2);
    expect(stand.asked[0]).toContain("#1 [9 posts, ");
  });

  it("isn't a kind that was only ever held to what is typical anywhere", async () => {
    // As every post was before its brand's own could be read: 4 in 100 beat a made up 2 in 100, on a
    // brand whose posts usually get 8.
    const old = { reward: { R_baseline: 0.58, R_final: 0.58, z: 1.3, z_cluster: 0, novelty: 1, tier: "cold", computedAt: "x" }, rewardStatus: "scored" };
    const days = [66, 59, 52, 45];
    several("Hiring", 40, { ...old, clusterId: "Hiring0" }, 1000, days);
    days.forEach((at, i) => stand.rows.set(`Hiring${i}`, { id: `Hiring${i}`, channel: "linkedin", u: logOutcome(0.04), day: post(at, 0).publishedAt.slice(0, 10), above: true, clusterId: "Hiring0", topic: topicOf("Hiring") }));
    Array.from({ length: 15 }, (_, i) => 15 + i * 5).forEach((at) => fake.seed(POST_PERFORMANCE, `usual${at}`, post(at, 80, { ...old, clusterId: `usual${at}` })));
    fake.seed(POST_PERFORMANCE, "Hiring4", post(8, 41, { ...settled, body: "Hiring one more potter" }));
    await score();
    expect(["Hiring0", "Hiring1", "Hiring2", "Hiring3", "Hiring4"].map((id) => reward(id).tier)).toEqual(["below", "below", "below", "below", "below"]);
    expect(stand.asked).toEqual([]);
  });

  it("isn't a kind too few people saw, whatever its rate", async () => {
    plenty();
    several("Tips", 4, {}, 60);
    several("Cracks", 20, {}, 1000, [35, 28, 21, 14]);
    await score();
    expect(stand.asked).toHaveLength(2);
    expect(stand.asked[0]).toContain("Cracks and what came of it");
    expect(stand.asked[0]).not.toContain("Tips and what came of it");

    // Nor do they make a proven kind of the next one, which plenty of people saw.
    fake.seed(POST_PERFORMANCE, "Tips4", post(8, 40, { ...settled, body: "Tips one more time" }));
    await score();
    expect(reward("Tips4").tier).toBe("scored");
    expect(stand.asked).toHaveLength(2);
  });

  it("isn't a kind with four good posts among many that plenty of people saw and few answered", async () => {
    plenty();
    [66, 58, 46, 38, 26, 18].forEach((days, i) => fake.seed(POST_PERFORMANCE, `flop${i}`, post(days, 3, { ...settled, body: "Cracks and what came of it" })));
    several("Cracks", 20);
    await score();
    expect(["Cracks0", "Cracks1", "Cracks2", "Cracks3"].map((id) => reward(id).R_baseline > 0.3)).toEqual([true, true, true, true]);
    expect(stand.asked).toEqual([]);
  });

  it("is asked about again when one more of a proven kind does better, and not when it doesn't", async () => {
    plenty();
    several("Cracks", 20, {}, 1000, [71, 64, 57, 50, 43, 36, 29, 22, 15]);
    await score();
    expect(stand.asked).toHaveLength(2);
    // It is still proven, with ten in all.
    fake.seed(POST_PERFORMANCE, "plain", post(9, 10, { ...settled, body: "Cracks one more time" }));
    await score();
    // Nor when one of another kind does better, which says nothing new of this one.
    fake.seed(POST_PERFORMANCE, "other", post(8.5, 40, { ...settled, body: "Glazes that ran" }));
    await score();
    expect(["plain", "other"].map((id) => reward(id).R_baseline > 0.3)).toEqual([false, true]);
    expect(stand.asked).toHaveLength(2);
    fake.seed(POST_PERFORMANCE, "again", post(8, 22, { ...settled, body: "Cracks and one last time" }));
    await score();
    expect(stand.asked).toHaveLength(4);
    expect(stand.asked[2]).toContain("#1 [11 posts, ");
    expect(stand.asked[2]).toContain("10 of them clearly above the brand's usual]");
  });

  it("isn't looked for when no post did better, so a pass like most reads no more than it scores with", async () => {
    usual();
    const queries = async (id: string, actions: number) => {
      const before = runs.length;
      fake.seed(POST_PERFORMANCE, id, post(9, actions, settled));
      expect(await score()).toBe(1);
      return runs.length - before;
    };
    const plain = await queries("plain", 10);
    // The learner's own look at every scored post.
    expect(await queries("better", 40)).toBeGreaterThan(plain);
  });

  it("isn't a kind that only ever did as the others do", async () => {
    plenty();
    several("Notices", 10);
    several("Cracks", 20, {}, 1000, [35, 28, 21, 14]);
    await score();
    expect([0, 1, 2, 3].map((i) => reward(`Notices${i}`).tier)).toEqual(["scored", "scored", "scored", "scored"]);
    expect(stand.asked).toHaveLength(2);
    expect(stand.asked[0]).toContain("Cracks and what came of it");
    expect(stand.asked[0]).not.toContain("Notices and what came of it");
  });

  it("isn't told by old marks that wouldn't be given today", async () => {
    // Four from before the brand's own posts could be read, too old to be scored again, each marked as
    // better than a made up usual. They did half as well as this brand's posts do.
    [117, 110, 103, 96].forEach((days, i) => stand.rows.set(`Hiring${i}`, { id: `Hiring${i}`, channel: "linkedin", u: logOutcome(0.04), day: post(days, 0).publishedAt.slice(0, 10), above: true, clusterId: "Hiring0", topic: topicOf("Hiring") }));
    Array.from({ length: 15 }, (_, i) => 15 + i * 5).forEach((at) => fake.seed(POST_PERFORMANCE, `usual${at}`, post(at, 80, { clusterId: `usual${at}` })));
    fake.seed(POST_PERFORMANCE, "Hiring4", post(8, 160, { ...settled, body: "Hiring one more potter" }));
    await score();
    expect(reward("Hiring4")).toMatchObject({ tier: "scored", novelty: 0 });
    expect(stand.asked).toEqual([]);
  });
});

it("a brand's posts are read back once scored, however long its name and its programme's", async () => {
  vi.stubEnv("POST_PATTERNS_LEARN_ENABLED", "");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const long = "The Northwind Bakery and Kiln Company of the Upper Valley";
  const ctx: TenantContext = { ...A, tenantId: slugifyTenantId(long) };
  const programme = `${slugifyTenantId(long).replace("ten_", "")}-1a2b3c`; // createWorkspace: 40 of the name and six more
  const ids = [12, 11, 10, 9, 8].map((days) => {
    const key = scheduledPostDedupeKey(programme, "0f9bfc4e-55d0-4c0b-8f0e-6a4f7c1d2e3f", `atom_0f9bfc4e-55d0-4c0b-8f0e-6a4f7c1d2e${days + 10}`);
    const id = postPerformanceDocId(ctx.tenantId, "linkedin", key);
    fake.seed(POST_PERFORMANCE, id, post(days, 10, { ...settled, tenantId: ctx.tenantId, sourcePostId: key }));
    return id;
  });
  expect(await score(ctx)).toBe(5);
  expect((await listScoredForChannel(ctx, "linkedin", 50, fake)).map((p) => p.clusterId)).toEqual([...ids].reverse());
  expect(await listPostPerformance(ctx, { channel: "linkedin", sinceIso: new Date(NOW - 90 * DAY).toISOString(), limit: 100 }, fake)).toHaveLength(5);
  expect(await readPostPerformance(ctx, ids[0]!, fake)).toMatchObject({ clusterId: ids[0], rewardStatus: "scored" });
  expect(warn).not.toHaveBeenCalled();
});

describe("what the page What's working shows", () => {
  const fragment = { directive: "Open with a question.", perform: [], avoid: [], sampleCount: 5, championScore: null, activeVersion: 1, latestVersion: 1, pinnedVersion: null, frozen: false };
  const read = async (db: FirestoreLike) => (await import("./steeringState")).getSteeringState(A, db);

  it("is what is in use on each channel, and says when its versions couldn't be read", async () => {
    fake.seed("tenants", "ten_kiln", { ...KILN, learnedPostPatterns: { channelFragments: { linkedin: fragment } } });
    expect(await read(indexCheckingFirestore(fake, runs))).toEqual([expect.objectContaining({ channel: "linkedin", directive: "Open with a question.", versions: [] })]);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await read(failingFirestore(fake, { ordered: [LEARNED_PATTERN_VERSIONS] }))).toEqual([expect.objectContaining({ directive: "Open with a question.", versions: null })]);
  });

  it("is a channel's versions too when the brand's own record never got to name one", async () => {
    fake.seed("tenants", "ten_kiln", KILN);
    fake.seed(LEARNED_PATTERN_VERSIONS, "v1", { tenantId: "ten_kiln", channel: "linkedin", version: 1, directive: "Open with a question.", perform: [], avoid: [], judgeRationale: "", evidence: [], createdBy: "auto", createdAt: "2026-12-20T12:00:00.000Z" });
    expect(await read(indexCheckingFirestore(fake, runs))).toEqual([expect.objectContaining({ channel: "linkedin", directive: null, versions: [expect.objectContaining({ version: 1 })] })]);
  });

  it("says whether new posts follow it, by the switch that has them do so", async () => {
    vi.stubEnv("CONTENT_STEERING_ENABLED", "true");
    vi.spyOn(await import("./steeringState"), "getSteeringState").mockResolvedValue([]);
    const { default: Page } = await import("@/app/admin/brand-kit/steering/page");
    const NOT_YET = "New posts don&#x27;t follow this guidance yet.";
    expect(renderToStaticMarkup(await Page())).toContain(NOT_YET);
    vi.stubEnv("POST_PATTERNS_INJECT_ENABLED", "true");
    expect(renderToStaticMarkup(await Page())).not.toContain(NOT_YET);
  });

  it("is never that nothing was learned when it couldn't be read", async () => {
    // The page has no database here, so it can't be read.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("CONTENT_STEERING_ENABLED", "true");
    const { default: Page } = await import("@/app/admin/brand-kit/steering/page");
    const shown = renderToStaticMarkup(await Page());
    expect(shown).toContain("What YouGrow learned from your posts couldn&#x27;t be read just now.");
    expect(shown).not.toContain("Nothing learned yet");
  });
});

describe("the hashtag leaderboard", () => {
  it("counts the brand's scored posts by hashtag", async () => {
    const { getHashtagLeaderboard } = await import("./hashtags");
    fake.seed(POST_PERFORMANCE, "a", post(20, 10));
    fake.seed(POST_PERFORMANCE, "b", post(200, 40, { hashtags: ["kilns", "glaze"] }));
    const list = await getHashtagLeaderboard(A, { db: indexCheckingFirestore(fake, runs) });
    expect(list.map((e) => [e.tag, e.postCount, e.topPosts.map((p) => p.postId)])).toEqual([
      ["kilns", 2, ["post 200", "post 20"]],
      ["glaze", 1, ["post 200"]],
    ]);
    const shown = renderToStaticMarkup(MarketIntelView({ leaderboard: list, trends: [] }));
    expect(shown).toContain("2 posts · ");
    expect(shown).toContain("1 post · ");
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
