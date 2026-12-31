import type { MetricRaw, PostReward } from "@/lib/types/postPerformance";

/**
 * The history-aware reward core — PURE, unit-tested, no I/O. Replaces the old flat
 * "likes ≥ 25" qualifier with a BASELINE-RELATIVE, REPETITION-PENALIZED score so a post is
 * only "good" if it beats the tenant's own recent norm AND isn't a tired repeat of a
 * template that already performs at this level. The impure reconciliation (embedding,
 * clustering, persistence) lives in reconcile.ts; it calls these functions.
 *
 * Founder's rule: "a post that did well once is NOT good if a near-identical post was used
 * before and didn't do exceptionally." Realized by `rewardFor`: a repeat sitting at its
 * cluster's mean scores ~0; only ABOVE-cluster lift or genuine NOVELTY earns credit.
 */

// ── Tunables (env-overridable where a tenant/operator may reasonably want to move them) ──
const SCALE = 1000; // log-outcome scale: u = ln(1 + ER·SCALE); tames the heavy tail
const SIM_DUP = envNum("POST_REWARD_SIM_DUP", 0.92); // ≥ → same cluster (paraphrase/template)
const SIM_NOVEL = envNum("POST_REWARD_SIM_NOVEL", 0.85); // novelty ramp base
const EXTREME_Z = 6; // z above this is quarantined until there is more to go on (viral vs bot)
/** ...when it is also high by any standard: on a quiet account every post that gets a few likes leaps. */
const EXTREME_ER = 0.1;
/** What a channel's posts are taken to differ by at least (log-outcome units): posts that all did the
 *  same say little about how far the next one will land. A fifth better than usual is then the least
 *  that counts as better (R_PROMOTE). */
const MIN_SPREAD = 0.3;

/** A post seen fewer times than this says nothing, good or bad: its rate is noise. */
export const REACH_FLOOR = envInt("POST_REWARD_REACH_FLOOR", 200);
/** One seen often enough with fewer actions than this counts, as one that did poorly or as usual: a
 *  handful of likes is never taken for doing better. */
export const MIN_ACTIONS = envInt("POST_REWARD_MIN_ACTIONS", 5);
/** Baseline cohort must have ≥ this many settled posts before ANY positive reward is emitted. */
export const MIN_HARD = envInt("POST_REWARD_MIN_BASELINE", 3);
/** Record a performance exemplar when R_final ≥ this (+ floors pass): the bar for "better" (R_PROMOTE),
 *  so every example is a post whose card says it did better. */
export const EXEMPLAR_MIN = envNum("POST_REWARD_EXEMPLAR_MIN", 0.3);

/** What a kind of post has to show before it is called better than the brand's others, or worse: this
 *  many of its posts clearly were, */
export const K_CLUSTER = envInt("POST_REWARD_PROMOTE_K", 3);
/** each this far from the brand's usual (R_baseline; about z ≥ 0.6), */
export const R_PROMOTE = envNum("POST_REWARD_PROMOTE_R", 0.3);
/** this many of them a week or more apart: one good week lifts everything that comes out in it. */
export const K_WEEKS = envInt("POST_REWARD_PROMOTE_WEEKS", 3);
/** And all its posts together stand this far from the others from around the same time (standing). Over half
 *  a year an ordinary kind of post got there by luck on three made up accounts in a hundred at most, and on
 *  more only where it came out in launch weeks alone or beside two really poor kinds. One that got twice as
 *  much for each view did on 15 to 50 in a hundred with a post a week, most with three and nearly all with five. */
export const SURE = 3;

/** How much the prior's spread counts for, in posts, beside a brand's own few. */
const PRIOR_N0 = envNum("POST_REWARD_PRIOR_N0", 5);
/** What is assumed of a brand with no posts yet (log-outcome units). */
const DEFAULT_PRIOR = { m: Math.log(1 + 0.02 * SCALE), mad: 0.5 }; // ~2% ER baseline

function envNum(name: string, dflt: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) ? n : dflt;
}
function envInt(name: string, dflt: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : dflt;
}

export type RewardTier = "cold" | "quarantined" | "below" | "scored" | "promoted";

export interface Baseline {
  m: number; // median log-outcome: the brand's usual
  mad: number; // scaled MAD (robust σ), shrunk toward the prior and never under MIN_SPREAD
  n: number; // cohort size (pre-shrink)
}

export interface RewardResult {
  /** The engagement rate it was compared with. */
  usual: number;
  R_baseline: number;
  R_final: number;
  z: number;
  z_cluster: number;
  novelty: number;
  tier: RewardTier;
}

/** Drift-normalized log outcome from the composite engagement rate. */
export function logOutcome(ER: number): number {
  return Math.log(1 + Math.max(0, ER) * SCALE);
}

/** The engagement rate a log outcome stands for. */
export function rateOf(u: number): number {
  return Math.expm1(u) / SCALE;
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** The mean, and the standard deviation of just these. */
function meanAndSpread(xs: number[]): { mean: number; spread: number } {
  const mean = xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : 0;
  return { mean, spread: xs.length ? Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / xs.length) : 0 };
}

/** Median absolute deviation, scaled to be a robust σ estimate (×1.4826 for normal data). */
export function scaledMad(xs: number[], med: number): number {
  if (!xs.length) return 0;
  return 1.4826 * median(xs.map((x) => Math.abs(x - med)));
}

/**
 * Robust baseline (median + MAD on the log outcome). `us` are the OTHER settled posts' log-outcomes
 * for this tenant×channel (recent window). The middle is always the brand's own, since cards say
 * "your usual" of it: pulled toward what is typical anywhere, a brand whose posts usually do twice as
 * well would see each of them called better than usual. The spread is shrunk toward the prior's, as a
 * few posts say little about it.
 */
export function computeBaseline(us: number[], prior = DEFAULT_PRIOR): Baseline {
  const n = us.length;
  const m = n ? median(us) : prior.m;
  const w = n / (n + PRIOR_N0);
  const spread = w * scaledMad(us, m) + (1 - w) * prior.mad;
  return { m, mad: Math.max(spread, MIN_SPREAD), n };
}

export function robustZ(u: number, baseline: Baseline): number {
  return (u - baseline.m) / (baseline.mad + 1e-9);
}

/** Bounded reward transform: clamp(tanh(z/2), −1, 1). z=2→0.76, z=4→0.96; negatives retire. */
export function clampTanh(z: number): number {
  const v = Math.tanh(z / 2);
  return Math.max(-1, Math.min(1, v));
}

/**
 * Novelty from the nearest-neighbor cosine similarity, ramped so that anything in the
 * "same cluster" regime (sim ≥ SIM_DUP) is novelty 0 (judged purely on cluster lift) and
 * anything at/under SIM_NOVEL is novelty 1 (judged on the tenant baseline). This is what
 * makes a near-identical repeat earn ~0 rather than keeping a slice of the baseline reward.
 */
export function noveltyFromSim(sim: number): number {
  return Math.max(0, Math.min(1, (SIM_DUP - sim) / (SIM_DUP - SIM_NOVEL)));
}

/** Whether a post was seen often enough for its rate to say anything, good or bad. */
export function seenEnough(raw: MetricRaw): boolean {
  return raw.impressions >= REACH_FLOOR;
}

/** ...and enough was done with it for a good rate to be believed (a tiny-sample high rate is not a win). */
export function passesFloors(raw: MetricRaw): boolean {
  const actions = raw.likes + raw.comments + raw.shares + (raw.clicks ?? 0);
  return seenEnough(raw) && actions >= MIN_ACTIONS;
}

/** Whether a near-neighbor at `sim` should be treated as the SAME cluster. */
export function isSameCluster(sim: number): boolean {
  return sim >= SIM_DUP;
}

/**
 * The core: blend the tenant-baseline reward with the cluster-relative lift, weighted by
 * novelty. A near-identical repeat sitting at its cluster mean → R_final ≈ 0; only
 * above-cluster lift (z_cluster>0) or genuine novelty (novelty→1) earns positive credit;
 * a repeat below its cluster carries a negative (retires a fatigued template).
 */
export function rewardFor(input: {
  u: number;
  baseline: Baseline;
  /** 1 for a post like none before it, 0 for a repeat (noveltyFromSim). */
  novelty: number;
  /** What the posts of its kind before it got, as `u` is written (none for the first of its kind). */
  before: number[];
}): RewardResult {
  const { u, baseline, novelty, before } = input;
  const z = robustZ(u, baseline);
  const R_baseline = clampTanh(z);

  // Cluster-relative lift: needs ≥2 prior members for a meaningful distribution. Ones that all did the
  // same say little about how far the next lands, as with the usual (MIN_SPREAD).
  const own = meanAndSpread(before);
  const z_cluster = before.length >= 2 ? (u - own.mean) / Math.max(own.spread, MIN_SPREAD) : 0;
  // A repeat's credit is capped by BOTH its standing vs the tenant baseline AND its standing
  // vs its own cluster: matching a proven template's mean → 0; beating it → positive; below
  // either → negative (retire the fatigued template, or a below-baseline win doesn't count).
  const clusterLift = Math.min(R_baseline, clampTanh(z_cluster));
  const R_final = novelty * R_baseline + (1 - novelty) * clusterLift;

  const tier = determineTier({ baselineN: baseline.n, z, u, R_final });
  return { usual: rateOf(baseline.m), R_baseline, R_final, z, z_cluster, novelty, tier };
}

/**
 * Disposition of a scored post. `cold` (no baseline yet) and `quarantined` (bot/viral-ambiguous
 * extreme z) are NEVER usable — the caller must exclude them from exemplar harvest so a first
 * post scored only against the generic prior, or a bot-inflated spike, can't define "good". A
 * lone novel `scored` post MAY be a soft few-shot exemplar; only a kind of post that did better again
 * and again ever feeds the learned directive (promotedClusters in patterns.ts).
 */
export function determineTier(input: { baselineN: number; z: number; u: number; R_final: number }): RewardTier {
  if (input.baselineN < MIN_HARD) return "cold"; // can't define "good" from too little history
  if (input.z > EXTREME_Z && input.u > logOutcome(EXTREME_ER)) return "quarantined"; // viral-vs-bot ambiguity → looked at again later
  if (input.R_final < 0) return "below"; // net-negative: a signal to AVOID
  return "scored";
}

/** Whether a scored post is eligible to be harvested as a retrieval exemplar (soft few-shot). */
export function harvestable(tier: RewardTier): boolean {
  return tier === "scored" || tier === "promoted";
}

/**
 * Whether a score says anything, good or bad, about what works for the brand: the post was seen often
 * enough, and compared with the brand's own posts. A `cold` one had none to be compared with, a
 * `quarantined` one was seen too little or did too well to believe, and one with no `usual` is from
 * before the brand's own posts could be read. None of them may count towards a pattern.
 */
export function isProof(reward: Pick<PostReward, "tier" | "usual">): boolean {
  return reward.usual !== undefined && reward.tier !== "cold" && reward.tier !== "quarantined";
}

/** Whether a post clearly did better than the brand's usual, */
export function didBetter(reward: Pick<PostReward, "tier" | "usual" | "R_baseline">, raw: MetricRaw): boolean {
  return isProof(reward) && passesFloors(raw) && reward.R_baseline >= R_PROMOTE;
}

/** or clearly worse. */
export function didWorse(reward: Pick<PostReward, "tier" | "usual" | "R_baseline">): boolean {
  return isProof(reward) && reward.R_baseline <= -R_PROMOTE;
}

/**
 * How far a kind of post stands from the brand's other posts, against how far luck alone could put it:
 * SURE or more is better than they are, -SURE or less is worse, and anything between says nothing.
 *
 * It asks which did better, for every pair of one of these and one of those, and never by how much (the
 * Mann-Whitney test). So a post that took off counts for no more than one that did a little better, and
 * a few posts are never sure of anything: it takes four of a kind, with fifteen others below them all.
 */
export function standing(kind: number[], others: number[]): number {
  const [n, m] = [kind.length, others.length];
  if (!n || !m) return 0;
  const won = kind.reduce((all, x) => all + others.reduce((a, y) => a + Math.sign(x - y), 0), 0);
  return won / Math.sqrt((n * m * (n + m + 1)) / 3);
}

export const REWARD_THRESHOLDS = { SIM_DUP, SIM_NOVEL, R_PROMOTE } as const;
