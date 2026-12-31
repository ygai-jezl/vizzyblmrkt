import { forTenant, getTenantById, isActiveBrand, listOpenTenants, TenantIsolationError } from "@/lib/tenant";
import { isAiCreditsEnabled } from "@/lib/plans/flags";
import { isPostMetricsDetailEnabled } from "./flags";
import { updateContentPlanNode } from "@/lib/tenant/workspaceContent";
import type { TenantContext, FirestoreLike } from "@/lib/tenant/types";
import type { Region, Tenant } from "@/lib/types/tenant";
import type { ContentDistributionStatus } from "@/lib/types/contentPlan";
import { ensureFreshAccessToken } from "@/lib/social/tokenRefresh";
import { publishToX, fetchXPublicMetrics } from "@/lib/social/x/client";
import { postToLinkedIn } from "@/lib/social/linkedin/client";
import { uploadLinkedInImage } from "@/lib/social/linkedin/media";
import { personUrn } from "@/lib/social/linkedin/oauth";
import { readWorkspaceAsset } from "@/lib/workspace/assetStore";
import { isSocialPublishEnabled, buildXThread, classifyPublishResult } from "./publishX";
import { tagLinkedInPost, tagThread } from "./tagPost";
import {
  AUTO_PLUG_DELAY_MS,
  AUTO_PLUG_POLL_INTERVAL_MS,
  AUTO_PLUG_WINDOW_MS,
  thresholdCrossed,
} from "./autoPlug";
import { isClosedLoopEnabled } from "./feedback/retrieveExemplars";
import {
  isReadLate,
  PERFORMANCE_FETCH_DELAY_MS,
  PERFORMANCE_POLL_INTERVAL_MS,
  PERFORMANCE_WINDOW_MS,
} from "./feedback/harvest";
import { xToCommon, linkedinToCommon, parseHashtags, computeMeasurement } from "./feedback/metrics";
import { LEARNING_MS, reconcileTenantRewards, type LearningTime } from "./feedback/reconcile";
import { injectionCohortForNode, isPostPatternsInjectEnabled } from "./feedback/patterns";
import { refreshTrendingTopics, isTrendingTopicsEnabled } from "@/lib/agents/trending";
import { fetchLinkedInShareStatistics } from "@/lib/social/linkedin/stats";
import { upsertPostMetricSnapshot, writePostMeasurement } from "@/lib/tenant";
import { learnFromPublishedPost } from "./learnFromPostEdit";
import {
  postPerformanceDocId,
  type PostMetricSnapshot,
  type MetricRaw,
  type PostMetricSource,
} from "@/lib/types/postPerformance";
import {
  scheduledPostDedupeKey,
  type ScheduledPost,
  type ScheduledPostChannel,
} from "@/lib/types/scheduledPost";
import { expandSpintax } from "./spintax";
import { countDraftOutcome, countMade, countsFor, isLoopKind } from "@/lib/loops/count";
import { keepsAiDraft } from "@/lib/content/create/aiDraft";
import { publishAnswers } from "@/lib/content/create/aiOriginals";
import { keptMade, rootOf, sameStamp } from "@/lib/loops/made";
import { learnedFor } from "@/lib/loops/read";
import type { Made } from "@/lib/types/loopStamp";
import type { PpsResult } from "./pps";

/**
 * Distribute delivery worker — drains the `campaign_scheduled_posts` queue and
 * publishes due posts to their channel. Mirrors the email delivery worker
 * (src/lib/email/delivery.ts): idempotent, best-effort, a failed post retries up
 * to MAX_ATTEMPTS then parks as "failed", and a stale ("processing") claim is
 * reclaimable after the lease.
 *
 * `publishPost` is a MANUAL stamp for channels without a live adapter (flips to
 * "done" with publishedRef.platform === "manual"); channel:'x' publishes for real
 * via publishToX when DISTRIBUTE_SOCIAL_ENABLED is on.
 *
 * EXACTLY-ONCE (D2/D6): the claim below is a Firestore TRANSACTION (repo.claim) —
 * the 60s cron can invoke overlapping runs, and the transactional pending→processing
 * transition (plus publishPost's publishedRef guard) guarantees two workers can't both
 * publish the same post to a channel with no idempotency key (X). This rests on the
 * invariant "a publish finishes within its claim lease": publishToX enforces a
 * wall-time budget (PUBLISH_BUDGET_MS) well under LEASE_MS, so a slow/hung send is
 * aborted rather than outliving its claim and being reclaimed + re-posted. Residual:
 * a hard crash between X accepting a post and Firestore recording publishedRef can
 * still re-post on stale-reclaim — inherent to X's lack of an idempotency key;
 * publishX parks partial/ambiguous/timeout sends to shrink that window.
 */

const MAX_ATTEMPTS = 3;
/** Visibility timeout: a "processing" claim older than this is reclaimable. */
export const LEASE_MS = 5 * 60_000;

/**
 * Reflect a distribution transition onto the source Create canvas node so its badge follows
 * the lifecycle (scheduled → posting → posted/failed). Best-effort: the queue doc is the source
 * of truth for publishing, so a failed or absent reflection must NEVER fail the publish — a
 * deleted node/plan makes updateContentPlanNode return null (no throw), and any other error is
 * caught + logged. Only the primary `publish` job maps to a node badge; auto-plug / performance
 * follow-up jobs (which reuse the same link-back triple) no-op here.
 */
export async function reflectNodeDistribution(
  ctx: TenantContext,
  post: ScheduledPost,
  distributionStatus: ContentDistributionStatus,
  db?: FirestoreLike,
): Promise<void> {
  if (post.jobKind !== "publish") return;
  try {
    await updateContentPlanNode(
      ctx,
      post.workspaceId,
      post.contentPlanId,
      post.nodeId,
      // Where the post is in Distribute: the node's stamps stay as they were.
      { distributionStatus, made: { unstamped: "records_where" } },
      db,
    );
  } catch (err) {
    console.warn(
      `[distribute] node status reflection failed ${post.workspaceId}/${post.contentPlanId}/${post.nodeId}: ${
        err instanceof Error ? err.message : "error"
      }`,
    );
  }
}

/** One brand's drain: its due posts go out, then it learns from the ones before them. */
export async function processScheduledPosts(
  ctx: TenantContext,
  limit = 25,
  db?: FirestoreLike,
): Promise<{ processed: number; done: number; failed: number }> {
  const sent = await publishDuePosts(ctx, limit, db);
  await learnFromPosts(ctx, db);
  return sent;
}

async function publishDuePosts(
  ctx: TenantContext,
  limit: number,
  db?: FirestoreLike,
): Promise<{ processed: number; done: number; failed: number }> {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const staleBefore = new Date(nowMs - LEASE_MS).toISOString();
  const repo = forTenant(ctx, db).scheduledPosts;

  // Due pending posts, PLUS posts whose "processing" claim has expired (a prior
  // worker crashed mid-run) so they can be reclaimed rather than stuck forever.
  const [due, stale] = await Promise.all([
    repo.find({
      where: [
        ["status", "==", "pending"],
        ["scheduledAt", "<=", now],
      ],
      orderBy: [["scheduledAt", "asc"]],
      limit,
    }),
    repo.find({
      where: [
        ["status", "==", "processing"],
        ["claimedAt", "<=", staleBefore],
      ],
      orderBy: [["claimedAt", "asc"]],
      limit,
    }),
  ]);
  const seen = new Set<string>();
  const posts = [...due, ...stale].filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });

  let processed = 0;
  let done = 0;
  let failed = 0;
  for (const candidate of posts) {
    // EXACTLY-ONCE CLAIM (D2/D6): the query above only finds CANDIDATES — the claim
    // is authoritative. Inside a transaction we re-read the post FRESH and transition
    // pending / stale-processing → processing atomically. Overlapping cron runs both
    // see the candidate, but only one commits the claim; every loser re-reads a
    // "processing" (fresh lease) or terminal ("done"/"failed") status and declines.
    // That is what stops a channel with NO idempotency key (X) from double-posting.
    // A stale post that already carries a publishedRef is still claimed here — but
    // publishPost's top guard reconciles it to "done" WITHOUT re-posting.
    const claimed = await repo.claim(candidate.id, (cur) => {
      const isDue = cur.status === "pending" && cur.scheduledAt <= now;
      const isStale =
        cur.status === "processing" &&
        typeof cur.claimedAt === "string" &&
        cur.claimedAt <= staleBefore;
      if (!isDue && !isStale) return null; // fresh lease / finished / not yet due
      return { status: "processing" as const, attempts: cur.attempts + 1, claimedAt: now };
    });
    if (!claimed) continue; // lost the race, or no longer eligible
    processed += 1;
    // Badge the source node "posting" the moment we claim a publish job (no-op for
    // follow-up jobs). Best-effort; overwritten by posted/failed below in the same run.
    await reflectNodeDistribution(ctx, claimed, "posting", db);

    try {
      // A "parked" post is terminally failed WITHOUT a throw (a throw means retry).
      // Count it as failed so drain telemetry doesn't over-report success (e.g. an
      // operator draining after connecting X sees an accurate done/failed split).
      const outcome = await dispatchScheduledPost(ctx, claimed, db);
      if (outcome === "parked") {
        failed += 1;
        await reflectNodeDistribution(ctx, claimed, "failed", db);
      }
      // "rescheduled" = a poll job (auto-plug / perf-fetch) that hasn't hit its trigger
      // re-armed itself for a later poll within its window. It is neither done nor
      // failed — count it only as processed so telemetry stays honest.
      else if (outcome === "rescheduled") { /* re-armed for a later poll */ }
      else {
        done += 1;
        await reflectNodeDistribution(ctx, claimed, "posted", db);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "error";
      const exhausted = claimed.attempts >= MAX_ATTEMPTS;
      // Mirror the email worker (delivery.ts): flip back to "pending" and LEAVE
      // claimedAt stamped. A pending row is re-eligible via the due-query
      // regardless of claimedAt, and not nulling it avoids ever producing a
      // (processing, null-claim) row the stale-reclaim query could never match.
      await repo.update(claimed.id, {
        status: exhausted ? "failed" : "pending",
        lastError: msg,
        processedAt: exhausted ? new Date().toISOString() : null,
      });
      failed += 1;
      // Only a TERMINAL failure badges the node failed — a retryable error leaves it
      // "posting" so the badge doesn't flap red on a transient blip that will retry.
      if (exhausted) await reflectNodeDistribution(ctx, claimed, "failed", db);
    }
  }
  return { processed, done, failed };
}

/** What a brand's drain does once its posts are out: score the ones before them, and look at what is
 *  trending. Never throws. `time` is what the run has left for the scoring, when it drains many brands. */
async function learnFromPosts(ctx: TenantContext, db?: FirestoreLike, time?: LearningTime): Promise<void> {
  // Closed-loop reward reconciliation: score any settled-but-unscored posts (gated + bounded
  // inside; a no-op when the loop is off or nothing has settled). Fail-soft — a reconciliation
  // error must never fail the publish drain.
  try {
    await reconcileTenantRewards(ctx, db, time);
  } catch (err) {
    console.warn("[distribute] reward reconcile failed:", err instanceof Error ? err.message.slice(0, 200) : "error");
  }
  // Trending topics: opportunistically refresh the tenant's grounded trend snapshot (gated +
  // cadence-checked inside — a no-op when off or still fresh). Bounded by a timeout so a hung
  // grounded Google-Search call can never starve this shared, sequential publish drain. Fail-soft.
  if (isTrendingTopicsEnabled()) {
    try {
      const tenant = await getTenantById(ctx.tenantId, db);
      // With AI credits on, only for a brand a person opened in the last 14 days (decision 37):
      // trending is the biggest scheduled cost a brand has, and it is free, so it runs where it is used.
      if (isAiCreditsEnabled() && !isActiveBrand(tenant, Date.now())) return;
      // A concrete brand/domain the researcher can look up — NOT a tone summary (which degrades
      // relevance and inflates the empty-result rate).
      const industry = [tenant?.tenantName, tenant?.rootDomain].filter(Boolean).join(" — ");
      if (industry) {
        await Promise.race([
          refreshTrendingTopics(ctx, { industry }, db),
          new Promise((resolve) => setTimeout(resolve, TRENDING_REFRESH_TIMEOUT_MS)),
        ]);
      }
    } catch (err) {
      console.warn("[distribute] trending refresh failed:", err instanceof Error ? err.message.slice(0, 200) : "error");
    }
  }
}

/** Cap the grounded trend refresh so it can't outlive its slice of the sequential drain. */
const TRENDING_REFRESH_TIMEOUT_MS = 25_000;

async function dispatchScheduledPost(
  ctx: TenantContext,
  post: ScheduledPost,
  db?: FirestoreLike,
): Promise<"done" | "parked" | "rescheduled"> {
  // Exhaustive dispatch: a new jobKind must be handled here or the `never` check
  // below fails to compile. Phase 1 only implements "publish".
  switch (post.jobKind) {
    case "publish":
      return await publishPost(ctx, post, db);
    case "auto_plug_comment":
      return await runAutoPlugComment(ctx, post, db);
    case "performance_fetch":
      return await runPerformanceFetch(ctx, post, db);
    case "auto_engage_draft":
    case "auto_dm":
    case "li_connection_request":
    case "li_dm_held":
    case "li_dm_release":
      throw new Error(`jobKind not implemented in phase 1: ${post.jobKind}`);
    default: {
      const _exhaustive: never = post.jobKind;
      throw new Error(`unknown jobKind: ${String(_exhaustive)}`);
    }
  }
}

/**
 * Publish one post to its channel. PHASE 1: manual stamp only — no external call.
 * Idempotency guard (D6): once publishedRef is set, a retry never re-publishes.
 */
async function publishPost(
  ctx: TenantContext,
  post: ScheduledPost,
  db?: FirestoreLike,
): Promise<"done" | "parked"> {
  const repo = forTenant(ctx, db).scheduledPosts;
  // A retry after a successful-but-unacked publish must never re-post.
  if (post.publishedRef) {
    await repo.update(post.id, {
      status: "done",
      processedAt: new Date().toISOString(),
      lastError: null,
    });
    return "done";
  }
  // Spintax: render ONE fresh variant per publish (recycling anti-duplicate). The
  // rendered copy is what a real Phase-4 adapter would post; stored so the operator
  // sees exactly which variant went out. Falls back to the source verbatim if the
  // template is invalid (expandSpintax never throws).
  const renderedVariant = post.spintaxSource
    ? expandSpintax(post.spintaxSource)
    : undefined;
  const now = new Date().toISOString();
  const renderPatch = renderedVariant !== undefined ? { renderedVariant } : {};

  // Real X publishing (flag-gated). Requires a connected X token; without one the
  // post can't publish → park it (failed) so the operator connects X.
  if (post.channel === "x" && isSocialPublishEnabled()) {
    // NB: no .catch here — a TRANSIENT registry read error must propagate so the
    // worker RETRIES a genuinely-connected tenant, rather than mis-parking it as
    // "not connected". A tenant that simply has no X token yields null (not a throw).
    const tenant = await getTenantById(ctx.tenantId, db);
    // Refresh the access token if it's near expiry (see tokenRefresh.ts) — a post
    // scheduled hours ahead outlives X's ~2h token. null → genuinely not connected.
    const accessToken = await ensureFreshAccessToken(ctx, "x", tenant);
    if (!accessToken) {
      await repo.update(post.id, {
        status: "failed",
        ...renderPatch,
        lastError: "x_not_connected",
        processedAt: now,
      });
      return "parked";
    }
    const copy = renderedVariant ?? post.body;
    const { parts, record: tagPatch } = await tagThread(ctx, tenant, post, { copy, parts: buildXThread(post.threadParts, copy) }, db);
    const outcome = classifyPublishResult(await publishToX({ parts, accessToken }));
    if (outcome.kind === "published") {
      await repo.update(post.id, {
        status: "done",
        ...renderPatch,
        ...tagPatch,
        publishedRef: { platform: "x", remoteId: outcome.remoteId, url: outcome.url, publishedAt: now },
        processedAt: now,
        lastError: null,
      });
      // Attach follow-ups (poll metrics later). Enqueued AFTER the parent is stamped
      // done (above): publish-first is deliberate so a crash here can only LOSE a
      // follow-up (silent miss), never re-publish the parent (double-tweet). The
      // enqueue can't be atomic with the X post (no idempotency key).
      if (post.autoPlug) await enqueueAutoPlug(ctx, repo, post, outcome.remoteId, now, db);
      // Closed loop: only enqueue a harvest job while the loop is enabled (else junk).
      if (isClosedLoopEnabled()) {
        await enqueuePerformanceFetch(repo, post, outcome.remoteId, renderedVariant ?? post.body, now);
      }
      // Vizzy learns from what the person changed in its draft, now the post is public.
      // Never throws, and runs after the done stamp so it can't cause a re-post.
      await learnFromPublishedPost(ctx, post);
      await countPublished(ctx, post, renderedVariant, db);
      return "done";
    }
    if (outcome.kind === "park") {
      // NOT retryable (a retry re-posts the thread); park as "failed" for the operator.
      // If a tweet MAY already be live (posted=true: partial thread / ambiguous 2xx),
      // stamp an `x_unconfirmed` publishedRef so schedulePost's re-arm gate (which keys
      // off `!publishedRef`) can't re-publish it — X has no idempotency key. A permanent
      // nothing-posted park (posted=false: empty copy) leaves publishedRef unset so the
      // operator can fix + re-arm safely.
      await repo.update(post.id, {
        status: "failed",
        ...renderPatch,
        ...(outcome.posted
          ? { publishedRef: { platform: "x_unconfirmed", publishedAt: now }, ...tagPatch }
          : {}),
        lastError: `x_publish:${outcome.reason}`,
        processedAt: now,
      });
      return "parked";
    }
    throw new Error(`x_publish:${outcome.reason}`); // clean failure → worker retries
  }

  // Real LinkedIn publishing (flag-gated, shares DISTRIBUTE_SOCIAL_ENABLED). A single
  // organic post to the member's feed (no threads). Mirrors the X path's classify /
  // park / retry semantics; no follow-up jobs (LinkedIn metrics/closed-loop is a later
  // phase — the auto_plug/performance_fetch enqueues are X-only).
  if (post.channel === "linkedin" && isSocialPublishEnabled()) {
    const tenant = await getTenantById(ctx.tenantId, db);
    // Resolve the author (ALL posting flows through here — UI, agent, API):
    //  • an explicit linkedin_org URN → that Company Page;
    //  • no explicit choice + NO personal connection + ≥1 admin Page → default to the
    //    first Page. This is the authoritative Company-Page-only default: it covers
    //    non-UI callers and closes the UI race where a Schedule click can beat the
    //    author-list fetch and persist a null author;
    //  • otherwise → the connected member (personal/App-1 token).
    // A Page post uses the CM/App-2 token and only if the tenant actually administers it.
    const orgs = tenant?.socialConnections?.linkedin_org?.orgs ?? [];
    const hasPersonal = Boolean(tenant?.socialConnections?.linkedin?.userId);
    const explicitOrg = post.linkedInAuthorUrn?.startsWith("urn:li:organization:")
      ? post.linkedInAuthorUrn
      : undefined;
    const targetOrgUrn =
      explicitOrg ?? (!hasPersonal && orgs.length > 0 ? orgs[0]!.urn : undefined);

    let authorUrn: string | undefined;
    let accessToken: string | undefined;
    if (targetOrgUrn) {
      // Only post as a Page the tenant actually administers; refresh the CM token first.
      const admins = orgs.some((o) => o.urn === targetOrgUrn);
      if (admins) {
        const token = await ensureFreshAccessToken(ctx, "linkedin_org", tenant);
        if (token) {
          authorUrn = targetOrgUrn;
          accessToken = token;
        }
      }
    } else {
      const memberId = tenant?.socialConnections?.linkedin?.userId;
      if (memberId) {
        const token = await ensureFreshAccessToken(ctx, "linkedin", tenant);
        if (token) {
          authorUrn = personUrn(memberId);
          accessToken = token;
        }
      }
    }
    if (!authorUrn || !accessToken) {
      await repo.update(post.id, {
        status: "failed",
        ...renderPatch,
        lastError: targetOrgUrn ? "linkedin_page_not_connected" : "linkedin_not_connected",
        processedAt: now,
      });
      return "parked";
    }
    // Attach the on-brand image if the node carried one. A failed upload must NOT sink
    // the publish — fall back to a text-only post and record why (imageNote), so a
    // missing/blocked image degrades gracefully rather than parking the whole post.
    let imageUrn: string | undefined;
    let imageNote: string | undefined;
    if (post.imageAssetRef) {
      const asset = await readWorkspaceAsset(ctx.tenantId, post.workspaceId, post.imageAssetRef);
      if (!asset) {
        imageNote = "li_image:asset_missing";
      } else {
        const up = await uploadLinkedInImage({
          ownerUrn: authorUrn,
          bytes: asset.bytes,
          accessToken,
          contentType: asset.contentType,
        });
        if (up.ok) imageUrn = up.imageUrn;
        else imageNote = `li_image:${up.reason}`;
      }
    }
    const { text, record: tagPatch } = await tagLinkedInPost(ctx, tenant, post, renderedVariant ?? post.body, db);
    const outcome = classifyPublishResult(
      await postToLinkedIn({
        authorUrn,
        text,
        accessToken,
        imageUrn,
        // Only meaningful when an image actually attached; harmless otherwise.
        imageAltText: imageUrn ? (post.imageAltText ?? undefined) : undefined,
      }),
    );
    if (outcome.kind === "published") {
      await repo.update(post.id, {
        status: "done",
        ...renderPatch,
        ...tagPatch,
        publishedRef: { platform: "linkedin", remoteId: outcome.remoteId, url: outcome.url, publishedAt: now, authorUrn },
        processedAt: now,
        // Surface a dropped-image note even on success so the operator can see the post
        // went out text-only; null when the image (or no image) was fine.
        lastError: imageNote ?? null,
      });
      // Closed loop: harvest performance for COMPANY-PAGE posts only (org stats API needs
      // an org URN; personal-author posts have no org analytics — deferred). Enqueued after
      // the parent is stamped done so a crash here can only lose a follow-up, never re-post.
      if (isClosedLoopEnabled() && authorUrn.startsWith("urn:li:organization:")) {
        await enqueuePerformanceFetch(repo, post, outcome.remoteId, renderedVariant ?? post.body, now, authorUrn);
      }
      // Vizzy learns from what the person changed in its draft (never throws; see the X path).
      await learnFromPublishedPost(ctx, post);
      await countPublished(ctx, post, renderedVariant, db);
      return "done";
    }
    if (outcome.kind === "park") {
      await repo.update(post.id, {
        status: "failed",
        ...renderPatch,
        ...(outcome.posted
          ? { publishedRef: { platform: "linkedin_unconfirmed", publishedAt: now }, ...tagPatch }
          : {}),
        lastError: `li_publish:${outcome.reason}`,
        processedAt: now,
      });
      return "parked";
    }
    throw new Error(`li_publish:${outcome.reason}`); // clean failure → worker retries
  }

  // DEFAULT: manual stamp (no live adapter for this channel, or the flag is off).
  // Idempotent by design (the publishedRef guard above) and now protected upstream by
  // the transactional claim, so it is safe under the running 60s cron.
  await repo.update(post.id, {
    status: "done",
    ...renderPatch,
    publishedRef: { platform: "manual", publishedAt: now },
    processedAt: now,
    lastError: null,
  });
  await countPublished(ctx, post, renderedVariant, db);
  return "done";
}

/**
 * Once a post is out, on any path (the manual one too), what a person did with Vizzy's draft
 * first counts against the post's stamp (learning loops step 5, 4.4): kept when its words went out
 * as Vizzy wrote them, edited otherwise. The words that went out are the spintax variant when the
 * post has a template (a person's, set with setPostSpintax), else its body, as each path posts
 * them. A post with no kept draft counts neither. A retry after the done stamp returns before
 * this, so each post counts once. A piece for a channel other than LinkedIn or X (a blog, a
 * newsletter, Instagram) counts at the first approval of its AI original, so its publish counts
 * only when no approval did, and then an approval after it counts nothing (publishAnswers): one
 * answer for one made thing. Never throws.
 */
async function countPublished(
  ctx: TenantContext,
  post: ScheduledPost,
  renderedVariant: string | undefined,
  db?: FirestoreLike,
): Promise<void> {
  const made = post.made;
  if (!made || "unstamped" in made || !isLoopKind(made.kind) || !countsFor(made.kind)) return;
  if (post.jobKind === "publish" && !keepsAiDraft(post.channel)) {
    const answers = await publishAnswers(ctx, { planId: post.contentPlanId, nodeId: post.nodeId }, { db }).catch(() => true);
    if (!answers) return;
  }
  await countDraftOutcome(ctx, made, { draft: post.aiBody, final: renderedVariant ?? post.body }, { db });
}

/**
 * Enqueue the Auto-Plug follow-up for a just-published post carrying an autoPlug
 * rule. A separate `auto_plug_comment` job (deterministic id → idempotent) polls the
 * post's metrics at +AUTO_PLUG_DELAY_MS and posts the promo comment if the threshold
 * is crossed. Only for a REAL X publish (needs the tweet's remoteId).
 *
 * The job is the comment's record, so its made counts here where it is saved (decision 20), once
 * for each publish: a re-armed rule saves a new comment, with a new stamp, for the new post.
 */
async function enqueueAutoPlug(
  ctx: TenantContext,
  repo: ReturnType<typeof forTenant>["scheduledPosts"],
  parent: ScheduledPost,
  remoteId: string,
  now: string,
  db?: FirestoreLike,
): Promise<void> {
  if (!parent.autoPlug) return;
  const id = `autoplug:${parent.dedupeKey}`;
  // What makes the comment: the auto plug rule firing for the post it promotes (`root`), LOOPS_ENABLED.
  const { stamp } = await learnedFor(ctx, "auto_plug", { root: rootOf(parent.made) });
  const made = keptMade(stamp);
  const scheduledAt = new Date(Date.parse(now) + AUTO_PLUG_DELAY_MS).toISOString();
  // Re-arm the rule to THIS publish: fresh (firedAt cleared) and targeting the new
  // tweet. UPSERT (not create) so a re-armed + republished parent re-points its
  // singleton auto-plug job at the new remoteId instead of colliding and leaving a
  // stale-target job pointing at the old (possibly deleted) tweet.
  const fields = {
    workspaceId: parent.workspaceId,
    contentPlanId: parent.contentPlanId,
    nodeId: parent.nodeId,
    channel: parent.channel,
    format: null,
    jobKind: "auto_plug_comment" as const,
    status: "pending" as const,
    dedupeKey: id,
    scheduledAt,
    attempts: 0,
    claimedAt: null,
    body: parent.autoPlug.commentBody,
    autoPlug: { ...parent.autoPlug, firedAt: null },
    sourceRemoteId: remoteId,
    publishedRef: null,
    lastError: null,
    processedAt: null,
    ...(made ? { made } : {}),
  };
  const existing = await repo.getById(id);
  if (existing) {
    await repo.update(id, fields as never); // re-target + re-arm for the new publish
  } else {
    await repo.create(id, { ...fields, createdAt: now } as never);
  }
  await countMade(ctx, "auto_plug", stamp, { type: "scheduled_post", db });
}

/**
 * Multi-poll re-arm: a poll job (auto_plug_comment / performance_fetch) that hasn't hit
 * its trigger yet re-schedules itself for another poll `intervalMs` later — UNLESS the
 * poll window has elapsed (measured from the job's `createdAt`, i.e. the parent publish),
 * in which case it terminalizes as "done" with `giveUpError`. Returns "rescheduled" | "done".
 *
 * The deadline is anchored to the IMMUTABLE `createdAt`, so the poll count is bounded
 * (`windowMs / intervalMs` polls). An UNPARSEABLE `createdAt` can't anchor a window — we
 * give up immediately rather than anchoring to a moving `now`, which would re-arm forever
 * (interval < window ⇒ `now + interval` always beats `now + window`).
 *
 * `attempts` is RESET to 0 on each re-poll, giving it a "CONSECUTIVE failed reads"
 * meaning: the generic claim increments it every cycle, but a successful (below-trigger)
 * read is not a failure. A persistently-failing endpoint still exhausts (MAX_ATTEMPTS
 * consecutive throws never hit a reset → parks in the worker's catch); an intermittently-
 * flaky endpoint that returns data on some polls keeps polling within the bounded window
 * rather than parking a working endpoint. Without the reset, a run of benign polls would
 * inflate attempts and mis-park the next transient error.
 */
async function reschedulePollOrGiveUp(
  repo: ReturnType<typeof forTenant>["scheduledPosts"],
  post: ScheduledPost,
  nowMs: number,
  intervalMs: number,
  windowMs: number,
  giveUpError: string,
): Promise<"rescheduled" | "done"> {
  const startMs = Date.parse(post.createdAt);
  if (!Number.isFinite(startMs)) {
    // Corrupt/legacy createdAt → can't resolve the window. Terminalize (never re-arm).
    await repo.update(post.id, {
      status: "done",
      processedAt: new Date(nowMs).toISOString(),
      lastError: "poll_window_unresolved",
    });
    return "done";
  }
  const deadlineMs = startMs + windowMs;
  const nextMs = nowMs + intervalMs;
  if (nextMs <= deadlineMs) {
    await repo.update(post.id, {
      status: "pending",
      scheduledAt: new Date(nextMs).toISOString(),
      claimedAt: null,
      attempts: 0, // a re-poll is not a retry — see doc comment
      lastError: "repoll",
      processedAt: null,
    });
    return "rescheduled";
  }
  await repo.update(post.id, {
    status: "done",
    processedAt: new Date(nowMs).toISOString(),
    lastError: giveUpError,
  });
  return "done";
}

/**
 * Auto-Plug worker: poll the source post's public metrics; if it crossed the threshold,
 * post the promo comment as a reply under it. Reuses the publish idempotency +
 * classification. MULTI-POLL: a below-threshold poll re-arms for another poll within
 * AUTO_PLUG_WINDOW_MS (see reschedulePollOrGiveUp) so a late-blooming post still fires;
 * it never re-posts once fired (the firedAt/publishedRef guard).
 */
async function runAutoPlugComment(
  ctx: TenantContext,
  post: ScheduledPost,
  db?: FirestoreLike,
): Promise<"done" | "parked" | "rescheduled"> {
  const repo = forTenant(ctx, db).scheduledPosts;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  // Idempotency: already fired (comment posted) → done, never re-post.
  if (post.autoPlug?.firedAt || post.publishedRef) {
    await repo.update(post.id, { status: "done", processedAt: now, lastError: null });
    return "done";
  }
  if (!isSocialPublishEnabled()) {
    // No live channel → can't poll/post. Park (not "done") so drain telemetry counts
    // it as failed — a silent done++ would hide that the plug never ran. Re-arm after
    // enabling the flag. (Consistent with the x_not_connected posture below.)
    await repo.update(post.id, { status: "failed", processedAt: now, lastError: "social_disabled" });
    return "parked";
  }
  if (!post.sourceRemoteId || !post.autoPlug) {
    await repo.update(post.id, { status: "failed", processedAt: now, lastError: "autoplug_misconfigured" });
    return "parked";
  }
  const tenant = await getTenantById(ctx.tenantId, db);
  // Refresh the token — this job runs +24h after publish, well past X's ~2h token.
  const accessToken = await ensureFreshAccessToken(ctx, "x", tenant);
  if (!accessToken) {
    await repo.update(post.id, { status: "failed", processedAt: now, lastError: "x_not_connected" });
    return "parked";
  }

  const metrics = await fetchXPublicMetrics(post.sourceRemoteId, accessToken);
  if (!metrics.ok) {
    // Transient read failure → retry; permanent (auth/tier/deleted tweet) → park.
    const cls = classifyPublishResult({ ok: false, reason: metrics.reason });
    if (cls.kind === "retry") throw new Error(`autoplug_metrics:${metrics.reason}`);
    await repo.update(post.id, { status: "failed", processedAt: now, lastError: `autoplug_metrics:${metrics.reason}` });
    return "parked";
  }
  // Keep what this poll saw (POST_METRICS_DETAIL_ENABLED): the parent's first numbers, before its
  // first stats poll at 48h. Best effort: a failed write never stops the auto-plug.
  if (isPostMetricsDetailEnabled()) {
    const ageHours = Math.max(0, (nowMs - Date.parse(post.createdAt)) / 3_600_000);
    const early = [...(post.earlyMetrics ?? []), { at: now, ageHours: Number.isFinite(ageHours) ? Math.round(ageHours * 10) / 10 : 0, raw: { ...metrics.metrics } }].slice(-12);
    await repo.update(post.id, { earlyMetrics: early } as never).catch(() => undefined);
  }
  if (!thresholdCrossed(metrics.metrics, post.autoPlug)) {
    // MULTI-POLL: not crossed yet → re-arm for another poll within the window; a
    // late-blooming post still fires. Once the window elapses it completes without
    // firing ("threshold_not_met"). (Previously one-shot: a single poll at +delay.)
    return reschedulePollOrGiveUp(
      repo,
      post,
      nowMs,
      AUTO_PLUG_POLL_INTERVAL_MS,
      AUTO_PLUG_WINDOW_MS,
      "threshold_not_met",
    );
  }

  // Fire: post the comment as a reply under the source tweet.
  const comment = post.autoPlug.commentBody;
  const { parts, record: tagPatch } = await tagThread(ctx, tenant, post, { copy: comment, parts: [comment] }, db);
  const outcome = classifyPublishResult(
    await publishToX({
      parts,
      accessToken,
      replyToId: post.sourceRemoteId,
    }),
  );
  // The comment's link carries its post's code, so the post has it too. Best effort: the job has it.
  const recordOnPost = async () => {
    if (tagPatch.linkTag) await repo.update(scheduledPostDedupeKey(post.workspaceId, post.contentPlanId, post.nodeId), tagPatch).catch(() => undefined);
  };
  if (outcome.kind === "published") {
    await repo.update(post.id, {
      status: "done",
      autoPlug: { ...post.autoPlug, firedAt: now },
      ...tagPatch,
      publishedRef: { platform: "x", remoteId: outcome.remoteId, url: outcome.url, publishedAt: now },
      processedAt: now,
      lastError: null,
    });
    await recordOnPost();
    return "done";
  }
  if (outcome.kind === "park") {
    await repo.update(post.id, {
      status: "failed",
      ...(outcome.posted ? { publishedRef: { platform: "x_unconfirmed", publishedAt: now }, ...tagPatch } : {}),
      lastError: `autoplug_publish:${outcome.reason}`,
      processedAt: now,
    });
    if (outcome.posted) await recordOnPost();
    return "parked";
  }
  throw new Error(`autoplug_publish:${outcome.reason}`); // clean failure → worker retries
}

/**
 * Enqueue the closed-loop harvest follow-up for a just-published post: a singleton
 * `performance_fetch` job that, at +PERFORMANCE_FETCH_DELAY_MS, polls the post's real
 * engagement and — if it crossed the high-performer bar — records it as an exemplar.
 * UPSERT (re-targets on re-publish), carrying the ACTUAL published copy.
 */
export async function enqueuePerformanceFetch(
  repo: ReturnType<typeof forTenant>["scheduledPosts"],
  parent: ScheduledPost,
  remoteId: string,
  publishedCopy: string,
  now: string,
  authorUrn?: string | null,
  /** scripts/backfill-post-results.ts: an old post's job, polled at `scheduledAt`, its age counted from publish. */
  backfill?: { publishedAt: string; scheduledAt: string },
): Promise<void> {
  const id = `perf:${parent.dedupeKey}`;
  const scheduledAt = backfill?.scheduledAt ?? new Date(Date.parse(now) + PERFORMANCE_FETCH_DELAY_MS).toISOString();
  const fields = {
    workspaceId: parent.workspaceId,
    contentPlanId: parent.contentPlanId,
    nodeId: parent.nodeId,
    channel: parent.channel,
    format: parent.format ?? null,
    jobKind: "performance_fetch" as const,
    status: "pending" as const,
    dedupeKey: id,
    scheduledAt,
    attempts: 0,
    claimedAt: null,
    body: publishedCopy, // the exact copy that published — the exemplar candidate
    // Vizzy's draft before the person's changes, for post_performance (null when none kept).
    aiBody: parent.aiBody ?? null,
    sourceRemoteId: remoteId,
    // The org URN whose Page owns the post — the key the LinkedIn stats API needs at
    // harvest time (null for X / personal). Carried on the same field publish uses.
    linkedInAuthorUrn: authorUrn ?? null,
    publishedRef: null,
    lastError: null,
    processedAt: null,
  };
  const existing = await repo.getById(id);
  if (existing) await repo.update(id, fields as never);
  // A perf job's createdAt is the publish time: the poll counts the post's age from it.
  else await repo.create(id, { ...fields, ...(backfill ? { backfill: true } : {}), createdAt: backfill?.publishedAt ?? now } as never);
}

/** A LinkedIn company page's post stats go back about a year; older ones are skipped. */
export const BACKFILL_LINKEDIN_MAX_AGE_MS = 330 * 24 * 60 * 60 * 1000;

/**
 * Which published posts a backfill should queue a stats job for: X posts and LinkedIn company-page
 * posts with a remote id and no stats job yet, LinkedIn ones under about 11 months old. Pure.
 */
export function backfillCandidates(posts: ScheduledPost[], hasJob: (id: string) => boolean, nowMs: number): ScheduledPost[] {
  return posts.filter((p) => {
    if ((p.jobKind ?? "publish") !== "publish" || p.status !== "done") return false;
    const ref = p.publishedRef;
    if (!ref?.remoteId || ref.platform === "manual") return false;
    if (hasJob(`perf:${p.dedupeKey}`)) return false;
    if (p.channel === "x") return true;
    if (p.channel !== "linkedin") return false;
    const author = ref.authorUrn ?? p.linkedInAuthorUrn ?? "";
    if (!author.startsWith("urn:li:organization:")) return false; // personal posts: no stats API
    return nowMs - Date.parse(ref.publishedAt) < BACKFILL_LINKEDIN_MAX_AGE_MS;
  });
}

/** Outcome of a per-channel metrics poll, normalized to the common MetricRaw shape. */
type MetricsFetchOutcome =
  | { kind: "ok"; raw: MetricRaw; source: PostMetricSource }
  | { kind: "not_connected"; reason: string }
  | { kind: "retry"; reason: string }
  | { kind: "permanent"; reason: string };

/** Classify a LinkedIn stats error into retry (transient) vs permanent (give up). */
function classifyLinkedInStatsReason(reason: string): "retry" | "permanent" {
  if (reason === "network_error" || reason === "timeout") return "retry";
  const m = reason.match(/^li_api_(\d{3})/);
  if (m) {
    const code = Number(m[1]);
    return code === 429 || code >= 500 ? "retry" : "permanent"; // 401/403/404 → permanent
  }
  return "permanent";
}

/** Poll the post's live engagement for its channel, mapping to the common metric shape. */
async function fetchPostMetrics(
  ctx: TenantContext,
  post: ScheduledPost,
  tenant: Tenant | null,
): Promise<MetricsFetchOutcome> {
  const remoteId = post.sourceRemoteId!;
  if (post.channel === "x") {
    const token = await ensureFreshAccessToken(ctx, "x", tenant);
    if (!token) return { kind: "not_connected", reason: "x_not_connected" };
    const m = await fetchXPublicMetrics(remoteId, token);
    if (!m.ok) {
      const cls = classifyPublishResult({ ok: false, reason: m.reason });
      return cls.kind === "retry" ? { kind: "retry", reason: m.reason } : { kind: "permanent", reason: m.reason };
    }
    return { kind: "ok", raw: xToCommon(m.metrics), source: "x" };
  }
  if (post.channel === "linkedin") {
    const orgUrn = post.linkedInAuthorUrn;
    // Company-page analytics only: a personal-author post has no org stats API (deferred).
    if (!orgUrn || !orgUrn.startsWith("urn:li:organization:")) {
      return { kind: "permanent", reason: "li_no_org_author" };
    }
    const token = await ensureFreshAccessToken(ctx, "linkedin_org", tenant);
    if (!token) return { kind: "not_connected", reason: "linkedin_not_connected" };
    const m = await fetchLinkedInShareStatistics(token, { orgUrn, postUrn: remoteId });
    if (!m.ok) {
      return classifyLinkedInStatsReason(m.reason) === "retry"
        ? { kind: "retry", reason: m.reason }
        : { kind: "permanent", reason: m.reason };
    }
    return { kind: "ok", raw: linkedinToCommon(m.metrics), source: "linkedin_org" };
  }
  return { kind: "permanent", reason: "unsupported_channel" };
}

/**
 * Closed-loop harvest worker: on every poll, capture a dated metric SNAPSHOT into the
 * `post_performance` time-series (X + LinkedIn company-page). MULTI-POLL: re-arm within
 * PERFORMANCE_WINDOW_MS so the series builds up (~48/72/…/168h); at window close, store the
 * stable +7d measurement. The baseline-relative REWARD + exemplar recording run in the
 * offline reconciliation pass (feedback/reward.ts), NOT on this hot path — the flat
 * "likes ≥ 25" qualifier is gone. Best-effort: a permanent metrics failure gives up; a
 * transient failure retries; capture/measurement writes are fail-soft (never break re-arm).
 */
async function runPerformanceFetch(
  ctx: TenantContext,
  post: ScheduledPost,
  db?: FirestoreLike,
): Promise<"done" | "parked" | "rescheduled"> {
  const repo = forTenant(ctx, db).scheduledPosts;
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  if (!isClosedLoopEnabled()) {
    await repo.update(post.id, { status: "done", processedAt: now, lastError: "closed_loop_disabled" });
    return "done";
  }
  if (!isSocialPublishEnabled()) {
    // Can't poll → park (failed++) so telemetry is honest; re-arm after enabling.
    await repo.update(post.id, { status: "failed", processedAt: now, lastError: "social_disabled" });
    return "parked";
  }
  if (!post.sourceRemoteId) {
    await repo.update(post.id, { status: "failed", processedAt: now, lastError: "perf_misconfigured" });
    return "parked";
  }
  const tenant = await getTenantById(ctx.tenantId, db);
  const fetched = await fetchPostMetrics(ctx, post, tenant);
  if (fetched.kind === "not_connected") {
    await repo.update(post.id, { status: "failed", processedAt: now, lastError: fetched.reason });
    return "parked";
  }
  if (fetched.kind === "retry") throw new Error(`perf_metrics:${fetched.reason}`);
  if (fetched.kind === "permanent") {
    // Deleted post / auth / unsupported → best-effort give up, no capture.
    await repo.update(post.id, { status: "done", processedAt: now, lastError: `perf_metrics:${fetched.reason}` });
    return "done";
  }

  // Capture a snapshot every poll (the multi-poll cadence IS the snapshot cadence). Skip
  // entirely when createdAt is unparseable — otherwise we'd write a post_performance doc with
  // a corrupt publishedAt (which would misorder the reconciliation queries); reschedule then
  // terminalizes the job as poll_window_unresolved.
  const parentId = post.dedupeKey.replace(/^perf:/, "");
  const startMs = Date.parse(post.createdAt);
  const ageHours = Math.max(0, (nowMs - startMs) / 3_600_000);
  const ppId = postPerformanceDocId(ctx.tenantId, post.channel, parentId);
  let snapshots: PostMetricSnapshot[] = [];
  if (Number.isFinite(startMs)) {
    try {
      snapshots = await upsertPostMetricSnapshot(
        ctx,
        {
          id: ppId,
          base: {
            channel: post.channel,
            sourcePostId: parentId,
            sourceRemoteId: post.sourceRemoteId,
            workspaceId: post.workspaceId,
            contentPlanId: post.contentPlanId,
            nodeId: post.nodeId,
            authorUrn: post.linkedInAuthorUrn ?? null,
            publishedAt: post.createdAt, // the perf job's createdAt == publish time
            format: post.format ?? null,
            body: post.body.slice(0, 4000), // the published copy — embedded for clustering
            aiBody: post.aiBody ? post.aiBody.slice(0, 4000) : null,
            hashtags: parseHashtags(post.body),
            // Only label the holdout cohort while injection is actually on — so posts published
            // during the collect-only rollout (inject OFF) aren't miscounted as "injected" and
            // don't bias the injected−holdout lift read. (A flag toggle mid-window is still an
            // approximation; a per-generate stamp would be exact — deferred.)
            injectionCohort: isPostPatternsInjectEnabled()
              ? injectionCohortForNode(post.nodeId)
              : undefined,
          },
          snapshot: { at: now, ageHours, source: fetched.source, raw: fetched.raw },
        },
        db,
      );
    } catch (err) {
      // Capture is best-effort — a store failure must not break the poll re-arm/settle.
      console.warn(
        "[runPerformanceFetch] snapshot capture failed:",
        err instanceof Error ? err.message.slice(0, 200) : "error",
      );
    }
  }

  // Settle once the poll window has closed (no more polls fit); else re-arm. When !settled,
  // reschedulePollOrGiveUp always re-arms (and terminalizes a corrupt createdAt), so its
  // give-up branch/error is unreachable here.
  const settled = Number.isFinite(startMs) && nowMs + PERFORMANCE_POLL_INTERVAL_MS > startMs + PERFORMANCE_WINDOW_MS;
  if (!settled) {
    return reschedulePollOrGiveUp(
      repo,
      post,
      nowMs,
      PERFORMANCE_POLL_INTERVAL_MS,
      PERFORMANCE_WINDOW_MS,
      "window_elapsed",
    );
  }
  const measurement = snapshots.length ? computeMeasurement(snapshots, now) : null;
  if (measurement) {
    try {
      await writePostMeasurement(ctx, ppId, measurement, db, { late: post.backfill === true || isReadLate(startMs, nowMs) });
    } catch (err) {
      console.warn(
        "[runPerformanceFetch] measurement write failed:",
        err instanceof Error ? err.message.slice(0, 200) : "error",
      );
    }
  }
  await repo.update(post.id, { status: "done", processedAt: now, lastError: measurement ? null : "no_snapshot" });
  return "done";
}

export interface DistributeDrainResult {
  tenants: number;
  processed: number;
  done: number;
  failed: number;
  perTenant: Array<
    | { tenantId: string; region: Region; processed: number; done: number; failed: number }
    | { tenantId: string; region: Region; error: string }
  >;
}

/**
 * Fan the Distribute worker out over every tenant that is running, across all regional databases
 * (US/EU/Asia): a stopped brand posts nothing. The scheduled (Cloud Scheduler) worker calls this: a single cron
 * has no one tenant context. One tenant's failure is logged and skipped so it can
 * never stall the others.
 */
export async function processScheduledPostsForAllTenants(
  limitPerTenant = 100,
  deps: {
    listTenants?: () => Promise<Tenant[]>;
    drain?: (
      ctx: TenantContext,
      limit: number,
    ) => Promise<{ processed: number; done: number; failed: number }>;
  } = {},
): Promise<DistributeDrainResult> {
  const drain = deps.drain ?? publishDuePosts;
  const tenants = await listOpenTenants(deps.listTenants);
  let processed = 0;
  let done = 0;
  let failed = 0;
  const perTenant: DistributeDrainResult["perTenant"] = [];
  for (const t of tenants) {
    const ctx: TenantContext = { tenantId: t.id, region: t.region, source: "system" };
    try {
      const r = await drain(ctx, limitPerTenant);
      processed += r.processed;
      done += r.done;
      failed += r.failed;
      perTenant.push({ tenantId: t.id, region: t.region, ...r });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "error";
      console.warn(`[distribute] tenant ${t.id} (${t.region}) drain failed: ${msg}`);
      perTenant.push({ tenantId: t.id, region: t.region, error: msg });
    }
  }
  // Once every brand's posts are out, so none goes out late for what another brand's have to teach.
  const time: LearningTime = { left: LEARNING_MS };
  for (const t of tenants) await learnFromPosts({ tenantId: t.id, region: t.region, source: "system" }, undefined, time);
  return { tenants: tenants.length, processed, done, failed, perTenant };
}

// ---- Orchestration (schedule / cancel / list) -----------------------------

export interface SchedulePostInput {
  workspaceId: string;
  contentPlanId: string;
  nodeId: string;
  channel: ScheduledPostChannel;
  format?: string | null;
  body: string;
  /** Optional `{a|b|c}` template; one variant is rendered at publish (validated by the route). */
  spintaxSource?: string | null;
  /** Predictive Performance Score computed at enqueue (re-checked from the body). */
  pps?: PpsResult | null;
  /** LinkedIn author URN (org URN → post as that Page; absent → personal). */
  linkedInAuthorUrn?: string | null;
  /** On-brand post image (workspace-asset filename); attached at publish. Null → text-only. */
  imageAssetRef?: string | null;
  /** Accessibility alt text for the image (from the node's imagePrompt). */
  imageAltText?: string | null;
  /** Vizzy's draft of the post (the node's aiDraft), when one was kept. */
  aiBody?: string | null;
  /** The user id of the person scheduling it. */
  scheduledBy?: string | null;
  /** ISO instant (already validated future by the route). */
  scheduledAt: string;
  /**
   * What made the post's words (learning loops step 5, decision 19): the node's stamp, so the post
   * and its node count as one made thing, or `{ unstamped }` when the node has none. Required, so
   * a new caller must say; kept only with LOOPS_ENABLED on.
   */
  made: Made;
}

/**
 * Schedule (or re-time) a post for a Create node. Idempotent per (workspace, plan,
 * node): the atomic create rejects a duplicate, at which point a still-pending or
 * failed post is re-armed to the new time. A post already "processing"/"done" is
 * terminal (the publish is under way or complete) — surfaced so the caller can 409.
 */
export async function schedulePost(
  ctx: TenantContext,
  input: SchedulePostInput,
  db?: FirestoreLike,
): Promise<{ status: "scheduled"; post: ScheduledPost }> {
  const dedupeKey = scheduledPostDedupeKey(
    input.workspaceId,
    input.contentPlanId,
    input.nodeId,
  );
  const now = new Date().toISOString();
  const repo = forTenant(ctx, db).scheduledPosts;
  const made = keptMade(input.made);
  const stamps = made ? { made } : {};
  try {
    const post = await repo.create(dedupeKey, {
      workspaceId: input.workspaceId,
      contentPlanId: input.contentPlanId,
      nodeId: input.nodeId,
      channel: input.channel,
      format: input.format ?? null,
      jobKind: "publish",
      status: "pending",
      dedupeKey,
      scheduledAt: input.scheduledAt,
      attempts: 0,
      claimedAt: null,
      body: input.body,
      spintaxSource: input.spintaxSource ?? null,
      renderedVariant: null,
      pps: input.pps ?? null,
      linkedInAuthorUrn: input.linkedInAuthorUrn ?? null,
      imageAssetRef: input.imageAssetRef ?? null,
      imageAltText: input.imageAltText ?? null,
      aiBody: input.aiBody ?? null,
      scheduledBy: input.scheduledBy ?? null,
      publishedRef: null,
      lastError: null,
      createdAt: now,
      processedAt: null,
      ...stamps,
    });
    return { status: "scheduled", post };
  } catch (err) {
    if (!(err instanceof TenantIsolationError)) throw err;
    // Already scheduled → re-arm ONLY if it hasn't started/finished publishing.
    // `!publishedRef` also excludes a Phase-4 post that published then later-step-
    // failed (status "failed" but already live) — re-queuing that would double-post.
    //
    // NOTE (Phase 4): create-collision → getById → update is not atomic. A schedule
    // that races a concurrent publish (getById reads "pending" just before the
    // worker publishes) can still re-arm a now-published post; the publishedRef
    // guard in publishPost prevents an actual re-post, but a fully-correct fix needs
    // a Firestore transaction here.
    const existing = await repo.getById(dedupeKey);
    if (
      existing &&
      (existing.status === "pending" || existing.status === "failed") &&
      !existing.publishedRef
    ) {
      const patch = {
        status: "pending" as const,
        attempts: 0,
        scheduledAt: input.scheduledAt,
        claimedAt: null,
        lastError: null,
        processedAt: null,
        // Refresh the payload in case the node/template was edited since scheduling.
        body: input.body,
        spintaxSource: input.spintaxSource ?? null,
        renderedVariant: null, // stale render from a prior arm; re-picked at publish
        threadParts: null, // a prior deconstruction is stale once body is refreshed
        pps: input.pps ?? null,
        linkedInAuthorUrn: input.linkedInAuthorUrn ?? null,
        imageAssetRef: input.imageAssetRef ?? null,
        imageAltText: input.imageAltText ?? null,
        aiBody: input.aiBody ?? null,
        scheduledBy: input.scheduledBy ?? null,
        channel: input.channel,
        format: input.format ?? null,
        // The words were refreshed from the node, so its stamps come with them.
        ...stamps,
      };
      // With no stamp to keep (LOOPS_ENABLED off), a stamp the post kept from words it no longer
      // holds goes, so nothing answers a made thing that was never counted once the switch is back.
      // The same stamp handed back (the node's words unchanged) stays.
      const stale = !made && Boolean(existing.made) && !sameStamp(input.made, existing.made);
      await repo.update(dedupeKey, patch, stale ? { remove: ["made"] } : {});
      // Construct the result in-memory — no second read for data we just wrote.
      const { made: _was, ...kept } = existing;
      return { status: "scheduled", post: { ...(stale ? kept : existing), ...patch } };
    }
    throw new SchedulePostConflictError(
      existing ? "already_publishing" : "conflict",
    );
  }
}

/** Thrown by schedulePost when a post can't be re-armed (already publishing/done). */
export class SchedulePostConflictError extends Error {
  constructor(public readonly reason: string) {
    super(reason);
    this.name = "SchedulePostConflictError";
  }
}

/**
 * Update ONLY a post's spintax template (and drop any stale render). Unlike
 * schedulePost this does NOT touch scheduledAt/status/attempts — so editing the
 * template on an overdue-but-pending post can't hit the route's must_be_future
 * guard, and editing a FAILED post doesn't silently un-fail + re-queue it.
 * Rejects a post that's already publishing/done (`already_publishing`) or absent.
 */
export async function setPostSpintax(
  ctx: TenantContext,
  workspaceId: string,
  contentPlanId: string,
  nodeId: string,
  spintaxSource: string | null,
  db?: FirestoreLike,
): Promise<{ post: ScheduledPost }> {
  const dedupeKey = scheduledPostDedupeKey(workspaceId, contentPlanId, nodeId);
  const repo = forTenant(ctx, db).scheduledPosts;
  const existing = await loadEditablePost(repo, dedupeKey);
  const patch = { spintaxSource: spintaxSource ?? null, renderedVariant: null };
  await repo.update(dedupeKey, patch);
  return { post: { ...existing, ...patch } };
}

/** getById + assert the post exists and is still editable (pending/failed, unpublished). */
async function loadEditablePost(
  repo: { getById: (id: string) => Promise<ScheduledPost | null> },
  dedupeKey: string,
): Promise<ScheduledPost> {
  const existing = await repo.getById(dedupeKey);
  if (!existing) throw new SchedulePostConflictError("post_not_found");
  if (
    existing.publishedRef ||
    (existing.status !== "pending" && existing.status !== "failed")
  ) {
    throw new SchedulePostConflictError("already_publishing");
  }
  return existing;
}

/**
 * Attach carousel slide asset refs (filenames served by the workspace asset proxy)
 * to an editable post. Same guards as setPostSpintax.
 */
export async function setPostCarousel(
  ctx: TenantContext,
  workspaceId: string,
  contentPlanId: string,
  nodeId: string,
  carouselAssetRefs: string[],
  db?: FirestoreLike,
): Promise<{ post: ScheduledPost }> {
  const dedupeKey = scheduledPostDedupeKey(workspaceId, contentPlanId, nodeId);
  const repo = forTenant(ctx, db).scheduledPosts;
  const existing = await loadEditablePost(repo, dedupeKey);
  const patch = { carouselAssetRefs };
  await repo.update(dedupeKey, patch);
  return { post: { ...existing, ...patch } };
}

/**
 * Fail-fast editability check — throws SchedulePostConflictError (post_not_found /
 * already_publishing) if the post can't be edited. Used to gate an EXPENSIVE
 * carousel build before spending image-gen calls on a post that can't be attached.
 */
export async function getEditablePost(
  ctx: TenantContext,
  workspaceId: string,
  contentPlanId: string,
  nodeId: string,
  db?: FirestoreLike,
): Promise<ScheduledPost> {
  const dedupeKey = scheduledPostDedupeKey(workspaceId, contentPlanId, nodeId);
  return loadEditablePost(forTenant(ctx, db).scheduledPosts, dedupeKey);
}

/**
 * Cancel a not-yet-published scheduled post: delete its queue doc. Returns true
 * when it's gone (deleted, or already absent — a retry after a partial cancel is
 * safe). Returns false when the worker already claimed it ("processing") or it's
 * "done" — too late to cancel.
 */
export async function cancelScheduledPost(
  ctx: TenantContext,
  workspaceId: string,
  contentPlanId: string,
  nodeId: string,
  db?: FirestoreLike,
): Promise<boolean> {
  const dedupeKey = scheduledPostDedupeKey(workspaceId, contentPlanId, nodeId);
  const repo = forTenant(ctx, db).scheduledPosts;
  const existing = await repo.getById(dedupeKey);
  if (!existing) return true; // nothing queued — already effectively cancelled
  // A post that already published (publishedRef set) can't be truly cancelled,
  // even if a later step failed it — report NOT cancellable so the caller never
  // tells the operator a live post was removed. Only a genuinely un-published
  // pending/failed post is safe to delete.
  if (
    (existing.status === "pending" || existing.status === "failed") &&
    !existing.publishedRef
  ) {
    await repo.delete(dedupeKey);
    return true;
  }
  return false; // processing / done / already-published — too late to cancel
}

/**
 * List a workspace's POSTS, earliest scheduled first. The queue also holds jobs ABOUT
 * a post (an auto-plug comment, a performance fetch) that carry the parent's
 * workspaceId and body; those are internal and never listed here, so every screen
 * that shows posts (Distribute, the workspace home, the schedule GET) shows each
 * post once and never offers Reschedule/Cancel on a follow-up job.
 */
export async function listScheduledPosts(
  ctx: TenantContext,
  workspaceId: string,
  db?: FirestoreLike,
  limit = 500,
): Promise<ScheduledPost[]> {
  const rows = await forTenant(ctx, db).scheduledPosts.find({
    where: [
      ["workspaceId", "==", workspaceId],
      ["jobKind", "==", "publish"],
    ],
    limit,
  });
  // In-memory sort (equality-only query → no composite index needed).
  return rows.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}
