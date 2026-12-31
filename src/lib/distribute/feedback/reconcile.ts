import { embedDocument, isEmbeddingsConfigured } from "@/lib/agents/embeddings";
import { embeddingBatch } from "@/lib/plans/meter";
import { recordExemplar, scrubExemplarText } from "./recordExemplar";
import { exemplarTags } from "./harvest";
import { isClosedLoopEnabled } from "./retrieveExemplars";
import {
  computeBaseline,
  didBetter,
  logOutcome,
  noveltyFromSim,
  rewardFor,
  isProof,
  isSameCluster,
  passesFloors,
  harvestable,
  seenEnough,
  EXEMPLAR_MIN,
  type Baseline,
} from "./reward";
import { deletePerformanceExemplars, listSettledForReward, listBaselineCohort, readPostPerformance, writePostReward } from "@/lib/tenant";
import { writePostPerfVector, findNearestPostVectors } from "@/lib/tenant/postVectors";
import { refreshLearnedPostPatterns } from "./patterns";
import { STEERING_CHANNELS } from "./steeringState";
import type { TenantContext, FirestoreLike } from "@/lib/tenant/types";
import { approvedExemplarId as exemplarId } from "@/lib/types/performanceExemplar";
import type { MetricRaw, PostMeasurement, PostPerformance, PostReward } from "@/lib/types/postPerformance";
import type { Region } from "@/lib/types/tenant";

/**
 * Offline reward reconciliation — the second half of the closed loop. Scores settled posts
 * against the tenant's own recent baseline, clusters near-duplicates (embedding + findNearest),
 * applies the repetition penalty (reward.ts), records the qualifiers as `performance_exemplars`,
 * and asks the learner (patterns.ts) about the kinds of post that just did better. Runs after each
 * Distribute drain (gated), bounded per channel and in time. learning.test.ts runs it on the fake with
 * embeddings and findNearest stubbed (they need Vertex and real Firestore); the math it drives is
 * unit-tested in reward.test.ts.
 */

// Single source of truth for learnable channels (kept in sync with the Steering panel).
const CHANNELS = STEERING_CHANNELS;
const BASELINE_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
const BASELINE_MAX = 200;
const NEIGHBOR_K = 8;
const RECONCILE_MAX_PER_CHANNEL = 20;
/** What scoring and learning may take in one run, all its brands together: Cloud Scheduler gives up on a
 *  run after two minutes. What they don't get to waits for the next one. */
export const LEARNING_MS = 60_000;
export interface LearningTime {
  left: number;
}
/** No post is begun this close to its end: the learner's two questions to the model need the time. */
const LEARNER_MS = 35_000;
const EMBED_MS = 10_000;

/** A settled post, which always has its measurement. */
type Settled = PostPerformance & { measurement: PostMeasurement };
const isSettled = (p: PostPerformance): p is Settled => Boolean(p.measurement);

const publishedAt = (post: PostPerformance): string => post.publishedAt ?? post.createdAt ?? "";
const dayOf = (post: PostPerformance): string => publishedAt(post).slice(0, 10);
const byPublished = (a: PostPerformance, b: PostPerformance): number =>
  publishedAt(a).localeCompare(publishedAt(b)) || a.id.localeCompare(b.id);

const embed = (text: string, region: Region) => embedDocument(text, region, { signal: AbortSignal.timeout(EMBED_MS) });
const message = (err: unknown): string => (err instanceof Error ? err.message.slice(0, 200) : "error");

interface Kind {
  /** The first post of its kind. */
  id: string;
  /** How new it was when it came out. */
  novelty: number;
  /** Its words as a vector, where they were just asked for. */
  vector: number[] | null;
}
type Score = Omit<PostReward, "example" | "computedAt">;

/**
 * The kind of post this is. A second look keeps what the first one said: told again, among the posts
 * that came after it, it could end up on its own. Throws when it can't be told just now. A copy with no
 * embeddings takes every post as new.
 */
async function kindOf(ctx: TenantContext, post: PostPerformance, text: string): Promise<Kind> {
  if (post.reward && post.clusterId) return { id: post.clusterId, novelty: post.reward.novelty, vector: null };
  const vector = text ? await embed(text, ctx.region) : null;
  if (!vector) {
    if (text && isEmbeddingsConfigured()) throw new Error("no_embedding");
    return { id: post.id, novelty: 1, vector: null };
  }
  const near = await findNearestPostVectors(ctx, post.channel, vector, NEIGHBOR_K, post.id);
  const nearest = near[0];
  // Only what came before it: a post isn't a repeat of one that repeated it.
  const before = near.find((n) => n.day <= dayOf(post));
  return { id: nearest && isSameCluster(nearest.sim) ? nearest.clusterId : post.id, novelty: noveltyFromSim(before?.sim ?? 0), vector };
}

/** Keep a post as an example to write new ones from. False on a copy with no embeddings, which could
 *  never find it again; throws when it can't be kept just now. */
async function keepExample(ctx: TenantContext, post: PostPerformance, R_final: number, vector: number[] | null): Promise<boolean> {
  const kept = await recordExemplar(
    ctx,
    {
      channel: post.channel,
      text: post.body,
      tags: exemplarTags(post.body, post.channel, post.format),
      metric: { name: "reward_x100", value: Math.max(0, Math.round(R_final * 100)) },
      sourcePostId: post.sourcePostId,
      sourceRemoteId: post.sourceRemoteId,
    },
    { embed: vector ? async () => vector : embed },
  );
  if (kept !== "recorded" && isEmbeddingsConfigured()) throw new Error("example_not_kept");
  return kept === "recorded";
}

/**
 * Score one post against the brand's usual and the earlier posts of its kind, and keep it as an example
 * if it earned it. `scored` is what is known of the channel's scored posts. Returns the post as scored.
 *
 * When its kind can't be told or kept just now, a post is held to the brand's usual alone and left with
 * no kind, so its card has an answer however long that lasts; a second look tells the rest, and one that
 * fails leaves the post as it was. The reward is written last, so a card never promises an example that
 * wasn't kept.
 */
async function scorePost(ctx: TenantContext, post: Settled, baseline: Baseline, scored: Settled[], db?: FirestoreLike): Promise<Settled & { reward: PostReward }> {
  const { metrics, ER } = post.measurement;
  const u = logOutcome(ER);
  const text = scrubExemplarText(post.body ?? "");
  const scoreAs = (kind: Kind): Score => {
    const before = scored.filter((p) => p.clusterId === kind.id && seenEnough(p.measurement.metrics) && byPublished(p, post) < 0);
    // One of a kind that has earlier posts is a repeat, though none of them was scored yet when it was.
    const novelty = before.length ? 0 : kind.novelty;
    const result = rewardFor({ u, baseline, novelty, before: before.map((p) => logOutcome(p.measurement.ER)) });
    return { ...result, ...floored(result, metrics) };
  };
  const tell = async () => {
    const kind = await kindOf(ctx, post, text);
    const score = scoreAs(kind);
    const example = Boolean(text) && harvestable(score.tier) && score.R_final >= EXEMPLAR_MIN && (await keepExample(ctx, post, score.R_final, kind.vector));
    // So that posts like it can find it.
    if (kind.vector) {
      await writePostPerfVector(ctx, { id: post.id, channel: post.channel, u, day: dayOf(post), above: didBetter(score, metrics), clusterId: kind.id }, kind.vector);
    }
    return { clusterId: kind.id, score, example };
  };
  const { clusterId, score, example } = await tell().catch((err) => {
    if (post.reward) throw err;
    console.warn("[reconcile] kind not told for", post.id, message(err));
    return { clusterId: null, score: scoreAs({ id: post.id, novelty: 1, vector: null }), example: false };
  });

  // Kept by an earlier build, which held it to a made up usual, or by a pass that got no further.
  if (!example) await deletePerformanceExemplars(ctx, [exemplarId(ctx.tenantId, post.sourcePostId)], db);
  const reward: PostReward = { ...score, example, computedAt: new Date().toISOString() };
  await writePostReward(ctx, post.id, { reward, clusterId }, db);
  return { ...post, reward, clusterId, rewardStatus: "scored" };
}

/** Deletes the example kept for a post that then couldn't be scored, as it stays as it was. The record is
 *  read again first: it promises the example when it was saved after all, or when another run scored it. */
async function takeBack(ctx: TenantContext, post: Settled, db?: FirestoreLike): Promise<void> {
  const record = await readPostPerformance(ctx, post.id, db);
  if (!record?.reward?.example) await deletePerformanceExemplars(ctx, [exemplarId(ctx.tenantId, post.sourcePostId)], db);
}

/** The floors: a post too few people saw says nothing, and one they did next to nothing with is never
 *  taken for a good one, though it counts. */
function floored({ R_final, tier }: Pick<PostReward, "R_final" | "tier">, metrics: MetricRaw): Pick<PostReward, "R_final" | "tier"> {
  if (passesFloors(metrics)) return { R_final, tier };
  return { R_final: Math.min(R_final, 0), tier: seenEnough(metrics) ? tier : "quarantined" };
}

/**
 * Reconcile all settled-but-unscored posts for a tenant (all channels), bounded, and with them the
 * posts that can be told more of now than when they were scored. Returns the number scored. Each is
 * compared with every other post on its channel that enough people saw, whichever came first. Takes what
 * it spends from `time`, the run's.
 */
export async function reconcileTenantRewards(ctx: TenantContext, db?: FirestoreLike, time: LearningTime = { left: LEARNING_MS }): Promise<number> {
  if (!isClosedLoopEnabled()) return 0;
  // One batch on the meter for the whole pass (each post's copy and each exemplar embedded):
  // one write, not one a post.
  return embeddingBatch(ctx, "search_index", () => reconcileChannels(ctx, time, db), { db });
}

async function reconcileChannels(ctx: TenantContext, time: LearningTime, db?: FirestoreLike): Promise<number> {
  let count = 0;
  const began = Date.now();
  const until = began + time.left;
  const noTime = () => Date.now() >= until - LEARNER_MS;
  let busy = false;
  const sinceIso = new Date(began - BASELINE_WINDOW_MS).toISOString();
  for (const channel of CHANNELS) {
    if (noTime()) break;
    let settled: Settled[];
    let cohort: Settled[];
    try {
      settled = (await listSettledForReward(ctx, channel, RECONCILE_MAX_PER_CHANNEL, db)).filter(isSettled);
      if (!settled.length) continue;
      busy = true;
      // Without these a post would be held to the few that wait beside it, for good: it waits instead.
      cohort = (await listBaselineCohort(ctx, channel, sinceIso, BASELINE_MAX, db)).filter(isSettled);
    } catch (err) {
      console.warn("[reconcile] posts unread:", message(err));
      continue;
    }
    // Only reach-eligible posts define the baseline — a sub-REACH_FLOOR post's ER is computed
    // against the low IMP_FLOOR denominator and would inflate what "normal" engagement means.
    const seen = [...cohort, ...settled].filter((p) => seenEnough(p.measurement.metrics));
    const usualBeside = (post: PostPerformance) => computeBaseline(seen.filter((p) => p.id !== post.id).map((p) => logOutcome(p.measurement.ER)));
    // Held back when it was scored, with too few others to compare it with or too high to believe, and
    // not any more: the brand's posts since say enough. The newest first, when there are many.
    const canBeTold = (p: Settled) => isProof(rewardFor({ u: logOutcome(p.measurement.ER), baseline: usualBeside(p), novelty: 1, before: [] }));
    const again = cohort
      .filter((p) => p.reward && seenEnough(p.measurement.metrics) && (!p.clusterId || (!isProof(p.reward) && canBeTold(p))))
      .slice(0, RECONCILE_MAX_PER_CHANNEL);

    const scored = new Map(cohort.map((p) => [p.id, p]));
    /** The kinds of post one of which just did better. */
    const better = new Set<string>();
    // The oldest first, so a post finds the ones it repeats told already. Those with a kind go last, as no
    // other post waits for them; and once a second look fails the new ones go next, as only they have no
    // answer yet.
    const queue = [...settled, ...again].sort((a, b) => Number(Boolean(a.clusterId)) - Number(Boolean(b.clusterId)) || byPublished(a, b));
    let newFirst = false;
    while (queue.length && !noTime()) {
      const [post] = queue.splice(newFirst ? Math.max(0, queue.findIndex((p) => !p.reward)) : 0, 1);
      if (!post) break;
      try {
        const done = await scorePost(ctx, post, usualBeside(post), [...scored.values()], db);
        scored.set(done.id, done);
        if (didBetter(done.reward, done.measurement.metrics)) better.add(done.clusterId ?? done.id);
        count += 1;
      } catch (err) {
        newFirst = true;
        console.warn("[reconcile] score failed for", post.id, message(err));
        await takeBack(ctx, post, db).catch(() => undefined);
      }
    }
    // One of them may be proven by it → re-synthesize the channel's learned directive (fail-soft +
    // separately flag-gated inside refreshLearnedPostPatterns).
    if (better.size) await refreshLearnedPostPatterns(ctx, channel, db, { better, until }).catch(() => {});
  }
  // A brand with nothing to score takes no time from the others.
  if (busy) time.left -= Date.now() - began;
  return count;
}
