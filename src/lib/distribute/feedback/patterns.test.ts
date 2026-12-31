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
/** Posts of one kind, one every eight days. */
const kind = (name: string, rates: number[], over?: Over, from = 1) => rates.map((rate, i) => post(name, i * 8 + from, rate, over));
/** Eight of a good kind, beside eight of one that is better still. */
const twoGood = (good: string, best: string) => [...kind(good, Array.from({ length: 8 }, () => 0.05)), ...kind(best, Array.from({ length: 8 }, () => 0.12), {}, 5), ...others({}, 64)];
/** Posts, each its own kind, that got about what the brand usually gets, one a day: twenty, unless `n` says otherwise. */
const others = (over?: Over, n = 20) => Array.from({ length: n }, (_, i) => post(`other ${i} `, i + 1, i % 2 ? 0.022 : 0.018, over));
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
    expect(deterministicRationale([held(kind("c1", four))])).toBe("Learned from one proven kind of post: 4 posts, typically with 151% more engagement per view than your other posts from around the same time, 4 of them clearly above your usual.");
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
    expect(deterministicRationale([held(quiet)])).toBe("Learned from one proven kind of post: 5 posts, 5 of them clearly above your usual.");
  });

  it("is never less than nothing at all", () => {
    // Nobody did anything with these, whose usual was half that of the posts beside them.
    const flat = kind("c1", [0, 0, 0, 0], { usual: 0.01 });
    expect(meanLift(held(flat, others({ usual: 0.005 })))).toBe(-1);
  });

  it("of several kinds, says how many there are and what the strongest did", () => {
    const both = provenAmong(twoGood("a", "b"));
    expect(both.map((c) => c.clusterId)).toEqual(["b", "a"]);
    expect(deterministicRationale(both)).toBe("Learned from 2 proven kinds of post. The strongest: 8 posts, typically with 564% more engagement per view than your other posts from around the same time, 8 of them clearly above your usual.");
    expect(deterministicRationale([])).toBe("");
  });
});

describe("promotedClusters (what counts as proven)", () => {
  it("is a kind whose posts did better than the others by more than luck would explain: four of them, not three", () => {
    expect(proven(...kind("c1", [0.06, 0.07, 0.06, 0.07]))).toEqual(["c1"]);
    expect(proven(...kind("c1", [0.06, 0.07, 0.06]))).toEqual([]);
  });

  it("isn't one held to a few other posts, as that is luck too", () => {
    const five = kind("c1", [0.06, 0.06, 0.06, 0.06, 0.06]);
    const ten = Array.from({ length: 10 }, (_, i) => post(`other ${i} `, i * 3 + 2, i % 2 ? 0.022 : 0.018));
    expect(provenAmong([...five, ...ten]).map((c) => c.clusterId)).toEqual(["c1"]);
    expect(provenAmong([...five, ...ten.slice(1)])).toEqual([]);
    expect(provenAmong(five)).toEqual([]);
  });

  it("asks for three good ones, each a week or more after the last, as one good week lifts everything that comes out in it", () => {
    // Nine days, from a Sunday to the Monday of the week after next: three weeks as a calendar has them.
    const nineDays = [4, 5, 6, 7, 8, 9, 10, 11, 12].map((day) => post("c1", day, 0.06));
    expect(proven(...nineDays)).toEqual([]);
    expect(proven(...nineDays, post("c1", 18, 0.02))).toEqual([]); // two weeks after the first, and an ordinary one
    expect(proven(...nineDays, post("c1", 17, 0.06))).toEqual([]);
    expect(proven(...nineDays, post("c1", 18, 0.06))).toEqual(["c1"]);
    // Two weeks apart, and only twice.
    expect(proven(...[1, 2, 3, 15, 16, 17].map((day) => post("c1", day, 0.06)))).toEqual([]);
  });

  it("is held to the posts from around the same time: a launch lifts everything that comes out in it", () => {
    // Four weeks that did three times as well as those before and after them, most of their posts of one kind.
    const before = Array.from({ length: 20 }, (_, i) => post(`before ${i} `, i + 1, i % 2 ? 0.022 : 0.018));
    const after = Array.from({ length: 20 }, (_, i) => post(`after ${i} `, i + 61, i % 2 ? 0.022 : 0.018));
    const launch = Array.from({ length: 14 }, (_, i) => post("launch", 30 + i * 2, i % 2 ? 0.066 : 0.054));
    const beside = (rate: number) => Array.from({ length: 13 }, (_, i) => post(`beside ${i} `, 31 + i * 2, i % 2 ? rate * 1.1 : rate * 0.9));
    expect(provenAmong([...before, ...launch, ...beside(0.06), ...after])).toEqual([]);
    // The same posts, when the others that came out in them did as posts usually do.
    const [kindOfPost] = provenAmong([...before, ...launch, ...beside(0.02), ...after]);
    expect(kindOfPost).toMatchObject({ clusterId: "launch", others: { length: 13 } });
    // And when nothing else came out in them there is nothing to tell it by.
    expect(provenAmong([...before, ...launch, ...after])).toEqual([]);
  });

  it("is held to those of its first day and its last too, and to none from the day before or after", () => {
    const beside = [29, 30, 56, 57].map((day) => post(`on ${day} `, day, 0.02));
    const { others: from } = held([30, 43, 56].map((day) => post("c1", day, 0.06)), beside);
    expect(from.map((m) => m.kind)).toEqual(["on 30 ", "on 56 "]);
  });

  it("is held to the three others up to each of its posts and the three after it, each of them once", () => {
    const daily = Array.from({ length: 40 }, (_, i) => post(`on ${i + 1} `, i + 1, 0.02)).reverse();
    const days = (own: number[]) => held(own.map((day) => post("c1", day, 0.06)), daily).others.map((m) => Number(m.kind.slice(3)));
    expect(days([5, 20, 22, 35])).toEqual([5, 6, 7, 8, 18, 19, 20, 21, 22, 23, 24, 25, 33, 34, 35]);
    // The nearest there are, however far away.
    expect(held([5, 20, 35].map((day) => post("c1", day, 0.06)), daily.filter((_, i) => i % 8 === 0)).others.map((m) => m.kind)).toEqual(["on 8 ", "on 16 ", "on 24 ", "on 32 "]);
  });

  it("isn't one that comes out only when everything does well, or rests while everything does badly", () => {
    const near = (rate: number, i: number) => rate * (i % 2 ? 1.1 : 0.9);
    // Three launches seven weeks apart, two posts of one kind in each beside two others, and a post every other day between them.
    const launches = [15, 64, 113];
    const between = Array.from({ length: 70 }, (_, i) => i * 2 + 1).filter((day) => !launches.some((at) => day >= at - 3 && day <= at + 10));
    const launch = launches.flatMap((at, i) => [post("shipped", at, near(0.05, i)), post("shipped", at + 4, near(0.05, i + 1))]);
    const beside = launches.flatMap((at, i) => [2, 6].map((d) => post(`beside ${at + d} `, at + d, near(0.05, i + d / 2))));
    const quiet = between.map((day, i) => post(`between ${day} `, day, near(0.02, i)));
    expect(provenAmong([...launch, ...beside, ...quiet])).toEqual([]);
    // The same posts, when what came out beside them did as posts usually do.
    expect(provenAmong([...launch, ...beside.map((p) => post(p.clusterId!, Number(p.clusterId!.slice(7)), 0.02)), ...quiet]).map((c) => c.clusterId)).toEqual(["shipped"]);
    // A series that rests for six weeks in which everything gets a third.
    const series = [1, 8, 15, 22, 71, 78, 85, 92].map((day, i) => post("weekly", day, near(0.02, i)));
    const rest = Array.from({ length: 48 }, (_, i) => i * 2 + 2).map((day, i) => post(`rest ${day} `, day, near(day > 24 && day < 70 ? 0.007 : 0.02, i)));
    expect(provenAmong([...series, ...rest])).toEqual([]);
  });

  it("isn't an ordinary kind beside a really poor one, or one of two kinds and nothing else", () => {
    const plain = kind("plain", Array.from({ length: 10 }, (_, i) => (i % 2 ? 0.022 : 0.018)), { usual: 0.012 });
    const poor = Array.from({ length: 20 }, (_, i) => post("poor", i * 4 + 2, 0.004, { usual: 0.012 }));
    const few = others({ usual: 0.012 }).slice(0, 6);
    const clusters = groupByCluster([...plain, ...poor, ...few]);
    const among = heldToOthers(clusters)[0]!;
    expect(standing(among.members.map((m) => m.beyond), among.others.map((m) => m.beyond))).toBeGreaterThan(SURE);
    expect(among.members.every((m) => m.above)).toBe(true);
    expect(promotedClusters(clusters)).toEqual([]);
    expect(provenAmong([...plain, ...poor])).toEqual([]);
  });

  it("isn't one that does more for each view and less in all, as posts few people see do", () => {
    const seen = (views: number) => kind("c1", [0.05, 0.05, 0.05, 0.05], { views });
    expect(proven(...seen(300))).toEqual([]);
    expect(proven(...seen(400))).toEqual(["c1"]); // twenty each, as the others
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
    const [c] = provenAmong([...kind("c1", [0.06, 0.06, 0.02, 0.06, 0.05, 0.06, 0.06]), ...others()]);
    expect(deterministicRationale([c!])).toContain("7 posts, typically with 174% more engagement per view than your other posts from around the same time, 6 of them clearly above your usual");
  });

  it("puts the strongest first", () => {
    expect(provenAmong(twoGood("good", "best")).map((c) => c.clusterId)).toEqual(["best", "good"]);
  });
});

describe("avoidClusters", () => {
  it("is a kind that clearly did worse, asked for as surely as a proven one: four times, three of them a week apart", () => {
    expect(avoided(...kind("bad", [0.004, 0.005, 0.004, 0.005]))).toEqual(["bad"]);
    expect(avoided(...kind("bad", [0.004, 0.005, 0.004]))).toEqual([]);
    expect(avoided(...[4, 5, 6, 7, 8, 9, 10, 11, 12].map((day) => post("bad", day, 0.004)))).toEqual([]);
  });
  it("isn't an ordinary kind when two are much better, whether or not both of them are proven yet", () => {
    const usual = 0.04;
    const best = Array.from({ length: 20 }, (_, i) => post("best", i * 5 + 1, 0.08, { usual }));
    const good = Array.from({ length: 20 }, (_, i) => post("good", i * 5 + 2, 0.08, { usual }));
    const plain = Array.from({ length: 20 }, (_, i) => post("plain", i * 5 + 3, 0.02, { usual }));
    const clusters = groupByCluster([...best, ...good, ...plain, ...others({ usual }).slice(0, 6)]);
    const but = (...proven: string[]) => avoidClusters(clusters, clusters.filter((c) => proven.includes(c.clusterId))).map((c) => c.clusterId);
    expect(but("best", "good")).toEqual([]);
    expect(but("best")).toEqual([]);
    expect(but()).toEqual(["plain"]);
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
    // Nor before that one is proven.
    expect(avoidClusters(clusters, [])).toEqual([]);
  });
  it("is never one that travels: less for each view, and more engagement in all than the others get", () => {
    const far = (views: number) => kind("far", [0.006, 0.006, 0.006, 0.006, 0.006], { views });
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
