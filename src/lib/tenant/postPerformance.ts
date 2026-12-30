import { getDb } from "./firestore";
import { databaseIdForRegion } from "./region";
import type { TenantContext, KnowledgeCollectionLike, FirestoreLike } from "./types";
import {
  PostPerformanceSchema,
  POST_PERFORMANCE_LIMITS,
  type PostPerformance,
  type PostMetricSnapshot,
  type PostMeasurement,
  type PostReward,
} from "@/lib/types/postPerformance";

/**
 * Tenant-layer access for the Distribute performance time-series (`post_performance`,
 * top-level in the REGIONAL db). The ONLY place permitted to touch this collection's
 * Firestore (the ESLint isolation rule exempts src/lib/tenant/**). Tenant isolation
 * mirrors exemplars.ts: prefilter tenantId on reads, restamp from ctx on writes. Every
 * function takes an optional `db` (FirestoreLike) so the worker can thread a fake in tests.
 */
export const POST_PERFORMANCE = "post_performance" as const;

const regionalDb = (ctx: TenantContext, db?: FirestoreLike): FirestoreLike =>
  db ?? (getDb(databaseIdForRegion(ctx.region)) as unknown as FirestoreLike);

/** The immutable link-back + descriptor fields set once when a record is created. */
export interface PostPerformanceBase {
  channel: string;
  sourcePostId: string;
  sourceRemoteId?: string | null;
  workspaceId: string;
  contentPlanId: string;
  nodeId: string;
  authorUrn?: string | null;
  publishedAt?: string | null;
  format?: string | null;
  body?: string;
  /** Vizzy's draft before the person's changes, when one was kept. */
  aiBody?: string | null;
  hashtags?: string[];
  /** Holdout cohort stamped at capture (from the node id) so injected−holdout lift is readable. */
  injectionCohort?: "injected" | "holdout";
}

/** Query ref (tenant-prefiltered) for baseline / leaderboard reads. */
export function postPerformanceRef(
  ctx: TenantContext,
  override?: KnowledgeCollectionLike,
): KnowledgeCollectionLike {
  if (override) return override;
  const db = getDb(databaseIdForRegion(ctx.region));
  return db
    .collection(POST_PERFORMANCE)
    .where("tenantId", "==", ctx.tenantId) as unknown as KnowledgeCollectionLike;
}

/**
 * Append a metric snapshot to a post's record, creating it on first poll, and RETURN the
 * merged snapshot series (so a caller settling the window needs no read-back). Idempotent
 * per whole-hour age bucket (a double-run of the same poll REPLACES that bucket). Safe
 * without a transaction: the parent post's claim lease serializes processing, and this doc
 * is touched only by that post's single perf job. The base descriptor is written only on
 * create; later polls touch snapshots + updatedAt.
 */
export async function upsertPostMetricSnapshot(
  ctx: TenantContext,
  input: { id: string; base: PostPerformanceBase; snapshot: PostMetricSnapshot },
  db?: FirestoreLike,
): Promise<PostMetricSnapshot[]> {
  const ref = regionalDb(ctx, db).collection(POST_PERFORMANCE).doc(input.id);
  const nowIso = input.snapshot.at;
  const cur = await ref.get();
  if (!cur.exists) {
    const doc = PostPerformanceSchema.parse({
      ...input.base,
      hashtags: input.base.hashtags ?? [],
      tenantId: ctx.tenantId,
      id: input.id,
      snapshots: [input.snapshot],
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const { id: _id, ...data } = doc;
    void _id;
    await ref.set(data);
    return doc.snapshots;
  }
  const data = cur.data() as PostPerformance;
  const existing = Array.isArray(data.snapshots) ? data.snapshots : [];
  const bucket = Math.floor(input.snapshot.ageHours);
  const merged = existing.filter((s) => Math.floor(s.ageHours) !== bucket);
  merged.push(input.snapshot);
  merged.sort((a, b) => a.ageHours - b.ageHours);
  const capped = merged.slice(-POST_PERFORMANCE_LIMITS.MAX_SNAPSHOTS);
  await ref.update({ snapshots: capped, updatedAt: nowIso });
  return capped;
}

/** Store the settled +7d measurement (P1). `update` merges into the existing record (the
 *  doc always exists here — a snapshot was upserted first) — never clobbers base/snapshots. */
export async function writePostMeasurement(
  ctx: TenantContext,
  id: string,
  measurement: PostMeasurement,
  db?: FirestoreLike,
  opts: { late?: boolean } = {},
): Promise<void> {
  // A backfilled old post is "late": its numbers are kept, but it stays out of reward baselines.
  await regionalDb(ctx, db)
    .collection(POST_PERFORMANCE)
    .doc(id)
    .update({ measurement, rewardStatus: opts.late ? "late" : "settled", updatedAt: measurement.windowClosedAt });
}

/** Store the reward + cluster assignment (P2 reconciliation pass). */
export async function writePostReward(
  ctx: TenantContext,
  id: string,
  patch: { reward: PostReward; clusterId?: string | null },
  db?: FirestoreLike,
): Promise<void> {
  await regionalDb(ctx, db)
    .collection(POST_PERFORMANCE)
    .doc(id)
    .update({
      reward: patch.reward,
      rewardStatus: "scored",
      ...(patch.clusterId !== undefined ? { clusterId: patch.clusterId } : {}),
      updatedAt: patch.reward.computedAt,
    });
}

/**
 * The reconciliation work-list: settled-but-unscored posts for a channel, oldest first
 * (so the baseline cohort grows monotonically as we score). Read-modify by the reward pass.
 */
export async function listSettledForReward(
  ctx: TenantContext,
  channel: string,
  limit: number,
  db?: FirestoreLike,
): Promise<PostPerformance[]> {
  const snap = await regionalDb(ctx, db)
    .collection(POST_PERFORMANCE)
    .where("tenantId", "==", ctx.tenantId)
    .where("channel", "==", channel)
    .where("rewardStatus", "==", "settled")
    .orderBy("publishedAt", "asc")
    .limit(limit)
    .get();
  return snap.docs.flatMap((d) => {
    const p = PostPerformanceSchema.safeParse({ ...d.data(), id: d.id });
    return p.success ? [p.data] : [];
  });
}

/** The first look for the newest posts goes back this far. Each one after it covers twice as long. */
const FIRST_LOOK_MS = 30 * 24 * 60 * 60 * 1000;
const BEFORE_ANY_POST = "2000-01-01T00:00:00.000Z";

/**
 * A channel's newest scored posts, newest first, none published before `sinceIso`, at most `limit`.
 *
 * Their index (tenantId, channel, rewardStatus, publishedAt) goes from the oldest post to the
 * newest, and Firestore never reads one backwards: asked for the newest first, it refuses, and only
 * once deployed. So this goes back from now a stretch of time at a time, each one read oldest
 * first, until it has enough or nothing older is left.
 */
async function newestScored(
  ctx: TenantContext,
  channel: string,
  sinceIso: string,
  limit: number,
  db?: FirestoreLike,
): Promise<PostPerformance[]> {
  const scored = regionalDb(ctx, db)
    .collection(POST_PERFORMANCE)
    .where("tenantId", "==", ctx.tenantId)
    .where("channel", "==", channel)
    .where("rewardStatus", "==", "scored");
  const first = await scored.where("publishedAt", ">=", sinceIso).orderBy("publishedAt", "asc").limit(1).get();
  const oldest = first.docs[0]?.data().publishedAt;
  if (typeof oldest !== "string") return [];

  const newest: PostPerformance[] = [];
  let before: string | null = null;
  for (let lookMs = FIRST_LOOK_MS; newest.length < limit && before !== oldest; lookMs *= 2) {
    const back: string = new Date((before ? Date.parse(before) : Date.now()) - lookMs).toISOString();
    const from: string = back > oldest ? back : oldest;
    const stretch = scored.where("publishedAt", ">=", from);
    const snap = await (before ? stretch.where("publishedAt", "<", before) : stretch).orderBy("publishedAt", "asc").get();
    for (const d of [...snap.docs].reverse()) {
      const p = PostPerformanceSchema.safeParse({ ...d.data(), id: d.id });
      if (p.success) newest.push(p.data);
    }
    before = from;
  }
  return newest.slice(0, limit);
}

/**
 * The baseline cohort: this tenant×channel's already-scored posts published since `sinceIso`
 * (a rolling recent window, so the baseline tracks current follower scale), the newest `limit` of
 * them. Used to compute the median+MAD the new post is scored against.
 */
export async function listBaselineCohort(
  ctx: TenantContext,
  channel: string,
  sinceIso: string,
  limit: number,
  db?: FirestoreLike,
): Promise<PostPerformance[]> {
  return newestScored(ctx, channel, sinceIso, limit, db);
}

/** A channel's newest scored posts, however old: what the pattern synthesis groups by cluster to
 *  find promotable patterns, and what the hashtag leaderboard counts. */
export async function listScoredForChannel(
  ctx: TenantContext,
  channel: string,
  limit: number,
  db?: FirestoreLike,
): Promise<PostPerformance[]> {
  return newestScored(ctx, channel, BEFORE_ANY_POST, limit, db);
}

export async function readPostPerformance(
  ctx: TenantContext,
  id: string,
  db?: FirestoreLike,
): Promise<PostPerformance | null> {
  const snap = await regionalDb(ctx, db).collection(POST_PERFORMANCE).doc(id).get();
  if (!snap.exists) return null;
  const parsed = PostPerformanceSchema.safeParse({ ...snap.data(), id: snap.id });
  return parsed.success ? parsed.data : null;
}

/** How many records one batch read looks up at most (one Distribute page's published posts). */
const MANY_LIMIT = 100;

/**
 * Several posts' records by id (the Distribute cards), keyed by id. Ids are built on the
 * server from ctx (`postPerformanceDocId`); a record stamped with another tenant is left out
 * anyway, so a wrong id can never show another brand's numbers.
 */
export async function readPostPerformanceMany(
  ctx: TenantContext,
  ids: readonly string[],
  db?: FirestoreLike,
): Promise<Map<string, PostPerformance>> {
  const col = regionalDb(ctx, db).collection(POST_PERFORMANCE);
  const unique = [...new Set(ids)].slice(0, MANY_LIMIT);
  const snaps = await Promise.all(unique.map((id) => col.doc(id).get()));
  const out = new Map<string, PostPerformance>();
  for (const snap of snaps) {
    if (!snap.exists) continue;
    const parsed = PostPerformanceSchema.safeParse({ ...snap.data(), id: snap.id });
    if (parsed.success && parsed.data.tenantId === ctx.tenantId) out.set(parsed.data.id, parsed.data);
  }
  return out;
}

/**
 * A brand's post records on one channel published since `sinceIso`, newest first, at most `limit`.
 * Uses the (tenantId, channel, rewardStatus, publishedAt) index with every status. Defence in depth:
 * a row must still be this brand's.
 */
export async function listPostPerformance(
  ctx: TenantContext,
  opts: { channel: string; sinceIso: string; limit: number },
  db?: FirestoreLike,
): Promise<PostPerformance[]> {
  const snap = await regionalDb(ctx, db)
    .collection(POST_PERFORMANCE)
    .where("tenantId", "==", ctx.tenantId)
    .where("channel", "==", opts.channel)
    .where("rewardStatus", "in", ["collecting", "settled", "scored", "late"])
    .where("publishedAt", ">=", opts.sinceIso)
    .orderBy("publishedAt", "asc")
    .limit(Math.max(1, Math.min(opts.limit, 500)))
    .get();
  const out: PostPerformance[] = [];
  for (const d of snap.docs) {
    const parsed = PostPerformanceSchema.safeParse({ id: d.id, ...d.data() });
    if (parsed.success && parsed.data.tenantId === ctx.tenantId) out.push(parsed.data);
  }
  return out.reverse();
}

