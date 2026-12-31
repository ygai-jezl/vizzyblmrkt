import { describe, it, expect, afterEach } from "vitest";
import {
  groupByCluster,
  heldToOthers,
  promotedClusters,
  avoidClusters,
  deterministicRationale,
  injectionCohortForNode,
  meanLift,
} from "./patterns";
import { logOutcome, rewardFor, standing, SURE } from "./reward";
import type { PostPerformance, PostReward } from "@/lib/types/postPerformance";

interface Over {
  /** What the brand's posts usually got when it was scored: 2 in 100 views by default. */
  usual?: number;
  views?: number;
  reward?: Partial<PostReward>;
}

/** A scored post of `kind` that got `rate` of its views to do something, `day` days into the year. */
function post(kind: string, day: number, rate: number, { usual = 0.02, views = 1000, reward = {} }: Over = {}): PostPerformance {
  const at = new Date(Date.UTC(2026, 0, day)).toISOString();
  const likes = Math.round(views * rate);
  return {
    id: `${kind}${day}`,
    tenantId: "t",
    channel: "linkedin",
    sourcePostId: `${kind}${day}`,
    workspaceId: "w",
    contentPlanId: "p",
    nodeId: "n",
    body: `body ${kind}${day}`,
    hashtags: [],
    snapshots: [],
    rewardStatus: "scored",
    publishedAt: at,
    createdAt: at,
    updatedAt: at,
    clusterId: kind,
    measurement: { windowClosedAt: at, ageHoursAtMeasure: 168, metrics: { impressions: views, likes, comments: 0, shares: 0 }, actions: likes, ER: rate, composite: rate },
    reward: { ...rewardFor({ u: logOutcome(rate), baseline: { m: logOutcome(usual), mad: 0.5, n: 20 }, novelty: 1, before: [] }), computedAt: at, ...reward },
  };
}
/** Posts of one kind, one every five days. */
const kind = (name: string, rates: number[], over?: Over) => rates.map((rate, i) => post(name, i * 5 + 1, rate, over));
/** Twenty posts, each its own kind, that got about what the brand usually gets. */
const others = (over?: Over) => Array.from({ length: 20 }, (_, i) => post(`other ${i} `, i + 1, i % 2 ? 0.022 : 0.018, over));
const provenAmong = (posts: PostPerformance[]) => promotedClusters(groupByCluster(posts));
const proven = (...posts: PostPerformance[]) => provenAmong([...posts, ...others()]).map((c) => c.clusterId);
const avoided = (...posts: PostPerformance[]) => {
  const clusters = groupByCluster([...posts, ...others()]);
  return avoidClusters(clusters, promotedClusters(clusters)).map((c) => c.clusterId);
};
/** The one kind `posts` are, beside twenty others. */
const held = (posts: PostPerformance[], beside = others()) => heldToOthers(groupByCluster([...posts, ...beside]))[0]!;

describe("groupByCluster", () => {
  it("groups scored posts by clusterId", () => {
    const groups = groupByCluster([...kind("c1", [0.05, 0.06]), ...kind("c2", [0.01])]);
    expect(groups.map((g) => [g.clusterId, g.members.length])).toEqual([["c1", 2], ["c2", 1]]);
  });

  it("leaves out what the scorer turned away: too few saw it, too good to believe, or nothing to compare it with", () => {
    const tier = (t: PostReward["tier"]) => kind(t, [0.09, 0.09, 0.09], { reward: { tier: t } });
    // One from before the brand's own posts could be read has no usual, whatever else it says.
    const old = kind("old", [0.09, 0.09, 0.09], { reward: { usual: undefined } });
    const groups = groupByCluster([...tier("cold"), ...tier("quarantined"), ...old, ...tier("scored"), ...tier("below")]);
    expect(groups.map((g) => g.clusterId)).toEqual(["scored", "below"]);
    expect(proven(...tier("cold"), ...tier("quarantined"), ...old)).toEqual([]);
  });
});

describe("how much better a kind of post did", () => {
  const four = [0.05, 0.05, 0.05, 0.05];

  it("is its engagement for each view against the brand's other posts, not the reward score", () => {
    // Half the others got 1.8 in 100 and half 2.2: 5 in 100 is two and a half times what lies between.
    expect(meanLift(held(kind("c1", four)))).toBeCloseTo(1.52, 1);
    expect(deterministicRationale([held(kind("c1", four))])).toBe("Learned from 1 proven pattern: 4 posts, typically with 151% more engagement per view than your other posts, 4 of them clearly above your usual.");
  });

  it("is what they typically did: one that took off doesn't stand for the rest", () => {
    expect(meanLift(held(kind("c1", [0.02, 0.02, 0.02, 0.02, 0.4])))).toBeLessThan(0.12);
  });

  it("holds each post to the usual of its own time, so a kind isn't better for coming out later", () => {
    // The account grew fourfold: these came out at the end of it and did what everything did by then.
    const late = kind("c1", [0.08, 0.08, 0.08, 0.08], { usual: 0.08 });
    expect(meanLift(held(late))).toBeCloseTo(0, 1);
    expect(proven(...late)).toEqual([]);
  });

  it("gives no share when most of them had a usual of nothing at all", () => {
    const quiet = [...kind("c1", [0.03, 0.03, 0.03, 0.02], { usual: 0 }), post("c1", 30, 0.03, { usual: 0.0001 })];
    expect(meanLift(held(quiet))).toBeNull();
    expect(deterministicRationale([held(quiet)])).toBe("Learned from 1 proven pattern: 5 posts, 5 of them clearly above your usual.");
  });

  it("tells of several kinds as one, against the posts of none of them", () => {
    const [a, b] = provenAmong([...kind("a", [0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05]), ...kind("b", [0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05]), ...others(), ...others()]);
    expect(deterministicRationale([a!, b!])).toBe("Learned from 2 proven patterns: 16 posts, typically with 151% more engagement per view than your other posts, 16 of them clearly above your usual.");
  });
});

describe("promotedClusters (what counts as proven)", () => {
  it("is a kind whose posts did better than the others by more than luck would explain: four of them, not three", () => {
    expect(proven(...kind("c1", [0.06, 0.07, 0.06, 0.07]))).toEqual(["c1"]);
    expect(proven(...kind("c1", [0.06, 0.07, 0.06]))).toEqual([]);
  });

  it("isn't one held to a few other posts, as that is luck too", () => {
    const five = kind("c1", [0.06, 0.06, 0.06, 0.06, 0.06]);
    expect(provenAmong([...five, ...others().slice(0, 9)]).map((c) => c.clusterId)).toEqual(["c1"]);
    expect(provenAmong([...five, ...others().slice(0, 8)])).toEqual([]);
    expect(provenAmong(five)).toEqual([]);
  });

  it("asks for good ones in three different weeks, as a launch lifts everything that comes out beside it", () => {
    // Weeks as a calendar has them: Monday 5 to Friday 9 January 2026, then Thursday 15 and Friday 16.
    const twoWeeks = [5, 6, 7, 8, 9, 15, 16].map((day) => post("c1", day, 0.06));
    expect(proven(...twoWeeks)).toEqual([]);
    expect(proven(...twoWeeks, post("c1", 19, 0.02))).toEqual([]); // a third week, with an ordinary one
    expect(proven(...twoWeeks, post("c1", 19, 0.06))).toEqual(["c1"]);
  });

  it("isn't a kind that did better three times and worse six: what it usually does is what counts", () => {
    const mixed = kind("c1", [0.032, 0.012, 0.032, 0.012, 0.012, 0.032, 0.012, 0.012, 0.012]);
    expect(groupByCluster(mixed)[0]!.members.filter((m) => m.above)).toHaveLength(3);
    expect(proven(...mixed)).toEqual([]);
  });

  it("isn't one whose other posts plenty of people saw and next to nobody answered", () => {
    const flops = [0.003, 0.002, 0.003, 0.004, 0.002];
    expect(proven(...kind("c1", [0.05, 0.05, 0.05, 0.05, ...flops]))).toEqual([]);
    // The same four with five more that did as well are.
    expect(proven(...kind("c1", [0.05, 0.05, 0.05, 0.05, 0.04, 0.05, 0.04, 0.05, 0.04]))).toEqual(["c1"]);
  });

  it("isn't one that took off now and then, and otherwise did as the others do", () => {
    const some = kind("c1", [0.02, 0.3, 0.019, 0.021, 0.2, 0.02, 0.3, 0.019, 0.021]);
    expect(groupByCluster(some)[0]!.members.filter((m) => m.above)).toHaveLength(3);
    expect(proven(...some)).toEqual([]);
  });

  it("isn't one that beat the usual when everything else did too", () => {
    const growing = others().map((p) => ({ ...p, measurement: { ...p.measurement!, ER: 0.05 }, reward: { ...p.reward!, R_baseline: 0.6 } }));
    expect(provenAmong([...kind("c1", [0.05, 0.05, 0.05, 0.05, 0.05, 0.05]), ...growing])).toEqual([]);
    expect(provenAmong([...kind("c1", [0.09, 0.09, 0.09, 0.09, 0.09, 0.09]), ...growing]).map((c) => c.clusterId)).toEqual(["c1"]);
  });

  it("isn't one a hair above all the others: its posts have to be clearly better, each by itself", () => {
    const hair = kind("c1", [0.0225, 0.0225, 0.0225, 0.0225, 0.0225, 0.0225]);
    expect(standing(held(hair).members.map((m) => m.beyond), held(hair).others.map((m) => m.beyond))).toBeGreaterThan(SURE);
    expect(proven(...hair)).toEqual([]);
  });

  it("is one with a poor post or two, when all of them together still stand well above the others", () => {
    const [c] = provenAmong([...kind("c1", [0.06, 0.06, 0.02, 0.06, 0.05, 0.06]), ...others()]);
    expect(deterministicRationale([c!])).toContain("6 posts, typically with 174% more engagement per view than your other posts, 5 of them clearly above your usual");
  });

  it("puts the strongest first", () => {
    const eight = (rate: number) => Array.from({ length: 8 }, () => rate);
    const beside = [...others(), ...others(), ...others()];
    expect(provenAmong([...kind("good", eight(0.05)), ...kind("best", eight(0.12)), ...beside]).map((c) => c.clusterId)).toEqual(["best", "good"]);
  });
});

describe("avoidClusters", () => {
  it("is a kind that clearly did worse, asked for as surely as a proven one: four times, in three weeks", () => {
    expect(avoided(...kind("bad", [0.004, 0.005, 0.004, 0.005]))).toEqual(["bad"]);
    expect(avoided(...kind("bad", [0.004, 0.005, 0.004]))).toEqual([]);
    expect(avoided(...[5, 6, 7, 8, 9, 15, 16].map((day) => post("bad", day, 0.004)))).toEqual([]);
  });
  it("names real flops: seen by plenty, answered by next to nobody", () => {
    expect(avoided(...kind("bad", Array.from({ length: 12 }, (_, i) => (i % 2 ? 0.001 : 0.002))))).toEqual(["bad"]);
  });
  it("isn't one a little below the usual, or good one time in three", () => {
    expect(avoided(...kind("so so", [0.0165, 0.017, 0.0165, 0.017, 0.0165, 0.017]))).toEqual([]);
    expect(avoided(...kind("mixed", [0.032, 0.012, 0.032, 0.012, 0.012, 0.012, 0.032]))).toEqual([]);
  });
  it("isn't an ordinary kind because a much better one stands beside it", () => {
    // Half the brand's posts are of a kind that does four times as well: the usual lies between the two.
    const best = Array.from({ length: 20 }, (_, i) => post("best", i * 5 + 1, 0.08, { usual: 0.04 }));
    const beside = others({ usual: 0.04 });
    const plain = Array.from({ length: 20 }, (_, i) => post("plain", i * 5 + 2, i % 2 ? 0.018 : 0.022, { usual: 0.04 }));
    const clusters = groupByCluster([...best, ...plain, ...beside]);
    const promoted = promotedClusters(clusters);
    expect(promoted.map((c) => c.clusterId)).toEqual(["best"]);
    expect(clusters.find((c) => c.clusterId === "plain")!.members.every((m) => m.below)).toBe(true);
    expect(avoidClusters(clusters, promoted)).toEqual([]);
    expect(avoidClusters(clusters, []).map((c) => c.clusterId)).toEqual(["plain"]);
  });
  it("is never one that travels: less for each view, and more engagement in all than the others get", () => {
    const far = (views: number) => [0, 1, 2, 3, 4].map((i) => post("far", i * 5 + 1, 0.006, { views }));
    expect(avoided(...far(12_000))).toEqual([]);
    expect(avoided(...far(1000))).toEqual(["far"]);
  });
});

describe("injectionCohortForNode (permanent holdout)", () => {
  const saved = process.env.POST_PATTERNS_HOLDOUT_PCT;
  afterEach(() => {
    if (saved === undefined) delete process.env.POST_PATTERNS_HOLDOUT_PCT;
    else process.env.POST_PATTERNS_HOLDOUT_PCT = saved;
  });

  it("is deterministic for the same node id", () => {
    expect(injectionCohortForNode("node_abc")).toBe(injectionCohortForNode("node_abc"));
  });
  it("assigns everyone to injected when holdout is 0%", () => {
    process.env.POST_PATTERNS_HOLDOUT_PCT = "0";
    for (const id of ["a", "b", "c", "d", "e"]) expect(injectionCohortForNode(id)).toBe("injected");
  });
  it("carves out roughly the configured fraction across many ids", () => {
    process.env.POST_PATTERNS_HOLDOUT_PCT = "20";
    let holdout = 0;
    const N = 2000;
    for (let i = 0; i < N; i++) if (injectionCohortForNode(`node_${i}`) === "holdout") holdout++;
    const frac = holdout / N;
    expect(frac).toBeGreaterThan(0.12); // ~20% ± sampling
    expect(frac).toBeLessThan(0.28);
  });
});
