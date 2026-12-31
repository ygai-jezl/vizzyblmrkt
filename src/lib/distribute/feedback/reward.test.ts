import { describe, it, expect } from "vitest";
import {
  logOutcome,
  median,
  scaledMad,
  computeBaseline,
  EXEMPLAR_MIN,
  robustZ,
  clampTanh,
  noveltyFromSim,
  passesFloors,
  isSameCluster,
  rewardFor,
  determineTier,
  didBetter,
  didWorse,
  harvestable,
  isProof,
  rateOf,
  REACH_FLOOR,
  seenEnough,
  standing,
  SURE,
  type Baseline,
  type RewardTier,
} from "./reward";

describe("statistics primitives", () => {
  it("median handles odd/even", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
  });
  it("scaledMad is outlier-resistant", () => {
    // one huge outlier barely moves the MAD (unlike stddev)
    const xs = [1, 1, 1, 1, 100];
    expect(scaledMad(xs, median(xs))).toBeLessThan(1); // median=1, |dev| mostly 0
  });
  it("clampTanh is bounded and monotonic", () => {
    expect(clampTanh(0)).toBe(0);
    expect(clampTanh(4)).toBeGreaterThan(0.9);
    expect(clampTanh(-4)).toBeLessThan(-0.9);
    expect(clampTanh(100)).toBeLessThanOrEqual(1);
  });
});

describe("computeBaseline", () => {
  it("the usual is the brand's own, however few posts it has: cards say 'your usual' of it", () => {
    for (const [usual, posts] of [[0.02, 40], [0.08, 3], [0.01, 6]] as const) {
      const b = computeBaseline(Array.from({ length: posts }, () => logOutcome(usual)));
      expect(b.n).toBe(posts);
      expect(rateOf(b.m)).toBeCloseTo(usual, 6);
    }
    // With no posts at all, what is typical anywhere.
    expect(rateOf(computeBaseline([]).m)).toBeCloseTo(0.02, 6);
  });
  it("a post that did exactly the usual is neither better nor worse", () => {
    const usual = Array.from({ length: 6 }, () => logOutcome(0.08));
    const r = rewardFor({ u: logOutcome(0.08), baseline: computeBaseline(usual), novelty: 1, before: [] });
    expect(r).toMatchObject({ usual: expect.closeTo(0.08, 6), z: 0, tier: "scored" });
  });
  it("posts that all did the same don't make the next one's small difference count", () => {
    const b = computeBaseline(Array.from({ length: 60 }, () => logOutcome(0.02)));
    const tier = (er: number) => rewardFor({ u: logOutcome(er), baseline: b, novelty: 1, before: [] });
    expect(tier(0.022).R_final).toBeLessThan(EXEMPLAR_MIN); // a tenth better
    expect(tier(0.026).R_final).toBeGreaterThan(EXEMPLAR_MIN); // a third better
    expect(tier(0.06).tier).toBe("scored"); // three times as good is believed
  });
  it("a few posts say little about the spread, so it leans on what is typical", () => {
    const wide = [0.001, 0.02, 0.4].map(logOutcome);
    const few = computeBaseline(wide);
    const many = computeBaseline(Array.from({ length: 20 }, () => wide).flat());
    expect(few.mad).toBeLessThan(many.mad);
    expect(few.mad).toBeGreaterThan(0.5);
  });
});

describe("floors + clustering thresholds", () => {
  it("passesFloors rejects tiny-reach / low-action posts", () => {
    expect(passesFloors({ impressions: 3, likes: 3, comments: 0, shares: 0 })).toBe(false); // reach
    expect(passesFloors({ impressions: 5000, likes: 2, comments: 0, shares: 0 })).toBe(false); // actions
    expect(passesFloors({ impressions: 5000, likes: 10, comments: 2, shares: 1 })).toBe(true);
  });
  it("a post is seen enough from 200 views, whatever was done with it", () => {
    expect(REACH_FLOOR).toBe(200);
    expect(seenEnough({ impressions: 200, likes: 0, comments: 0, shares: 0 })).toBe(true);
    expect(seenEnough({ impressions: 199, likes: 90, comments: 0, shares: 0 })).toBe(false);
  });
  it("five actions of any sort are enough to take a good rate for one, and four aren't", () => {
    expect(passesFloors({ impressions: 200, likes: 1, comments: 1, shares: 1, clicks: 2 })).toBe(true);
    expect(passesFloors({ impressions: 200, likes: 1, comments: 1, shares: 1, clicks: 1 })).toBe(false);
  });
  it("isSameCluster / noveltyFromSim ramp", () => {
    expect(isSameCluster(0.95)).toBe(true);
    expect(isSameCluster(0.9)).toBe(false);
    expect(noveltyFromSim(1)).toBe(0); // identical → no novelty
    expect(noveltyFromSim(0.85)).toBeCloseTo(1, 6); // at the ramp base → full novelty
    expect(noveltyFromSim(0)).toBe(1); // completely unrelated → capped at 1
  });
});

describe("rewardFor — the founder's history-aware rule", () => {
  // A healthy baseline: median ER ~2%, some spread, plenty of history.
  const baseline: Baseline = computeBaseline(
    Array.from({ length: 30 }, (_, i) => logOutcome(0.015 + (i % 5) * 0.004)),
  );

  it("a genuinely NOVEL post that beats baseline scores positive (soft exemplar, not promoted)", () => {
    const u = logOutcome(0.08); // ~4× the baseline median
    const r = rewardFor({ u, baseline, novelty: noveltyFromSim(0.1), before: [] });
    expect(r.novelty).toBe(1);
    expect(r.R_baseline).toBeGreaterThan(0.3);
    expect(r.R_final).toBeGreaterThan(0.3);
    // A lone novel post is a legit soft exemplar (harvestable), but promotion to the learned
    // directive is asked for separately, of every post of a kind (promotedClusters in patterns.ts).
    expect(r.tier).toBe("scored");
  });

  /** Earlier posts of one kind that got about `er`, `apart` from each other. */
  const kind = (er: number, apart: number) => [-1, 1, -1, 1].map((side) => logOutcome(er) + side * apart);

  it("a near-identical REPEAT sitting at its cluster mean earns ~0 (the core requirement)", () => {
    // The new post matches what its kind got AND is a near-duplicate (sim high → novelty 0).
    const r = rewardFor({ u: logOutcome(0.08), baseline, novelty: noveltyFromSim(0.98), before: kind(0.08, 0.15) });
    expect(r.novelty).toBe(0);
    expect(Math.abs(r.z_cluster)).toBeLessThan(1e-6);
    expect(Math.abs(r.R_final)).toBeLessThan(0.05); // ≈ 0 — no credit for a tired repeat
  });

  it("a repeat that BEATS its cluster earns positive via cluster lift", () => {
    const r = rewardFor({ u: logOutcome(0.15), baseline, novelty: 0, before: kind(0.05, 0.2) }); // well above its kind
    expect(r.z_cluster).toBeGreaterThan(0);
    expect(r.R_final).toBeGreaterThan(EXEMPLAR_MIN);
  });

  it("a repeat that UNDER-performs its cluster carries a negative (retire the template)", () => {
    const r = rewardFor({ u: logOutcome(0.02), baseline, novelty: 0, before: kind(0.1, 0.2) }); // below its kind
    expect(r.z_cluster).toBeLessThan(0);
    expect(r.R_final).toBeLessThan(0);
    expect(r.tier).toBe("below");
  });

  it("a repeat earns nothing with only one post before it, however well it did", () => {
    expect(rewardFor({ u: logOutcome(0.3), baseline, novelty: 0, before: [logOutcome(0.05)] }).R_final).toBe(0);
  });

  it("where all of a kind did nearly the same, a hair more or less than they did is neither", () => {
    const repeat = (er: number) => rewardFor({ u: logOutcome(er), baseline, novelty: 0, before: kind(0.08, 0.001) });
    expect(repeat(0.083).R_final).toBeLessThan(EXEMPLAR_MIN); // 4% more
    expect(repeat(0.077).R_final).toBeGreaterThan(-0.1); // 4% less
  });
});

describe("determineTier", () => {
  const u = logOutcome(0.02);
  it("cold when the baseline cohort is too small (even a strong score)", () => {
    expect(determineTier({ baselineN: 2, z: 3, u, R_final: 0.8 })).toBe("cold");
    expect(determineTier({ baselineN: 3, z: 3, u, R_final: 0.8 })).toBe("scored");
  });
  it("quarantines an extreme-z post (bot/viral ambiguity) that is high by any standard", () => {
    expect(determineTier({ baselineN: 20, z: 8, u: logOutcome(0.3), R_final: 0.9 })).toBe("quarantined");
    expect(determineTier({ baselineN: 20, z: 5, u: logOutcome(0.3), R_final: 0.9 })).toBe("scored");
    // A few likes on an account that usually gets none: far above its usual, and nothing odd about it.
    expect(determineTier({ baselineN: 20, z: 30, u, R_final: 0.9 })).toBe("scored");
  });
  it("below when net-negative, scored when positive with a real baseline", () => {
    expect(determineTier({ baselineN: 20, z: -1, u, R_final: -0.2 })).toBe("below");
    expect(determineTier({ baselineN: 20, z: 1, u, R_final: 0.4 })).toBe("scored");
  });
});

describe("isProof", () => {
  const tiers: RewardTier[] = ["cold", "quarantined", "below", "scored", "promoted"];
  it("is what was compared with the brand's own posts and seen by enough people, well or badly", () => {
    expect(tiers.filter((tier) => isProof({ tier, usual: 0.01 }))).toEqual(["below", "scored", "promoted"]);
  });
  it("isn't what an earlier build scored without them, whatever it said", () => {
    expect(tiers.filter((tier) => isProof({ tier }))).toEqual([]);
    // A usual of nothing at all is one it was compared with.
    expect(isProof({ tier: "scored", usual: 0 })).toBe(true);
  });
});

describe("didBetter", () => {
  const seen = { impressions: 1000, likes: 5, comments: 0, shares: 0 };
  it("is clearly above the usual, on enough views and enough actions", () => {
    expect(didBetter({ tier: "scored", usual: 0.01, R_baseline: 0.3 }, seen)).toBe(true);
    expect(didBetter({ tier: "scored", usual: 0.01, R_baseline: 0.29 }, seen)).toBe(false);
    expect(didBetter({ tier: "scored", usual: 0.01, R_baseline: 0.9 }, { ...seen, likes: 4 })).toBe(false);
    expect(didBetter({ tier: "scored", usual: 0.01, R_baseline: 0.9 }, { ...seen, impressions: 150 })).toBe(false);
    expect(didBetter({ tier: "cold", usual: 0.02, R_baseline: 0.9 }, seen)).toBe(false);
    expect(didBetter({ tier: "scored", R_baseline: 0.9 }, seen)).toBe(false);
  });
  it("takes about a fifth more than a usual that hardly varies", () => {
    const b = computeBaseline(Array.from({ length: 60 }, () => logOutcome(0.02)));
    const better = (er: number) => didBetter({ ...rewardFor({ u: logOutcome(er), baseline: b, novelty: 1, before: [] }) }, seen);
    expect([0.022, 0.0235, 0.0255].map(better)).toEqual([false, false, true]);
  });
});

describe("didWorse", () => {
  it("is as far below the usual, on enough views, however few answered", () => {
    expect(didWorse({ tier: "below", usual: 0.01, R_baseline: -0.3 })).toBe(true);
    expect(didWorse({ tier: "below", usual: 0.01, R_baseline: -0.29 })).toBe(false);
    // Too few people saw it, or it was held to nothing of the brand's own.
    expect(didWorse({ tier: "quarantined", usual: 0.01, R_baseline: -0.9 })).toBe(false);
    expect(didWorse({ tier: "cold", usual: 0.02, R_baseline: -0.9 })).toBe(false);
    expect(didWorse({ tier: "below", R_baseline: -0.9 })).toBe(false);
  });
});

describe("standing: how far a kind is from the other posts, against how far luck could put it", () => {
  /** `n` posts about `x`, no two of them alike. */
  const some = (n: number, x: number) => Array.from({ length: n }, (_, i) => x + i / 10_000);
  it("is never sure of three posts, or of any number held to three others, however far apart they are", () => {
    expect(standing(some(3, 9), some(500, 0))).toBeLessThan(SURE);
    expect(standing(some(500, 9), some(3, 0))).toBeLessThan(SURE);
  });
  it("takes four of a kind with fifteen others below them all, five with nine, six with seven", () => {
    const fewest = (kind: number) => Array.from({ length: 40 }, (_, i) => i + 1).find((others) => standing(some(kind, 9), some(others, 0)) >= SURE);
    expect([4, 5, 6, 7].map(fewest)).toEqual([15, 9, 7, 6]);
  });
  it("asks which did better and never by how much, so one that took off counts for no more than the rest", () => {
    const others = some(20, 0);
    expect(standing([...some(3, 0.5), 400], others)).toBe(standing([...some(3, 0.5), 0.6], others));
    // Three that took off among ten that did as the others do prove nothing.
    expect(standing([...some(3, 400), ...some(7, 0.0005)], others)).toBeLessThan(SURE);
  });
  it("counts the ones that did poorly: three good posts out of nine prove nothing", () => {
    expect(standing([...some(3, 1), ...some(6, -1)], some(40, 0))).toBeLessThan(0);
    // Six good ones and three that did as the others do are enough.
    expect(standing([...some(6, 1), ...some(3, 0.002)], some(40, 0))).toBeGreaterThan(SURE);
  });
  it("tells worse as surely as better, and two that did the same count for neither", () => {
    expect(standing(some(6, -1), some(20, 0))).toBeCloseTo(-standing(some(20, 0), some(6, -1)), 9);
    expect(standing(some(6, -1), some(20, 0))).toBeLessThan(-SURE);
    expect(standing([1, 1, 1, 1, 1], Array.from({ length: 20 }, () => 1))).toBe(0);
  });
  it("says nothing with none on either side", () => {
    expect(standing(some(9, 5), [])).toBe(0);
    expect(standing([], some(40, 0))).toBe(0);
  });
});

describe("harvestable", () => {
  it("allows scored + promoted, blocks cold/quarantined/below", () => {
    expect(harvestable("scored")).toBe(true);
    expect(harvestable("promoted")).toBe(true);
    expect(harvestable("cold")).toBe(false);
    expect(harvestable("quarantined")).toBe(false);
    expect(harvestable("below")).toBe(false);
  });
});

describe("robustZ", () => {
  it("is 0 at the median and grows with deviation", () => {
    const b: Baseline = { m: 2, mad: 0.5, n: 20 };
    expect(robustZ(2, b)).toBeCloseTo(0, 6);
    expect(robustZ(3, b)).toBeCloseTo(2, 3);
  });
});
