import { forTenant, getTenantById, isStoppedBrand, listAllTenants } from "@/lib/tenant";
import { CountBuffer } from "@/lib/loops/count";
import { RunCache as LoopsRunCache } from "@/lib/loops/runCache";
import { ActionTally } from "@/lib/plans/meter";
import type { TenantContext, FirestoreLike } from "@/lib/tenant/types";
import type { Region, Tenant } from "@/lib/types/tenant";
import type { EmailJob, EmailJobType } from "@/lib/types/emailJob";
import type { Journey, JourneyGraph, JourneyNode } from "@/lib/types/journey";
import { takeSecondLooks } from "@/lib/domains/look";
import { sendEmail } from "@/lib/email";
import { inboxName, resolveSender } from "@/lib/email/sender";
import { countSendUnrecorded, sendMetadata, transactionalTag } from "@/lib/email/sends";
import { resolveEmailStyle, resolveTransactionalEmailStyle } from "@/lib/email/resolveEmailStyle";
import {
  unsubscribeLinks,
  journeyFooterValues,
  broadcastFooterValues,
} from "@/lib/email/footer";
import { isSuppressed } from "@/lib/email/suppression";
import { consentGate, noShadow, ShadowTally, signupGate } from "@/lib/email/consentGate";
import { isConsentCheckEnabled } from "@/lib/consent/flags";
import { stopTag } from "@/lib/consent/mailchimpStop";
import { compileBroadcast, compileJourneyEmail } from "@/lib/agents";
import { launchJourneyName } from "@/lib/insights/names";
import { linkTagging, type LinkTagging } from "@/lib/linkTags/load";
import {
  resolveMailchimpConfig,
  createCampaign,
  setCampaignContent,
  sendCampaign,
  getCampaignStatus,
  findTagSegmentId,
  ensureTagSegment,
  campaignTag,
  weeklyTag,
  syncSignupToWeekly,
} from "@/lib/mailchimp";
import { computeRanks } from "@/lib/waitlist/rank";
import { resolveCampaignLocale } from "@/lib/i18n/locale";
import {
  selectBranch,
  CONDITION_FIELD_BY_KEY,
  DEFAULT_BRANCH,
} from "@/lib/journey/conditions";
import { allocateVariant, resolveArmContent } from "@/lib/journey/allocation";
import { mailchimpConfigCode } from "@/lib/mailchimp/connectable";
import { catchUpStops } from "@/lib/consent/mailchimpCatchUp";
import { syncBroadcastStats } from "@/lib/mailchimp/reports";
import { enqueueEmailJob } from "./jobs";
import { recordEmailEvent } from "./events";
import { renderMergeVars } from "./mergeVars";
import { resolveProductName } from "@/lib/types/campaign";
import type { AudienceMode, Broadcast } from "@/lib/types/broadcast";
import { workspaceKind } from "@/lib/types/workspace";
import { newsletterLaunchIds, syncNewsletterTag } from "@/lib/newsletter/audience";
import type { ResolvedMailchimpConfig } from "@/lib/mailchimp/types";
import {
  offboardingEmail,
  defaultOffboardingSubject,
  defaultOffboardingBody,
} from "./templates";
import { processContactEnrichJob } from "@/lib/crm/enrichWorker";
import { processContactEraseJob } from "@/lib/crm/eraseWorker";
import { markInviteFailed, processInviteJob } from "@/lib/invites/send";
import { processRaiseUpdateJob } from "@/lib/raise/updates/send";
import type { EndedReason, HeldReason } from "@/lib/types/emailJob";
import { isHoldOnPauseEnabled } from "@/lib/journey/flags";
import { releaseLeftHeld } from "@/lib/journey/hold";
import { personIdForSignup } from "@/lib/ontology/personRef";
import { processPersonRepointJob } from "@/lib/ontology/repoint";

const MAX_ATTEMPTS = 3;
/** Visibility timeout: a "processing" claim older than this is reclaimable. */
export const LEASE_MS = 5 * 60_000;
/**
 * Wall-clock budget for one scheduled all-tenant drain. Cloud Scheduler's attempt
 * deadline is 120s (infra/email-worker/setup.sh), so new claims stop well before
 * it and the rest wait for the next tick. Overlapping runs are SAFE (claims are
 * transactional); the budget only keeps a run bounded.
 */
const RUN_BUDGET_MS = 90_000;

/**
 * What a stopped brand's queue still does (src/lib/brands/stop.ts): people's erase requests, made
 * before it stopped or while it is. Everything else in the queue waits for Start again.
 */
export const OWED_JOB_TYPES = ["contact_erase"] as const satisfies readonly EmailJobType[];

/** Options for one drain. */
export interface DrainOptions {
  /** Only these kinds of job: OWED_JOB_TYPES, for a stopped brand. Without it, every kind. */
  only?: readonly EmailJobType[];
  /**
   * Epoch ms after which no NEW job is claimed; the job in flight finishes. Only the scheduled
   * drain sets one. Without it (an inline drain inside a request: a broadcast send, a journey
   * activation, an invite wave) person_repoint jobs are left for the scheduled drain, since one
   * can work for a 20 second slice.
   */
  deadlineAt?: number;
}

/**
 * Outcome of processing a single job. "done" parks it as complete; "drop"
 * DELETES it so its dedupe key is freed. Journey-step job ids ARE the dedupe key
 * (`journey:{journeyId}:{nodeId}:{signupId}`) and signup ids are deterministic
 * from (campaign, email) — so a job tombstoned as "done" for a now-absent
 * recipient would permanently block re-enrollment of a deleted-then-re-added
 * contact (same email → same signup id → same key). Dropping prevents that.
 * "again" puts a job that worked a slice back in the queue at once, without spending an attempt
 * (a person repoint that saved its cursor).
 */
type JobOutcome = "done" | "drop" | "hold" | "again" | `held:${HeldReason}` | `ended:${EndedReason}`;

/** How long a held job waits before it's looked at again (e.g. invites while switched off). */
const HOLD_MS = 30 * 60_000;

/**
 * Drain due jobs from the queue. Idempotent + best-effort: a failed job retries
 * up to MAX_ATTEMPTS, then parks as "failed" (a person repoint is deleted instead,
 * for the lifecycle tick to queue again). Designed to be kicked inline after
 * enqueue (immediate sends) AND on a schedule (Cloud Scheduler) for future
 * journey steps. Safe under overlapping drains: each job is claimed in a
 * transaction, so exactly one drain processes it (see the claim below).
 */
export async function processEmailJobs(
  ctx: TenantContext,
  limit = 25,
  db?: FirestoreLike,
  opts: DrainOptions = {},
): Promise<{ processed: number; done: number; failed: number }> {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const staleBefore = new Date(nowMs - LEASE_MS).toISOString();

  // Due pending jobs, PLUS jobs whose "processing" claim has expired (a prior
  // worker crashed mid-run) so they can be reclaimed rather than stuck forever.
  const [due, stale] = opts.only ? [await jobsOfKinds(ctx, opts.only, limit, db), []] : await Promise.all([
    forTenant(ctx, db).emailJobs.find({
      where: [
        ["status", "==", "pending"],
        ["scheduledAt", "<=", now],
      ],
      orderBy: [["scheduledAt", "asc"]],
      limit,
    }),
    forTenant(ctx, db).emailJobs.find({
      where: [
        ["status", "==", "processing"],
        ["claimedAt", "<=", staleBefore],
      ],
      orderBy: [["claimedAt", "asc"]],
      limit,
    }),
  ]);
  const seen = new Set<string>();
  const jobs = [...due, ...stale].filter((j) => {
    if (seen.has(j.id)) return false;
    seen.add(j.id);
    return true;
  });

  // Rank is expensive (one ordered scan); compute once per campaign per run.
  const rankCache = new Map<string, Map<string, number>>();
  // Learning loops step 5 (4.1): the run's stamps, read once per kind, and its counts, written once at the end.
  const loops: JobLoops = { stamps: new LoopsRunCache({}), counts: new CountBuffer({ db }) };
  // AI credits: the run's company lookups, written once for the brand at the end.
  const credits = new ActionTally();
  // Consent check shadow (CONSENT_CHECK_SHADOW_ENABLED): the run's disagreements, logged once at the end.
  const consentTally = new ShadowTally();
  let processed = 0;
  let done = 0;
  let failed = 0;

  for (const candidate of jobs) {
    if (opts.deadlineAt !== undefined && Date.now() >= opts.deadlineAt) break;
    // Never inside a request: a person repoint waits for the scheduled drain (see DrainOptions).
    if (candidate.type === "person_repoint" && opts.deadlineAt === undefined) continue;
    // EXACTLY-ONCE CLAIM: the queries above only find CANDIDATES — the claim is
    // authoritative. Inside a transaction we re-read the job FRESH and move
    // due-pending / stale-processing → processing atomically. Overlapping drains
    // (the cron, an inline kick after enqueue, a manual drain) all see the
    // candidate, but only one commits; the others re-read "processing" (a fresh
    // lease) or a finished status and decline — so no email is sent twice.
    // Mirrors processScheduledPosts in src/lib/distribute/scheduler.ts.
    const job = await forTenant(ctx, db).emailJobs.claim(candidate.id, (cur) => {
      const isDue = cur.status === "pending" && cur.scheduledAt <= now;
      const isStale =
        cur.status === "processing" &&
        typeof cur.claimedAt === "string" &&
        cur.claimedAt <= staleBefore;
      if (!isDue && !isStale) return null; // fresh lease / finished / not yet due
      return {
        status: "processing" as const,
        attempts: cur.attempts + 1,
        claimedAt: new Date().toISOString(),
      };
    });
    if (!job) continue; // lost the race, or no longer eligible
    processed += 1;
    const attempts = job.attempts;
    try {
      // Exhaustive dispatch (§H5): a new EmailJobType must be handled here or the
      // `never` check below fails to compile — it can never silently fall through
      // to the journey-step handler.
      let outcome: JobOutcome = "done";
      switch (job.type) {
        case "broadcast":
          outcome = await processBroadcastJob(ctx, job, db);
          break;
        case "journey_step":
          outcome = await processJourneyStepJob(ctx, job, rankCache, db, loops, consentTally);
          break;
        case "lifecycle":
          outcome = await processLifecycleJob(ctx, job, db, consentTally);
          break;
        case "contact_enrich":
          outcome = await processContactEnrichJob(ctx, job, db, credits);
          break;
        case "contact_erase":
          outcome = await processContactEraseJob(ctx, job, db);
          break;
        case "invite":
          outcome = await processInviteJob(ctx, job, db, consentTally);
          break;
        case "person_repoint":
          outcome = await processPersonRepointJob(ctx, job, db);
          break;
        case "raise_update":
          outcome = await processRaiseUpdateJob(ctx, job, db, { consentTally });
          break;
        default: {
          const _exhaustive: never = job.type;
          throw new Error(`unknown job type: ${String(_exhaustive)}`);
        }
      }
      if (outcome === "hold") {
        // Not now (e.g. invites switched off): put it back, later, without spending
        // an attempt, so a queued invite waits rather than failing or being dropped.
        await forTenant(ctx, db).emailJobs.update(job.id, {
          status: "pending",
          scheduledAt: new Date(Date.now() + HOLD_MS).toISOString(),
          attempts: Math.max(0, attempts - 1),
          claimedAt: null,
        });
        continue;
      }
      if (outcome === "again") {
        // A slice of a long job is done and its cursor saved: back in the queue now, without
        // spending an attempt. The next drain picks it up; other jobs due first still go first.
        await forTenant(ctx, db).emailJobs.update(job.id, {
          status: "pending",
          scheduledAt: new Date().toISOString(),
          attempts: Math.max(0, attempts - 1),
          claimedAt: null,
        });
        continue;
      }
      if (outcome.startsWith("held:")) {
        // Its journey is paused (or its launch archived): park the step as "held",
        // which the worker never claims, without spending an attempt. Resuming the
        // journey releases it (lib/journey/hold.ts) with its schedule intact.
        await forTenant(ctx, db).emailJobs.update(job.id, {
          status: "held",
          heldReason: outcome.slice("held:".length) as HeldReason,
          // Since it came due: that is just now, or while the brand was stopped and no worker ran.
          heldAt: job.scheduledAt,
          attempts: Math.max(0, attempts - 1),
          claimedAt: null,
        });
        continue;
      }
      if (outcome.startsWith("ended:")) {
        // The person leaves the journey without this step (e.g. its email was
        // removed while paused). Kept as "done" so its dedupe key still blocks a
        // re-enrolment at this step.
        await forTenant(ctx, db).emailJobs.update(job.id, {
          status: "done",
          endedReason: outcome.slice("ended:".length) as EndedReason,
          processedAt: new Date().toISOString(),
          lastError: null,
        });
        done += 1;
        continue;
      }
      if (outcome === "drop") {
        // Recipient gone/unverified: DELETE the job rather than tombstone it.
        // A "done" row would keep the dedupe key forever and block a re-created
        // /re-verified contact (deterministic id) from ever re-enrolling.
        await forTenant(ctx, db).emailJobs.delete(job.id);
      } else {
        await forTenant(ctx, db).emailJobs.update(job.id, {
          status: "done",
          processedAt: new Date().toISOString(),
          lastError: null,
        });
      }
      done += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "error";
      const exhausted = attempts >= MAX_ATTEMPTS;
      if (exhausted && job.type === "person_repoint") {
        // Self correcting: its move stays pending in person_moves and the lifecycle tick queues it
        // again. Parked as failed, its key would block that for good and keep the product user id.
        await forTenant(ctx, db).emailJobs.delete(job.id);
      } else {
        await forTenant(ctx, db).emailJobs.update(job.id, {
          status: exhausted ? "failed" : "pending",
          lastError: msg,
          processedAt: exhausted ? new Date().toISOString() : null,
        });
      }
      if (exhausted && job.type === "invite") await markInviteFailed(ctx, job, msg, db);
      if (exhausted && job.type === "broadcast") {
        const bid = String(job.payload.broadcastId ?? "");
        if (bid) {
          await forTenant(ctx, db)
            .broadcasts.update(bid, { status: "failed", lastError: msg })
            .catch(() => {});
        }
      }
      failed += 1;
    }
  }
  // The scheduled run also lets go of anyone left waiting in a journey that is on.
  const { deadlineAt } = opts;
  if (deadlineAt !== undefined && !opts.only && Date.now() < deadlineAt) {
    await releaseLeftHeld(ctx, { db, goOn: () => Date.now() < deadlineAt }).catch((err) => {
      console.warn(`[delivery] tenant ${ctx.tenantId} letting go of held steps failed: ${err instanceof Error ? err.message : "error"}`);
    });
  }
  // The shadow's counts go out whatever happens to the others' writes.
  try {
    await loops.counts.flush();
    await credits.flush(ctx, { db });
  } finally {
    consentTally.flush();
  }
  return { processed, done, failed };
}

/**
 * The waiting jobs of these kinds. Equality only, so it needs no index of its own; the claim says
 * which are due, and which were left behind by a worker that stopped half way.
 */
async function jobsOfKinds(ctx: TenantContext, kinds: readonly EmailJobType[], limit: number, db?: FirestoreLike): Promise<EmailJob[]> {
  const pages = await Promise.all(
    kinds.flatMap((type) =>
      (["pending", "processing"] as const).map((status) => forTenant(ctx, db).emailJobs.find({ where: [["type", "==", type], ["status", "==", status]], limit })),
    ),
  );
  return pages.flat();
}

/** A run's stamps and counts (learning loops step 5), shared by the jobs that send email. */
interface JobLoops {
  stamps: LoopsRunCache;
  counts: CountBuffer;
  /** The brand's link tags (LINK_TAGS_ENABLED): its apps and ideas are read once a run, not once an email. */
  linkTags?: LinkTagging | null;
}

export interface TenantDrainResult {
  tenants: number;
  processed: number;
  done: number;
  failed: number;
  /** Tenants not reached because the run budget ran out (drained next tick). */
  deferred: number;
  perTenant: Array<
    | { tenantId: string; region: Region; processed: number; done: number; failed: number }
    | { tenantId: string; region: Region; error: string }
  >;
}

/**
 * Fan the delivery worker out over EVERY tenant, across all regional databases
 * (US/EU/Asia). The scheduled (Cloud Scheduler) worker calls this: a single cron
 * has no one tenant context, so it must drain each tenant's queue in turn, once it
 * has taken the second looks that are due at the brands' sending domains. One
 * tenant's failure (e.g. an unprovisioned region, or a transient read error) is
 * logged and skipped so it can never stall the others. A stopped brand sends
 * nothing: its turn does only what it still owes people (OWED_JOB_TYPES).
 */
export async function processEmailJobsForAllTenants(
  limitPerTenant = 100,
  deps: {
    listTenants?: () => Promise<Tenant[]>;
    drain?: (
      ctx: TenantContext,
      limit: number,
      opts?: DrainOptions,
    ) => Promise<{ processed: number; done: number; failed: number }>;
    /** Look again at the domains the email provider stopped calling verified. Injectable for tests. */
    secondLooks?: (tenants: readonly Tenant[], nowMs: number) => Promise<void>;
    /** Refresh broadcast open/click stats from MailChimp. Injectable for tests. */
    syncStats?: (ctx: TenantContext) => Promise<unknown>;
    /** Wall-clock budget for the whole run, in ms. Injectable for tests. */
    budgetMs?: number;
    /** Clock. Injectable for tests. */
    now?: () => number;
  } = {},
): Promise<TenantDrainResult> {
  const listTenants = deps.listTenants ?? listAllTenants;
  const drain =
    deps.drain ??
    ((c: TenantContext, limit: number, opts?: DrainOptions) =>
      processEmailJobs(c, limit, undefined, opts));
  const syncStats = deps.syncStats ?? syncBroadcastStats;
  const clock = deps.now ?? Date.now;
  const deadlineAt = clock() + (deps.budgetMs ?? RUN_BUDGET_MS);
  const tenants = await listTenants();
  // First, so what this run sends goes by their answers. A stopped brand sends nothing, so its domain waits.
  await (deps.secondLooks ?? takeSecondLooks)(tenants.filter((t) => !isStoppedBrand(t)), clock());
  let processed = 0;
  let done = 0;
  let failed = 0;
  let deferred = 0;
  const perTenant: TenantDrainResult["perTenant"] = [];
  for (const t of tenants) {
    // Out of budget: leave the remaining tenants for the next tick rather than
    // run past the scheduler's attempt deadline.
    if (clock() >= deadlineAt) {
      deferred += 1;
      continue;
    }
    const ctx: TenantContext = {
      tenantId: t.id,
      region: t.region,
      source: "system",
    };
    const stopped = isStoppedBrand(t);
    try {
      const r = await drain(ctx, limitPerTenant, stopped ? { deadlineAt, only: OWED_JOB_TYPES } : { deadlineAt });
      processed += r.processed;
      done += r.done;
      failed += r.failed;
      perTenant.push({ tenantId: t.id, region: t.region, ...r });
      // Refresh broadcast open/click stats from MailChimp (separate source from
      // the Mandrill engagement webhook). Best-effort — never let it fail the
      // run, and skip it once the budget is spent (it catches up next tick).
      if (!stopped && clock() < deadlineAt) {
        await syncStats(ctx).catch((err) => {
          const msg = err instanceof Error ? err.message : "error";
          console.warn(`[delivery] tenant ${t.id} broadcast-stats sync failed: ${msg}`);
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "error";
      console.warn(`[delivery] tenant ${t.id} (${t.region}) drain failed: ${msg}`);
      perTenant.push({ tenantId: t.id, region: t.region, error: msg });
    }
  }
  return { tenants: tenants.length, processed, done, failed, deferred, perTenant };
}

// ---- Broadcast (MailChimp Marketing campaign) -----------------------------

/** The MailChimp tag/segment a broadcast targets: the launch's weekly-newsletter
 *  segment for a "weekly" send, else its waitlist segment. */
/**
 * The order guard for broadcasts: would this send find anyone? A weekly newsletter
 * goes only to people tagged for this launch's weekly segment, which exists once
 * someone has reached the weekly step; until then the worker refuses the send. Checked
 * when a send is scheduled, so it fails now rather than silently at send time. A
 * Mailchimp outage reads as fine (the worker still refuses safely later).
 */
export async function broadcastAudienceProblem(
  ctx: TenantContext,
  b: { audienceMode?: AudienceMode | null },
  campaignId: string,
): Promise<string | null> {
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  const cfg = resolveMailchimpConfig(tenant);
  if (!cfg.ok) return mailchimpConfigCode(cfg.reason);
  try {
    const segmentId = await findTagSegmentId(cfg.config, broadcastAudienceTag(b.audienceMode, campaignId));
    return segmentId == null ? "no_audience_segment_for_launch" : null;
  } catch {
    return null;
  }
}

export function broadcastAudienceTag(
  audienceMode: AudienceMode | null | undefined,
  campaignId: string,
): string {
  return audienceMode === "weekly" ? weeklyTag(campaignId) : campaignTag(campaignId);
}

async function processBroadcastJob(
  ctx: TenantContext,
  job: EmailJob,
  db?: FirestoreLike,
): Promise<JobOutcome> {
  const broadcastId = String(job.payload.broadcastId ?? "");
  const repo = forTenant(ctx, db).broadcasts;
  const b = await repo.getById(broadcastId);
  if (!b) throw new Error("broadcast_not_found");
  if (b.status === "sent") return "done"; // idempotent re-run
  // The brand's newsletter goes to its own tag, not one launch's (Work task 57).
  if (b.audienceMode === "newsletter") return processNewsletterBroadcast(ctx, b, job, db);
  const campaign = b.campaignId ? await forTenant(ctx, db).campaigns.getById(b.campaignId) : null;
  if (!campaign) throw new Error("campaign_not_found");
  // Archived (closed) launch: don't dispatch queued broadcasts. Skip WITHOUT
  // throwing — a throw would burn retries and eventually park the job as
  // "failed"; instead the job is simply left unsent while the launch is closed
  // (pausing the journey doesn't cover broadcasts, so this is the guard for them).
  if (campaign.archivedAt) {
    // A scheduled send whose launch closed before its time would otherwise stay
    // "scheduled" with a now-past time forever (the job is consumed as "done").
    // Reconcile it to a visible, editable state. Archiving proactively cancels
    // scheduled broadcasts; this also covers one scheduled on an already-archived
    // launch, or a schedule/archive race.
    if (b.status === "scheduled") {
      await repo.update(broadcastId, {
        status: "failed",
        lastError: "launch_archived",
        scheduledAt: null,
      });
    }
    return "done";
  }

  // A read that fails throws, so the job retries: without the brand's record it would go out from the
  // shared account.
  const tenant = await getTenantById(ctx.tenantId, db);
  const cfg = resolveMailchimpConfig(tenant);
  if (!cfg.ok) throw new Error(mailchimpConfigCode(cfg.reason));
  await catchUpStops(ctx, tenant, cfg.config, { db });
  if (claimRunsOut(job)) return "again";

  // Reuse a campaign that an earlier attempt sent, or may have, instead of making
  // a second one, which is what would double-send. The id is kept BEFORE it is
  // sent, so any retry lands here with it set.
  let mcId = await earlierCampaign(cfg.config, b);
  if (!mcId) {
    // Scope recipients to THIS launch's audience: the weekly-newsletter segment
    // for a weekly send, else the whole-launch waitlist segment. Fail safe: if
    // the tag-segment doesn't exist yet (no one synced/opted in), refuse rather
    // than fall back to the whole shared audience and over-send.
    const segmentId = await findTagSegmentId(
      cfg.config,
      broadcastAudienceTag(b.audienceMode, campaign.id),
    );
    if (segmentId == null) throw new Error("no_audience_segment_for_launch");
    // With the consent check on (CONSENT_CHECK_ENABLED, decision 7): everyone the record stops
    // carries the brand's stop tag, and the broadcast goes to the launch's tag AND NOT that one. The
    // tag is made (empty) when nobody carries it yet, and a lookup that fails throws so the job
    // retries: a broadcast never goes without the exclusion while the check is on.
    const excludeSegmentId = await stopExclusion(ctx, cfg.config);
    const tags = await newsletterTags(ctx, tenant, b, db);
    const compiled = compileBroadcast(
      { subject: b.subject, body: b.body, heroImageUrl: b.heroImageUrl ?? null },
      campaign,
      broadcastFooterValues(tenant, campaign),
      resolveEmailStyle(tenant),
      tags.put,
    );
    // Tenant/campaign sender identity overrides the env defaults. NOTE: a
    // MailChimp Marketing campaign can only override the display name + reply-to;
    // the From *address/domain* is governed by the MailChimp account's own domain
    // authentication, so `sender.fromEmail` does not apply to broadcasts.
    const sender = resolveSender(tenant, campaign);
    const created = await createCampaign(cfg.config, {
      subject: compiled.subject,
      // `title` is the internal MailChimp dashboard label → keep the headline.
      title: `${campaign.waitlistName} — ${b.name}`,
      // `fromName` is the recipient-visible inbox sender → use the product name.
      fromName: sender.fromName ?? resolveProductName(campaign),
      replyTo: sender.replyTo ?? replyToAddress(),
      segmentId,
      ...(excludeSegmentId != null ? { excludeSegmentId } : {}),
    });
    if (!created.ok || !created.data?.id) {
      throw new Error(`create_campaign:${created.reason ?? "no_id"}`);
    }
    mcId = created.data.id;
    await repo.update(broadcastId, { status: "sending", mailchimpCampaignId: mcId, mailchimpAudienceId: cfg.config.audienceId, sendUnanswered: false, ...tags.record() }, tags.drop());
    const content = await setCampaignContent(cfg.config, mcId, compiled.html);
    if (!content.ok) throw new Error(`set_content:${content.reason}`);
  }

  await dispatchCampaign(ctx, cfg.config, broadcastId, mcId, db);
  return "done";
}

/** What Mailchimp says of a campaign that went out, or is on its way. */
const WENT_OUT = ["sent", "sending", "schedule"];

/** Catching up a very large brand can use most of the job's claim: send on a fresh one, so no other worker takes the job over meanwhile. */
function claimRunsOut(job: EmailJob): boolean {
  return !!job.claimedAt && Date.now() - Date.parse(job.claimedAt) > LEASE_MS / 2;
}

/**
 * The Mailchimp campaign an earlier try of this broadcast made, or null to make one. One that Mailchimp
 * still holds as a draft never went out: a fresh one has the words, the lists and the look as they are
 * now, so a send after a failure never brings back the old ones. Any other answer (sent, sending, or
 * none) keeps it, and dispatchCampaign never sends it twice. One made for an audience the brand has
 * since left is never sent either. Unless Mailchimp never answered when it was asked to send that one,
 * which may have gone out: then only a clear answer about it now lets anything happen, and otherwise
 * the send stops and says so.
 */
async function earlierCampaign(cfg: ResolvedMailchimpConfig, b: Broadcast): Promise<string | null> {
  const id = b.mailchimpCampaignId ?? null;
  if (!id) return null;
  const left = !!b.mailchimpAudienceId && b.mailchimpAudienceId !== cfg.audienceId;
  if (left && !b.sendUnanswered) return null;
  const status = await getCampaignStatus(cfg, id);
  if (status === "save") return null;
  if (!left || (status && WENT_OUT.includes(status))) return id;
  throw new Error("send_unconfirmed");
}

/**
 * With the consent check on (CONSENT_CHECK_ENABLED, decision 7): everyone the record stops carries
 * the brand's stop tag, and a broadcast goes to its audience AND NOT that one. The tag is made
 * (empty) when nobody carries it yet, and a lookup that fails throws so the job retries: a
 * broadcast never goes without the exclusion while the check is on.
 */
async function stopExclusion(ctx: TenantContext, cfg: ResolvedMailchimpConfig): Promise<number | undefined> {
  if (!isConsentCheckEnabled()) return undefined;
  const stopSegment = await ensureTagSegment(cfg, stopTag(ctx.tenantId));
  if (!stopSegment.ok || stopSegment.data == null) throw new Error(`stop_tag:${stopSegment.reason ?? "unreadable"}`);
  return stopSegment.data;
}

/**
 * What tags the links to the brand's own pages in a newsletter (LINK_TAGS_ENABLED and the brand's
 * tick), and the code to keep once it has tagged one. Off = nothing to put on. The compiler uses it
 * before the footer goes in, so Mailchimp's unsubscribe, preferences and view in browser links are
 * never touched. `drop`: a newsletter made again with no link tagged (the box unticked since the last
 * try) loses the old code, which isn't in it.
 */
async function newsletterTags(
  ctx: TenantContext,
  tenant: Tenant | null,
  b: Broadcast,
  db?: FirestoreLike,
): Promise<{ put?: (html: string) => string; record: () => Pick<Broadcast, "linkTag">; drop: () => { remove?: Array<"linkTag"> } }> {
  const tagger = await linkTagging(ctx, tenant, db)?.tagger({ kind: "newsletter", id: b.id, title: b.subject }, [b.body]);
  let used = false;
  const put = (html: string) => {
    const tagged = tagger!.html(html);
    used ||= tagged !== html;
    return tagged;
  };
  return {
    ...(tagger ? { put } : {}),
    record: () => (tagger && used ? { linkTag: tagger.code } : {}),
    drop: () => (b.linkTag && !used ? { remove: ["linkTag"] } : {}),
  };
}

/** Send a broadcast's Mailchimp campaign once, and mark it sent. */
async function dispatchCampaign(ctx: TenantContext, cfg: ResolvedMailchimpConfig, broadcastId: string, mcId: string, db?: FirestoreLike): Promise<void> {
  const repo = forTenant(ctx, db).broadcasts;
  // Don't re-dispatch a campaign MailChimp already sent (interrupted retry).
  const mcStatus = await getCampaignStatus(cfg, mcId);
  const markSent = () => repo.update(broadcastId, { status: "sent", sentAt: new Date().toISOString(), lastError: null, sendUnanswered: false });
  if (mcStatus && WENT_OUT.includes(mcStatus)) {
    await markSent();
    return;
  }

  // Noted before asking, so a worker that stops here leaves it too, and taken back only on a clear
  // no. An earlier ask with no answer stays noted, unless Mailchimp says the campaign is a draft.
  const before = mcStatus !== "save" && !!(await repo.getById(broadcastId))?.sendUnanswered;
  await repo.update(broadcastId, { sendUnanswered: true });
  const sent = await sendCampaign(cfg, mcId);
  if (!sent.ok) {
    const refused = !!sent.status && sent.status < 500;
    if (refused && !before) await repo.update(broadcastId, { sendUnanswered: false });
    throw new Error(`send:${sent.reason}`);
  }
  await markSent();
}

/**
 * An issue of the brand's newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57): the brand's
 * newsletter tag is rebuilt from the launches ticked in Settings, then the campaign goes to that tag
 * minus the stop tag, so someone on two lists gets one copy. A newsletter that is gone or archived
 * fails it without retries; nothing ticked or nobody on the lists refuses it, never a wider send.
 */
async function processNewsletterBroadcast(ctx: TenantContext, b: Broadcast, job: EmailJob, db?: FirestoreLike): Promise<JobOutcome> {
  const repo = forTenant(ctx, db).broadcasts;
  const ws = b.newsletterId ? await forTenant(ctx, db).workspaces.getById(b.newsletterId) : null;
  if (!ws || ws.archivedAt || workspaceKind(ws) !== "newsletter") {
    await repo.update(b.id, { status: "failed", lastError: "newsletter_missing", scheduledAt: null });
    return "done";
  }
  // Throws like a launch's: never the shared account because the brand's record couldn't be read.
  const tenant = await getTenantById(ctx.tenantId, db);
  const cfg = resolveMailchimpConfig(tenant);
  if (!cfg.ok) throw new Error(mailchimpConfigCode(cfg.reason));
  await catchUpStops(ctx, tenant, cfg.config, { db });
  if (claimRunsOut(job)) return "again";

  let mcId = await earlierCampaign(cfg.config, b);
  if (!mcId) {
    const lists = await newsletterLaunchIds(ctx, ws, db);
    const audience = await syncNewsletterTag(cfg.config, ctx.tenantId, lists);
    if (!audience.ok) throw new Error(audience.reason === "unreadable" ? "newsletter_audience:unreadable" : `newsletter_${audience.reason}`);
    const excludeSegmentId = await stopExclusion(ctx, cfg.config);
    const tags = await newsletterTags(ctx, tenant, b, db);
    const compiled = compileBroadcast(
      { subject: b.subject, body: b.body, heroImageUrl: b.heroImageUrl ?? null },
      { waitlistName: ws.name, productName: ws.name },
      broadcastFooterValues(tenant, null),
      resolveEmailStyle(tenant),
      tags.put,
    );
    const sender = resolveSender(tenant, null);
    const created = await createCampaign(cfg.config, {
      subject: compiled.subject,
      title: `${ws.name}: ${b.name}`,
      fromName: sender.fromName ?? (tenant?.tenantName || ws.name),
      replyTo: sender.replyTo ?? replyToAddress(),
      segmentId: audience.segmentId,
      ...(excludeSegmentId != null ? { excludeSegmentId } : {}),
    });
    if (!created.ok || !created.data?.id) throw new Error(`create_campaign:${created.reason ?? "no_id"}`);
    mcId = created.data.id;
    await repo.update(b.id, { status: "sending", mailchimpCampaignId: mcId, mailchimpAudienceId: cfg.config.audienceId, sendUnanswered: false, campaignIds: lists, ...tags.record() }, tags.drop());
    const content = await setCampaignContent(cfg.config, mcId, compiled.html);
    if (!content.ok) throw new Error(`set_content:${content.reason}`);
  }
  await dispatchCampaign(ctx, cfg.config, b.id, mcId, db);
  return "done";
}

// ---- Journey step (per-recipient, Mandrill) -------------------------------

/**
 * Transactional lifecycle email (currently: offboarding). Best-effort by design —
 * a missing recipient/campaign, a disabled toggle, a recipient who is no longer
 * offboarded or a suppressed address
 * resolves to "done" (no retry, no resend). Enqueued from the admin
 * offboard action; idempotent via the dedupeKey (`offboard:{signupId}`) and the
 * `emailSentAt` guard so a post-send failure retry never double-sends.
 */
async function processLifecycleJob(
  ctx: TenantContext,
  job: EmailJob,
  db?: FirestoreLike,
  consentTally?: ShadowTally,
): Promise<JobOutcome> {
  if (job.emailSentAt) return "done"; // already dispatched on a prior attempt

  const signupId = String(job.payload.signupId ?? "");
  const signup = await forTenant(ctx, db).signups.getById(signupId);
  // Only send if they are still offboarded, VERIFIED, and have an email. Consent:
  // no outbound to a contact below verified_active (see contact.ts §H2) — so a
  // never-verified (unconfirmed-email) signup gets no offboarding email, exactly
  // like the journey handler's verified_active guard. A re-activated/deleted
  // recipient also no-ops (the lifecycle event no longer holds).
  if (!signup || signup.status !== "offboarded" || !signup.verified || !signup.email) {
    return "done";
  }
  const campaign = await forTenant(ctx, db).campaigns.getById(signup.campaignId);
  if (!campaign?.offboardingEmail?.enabled) return "done"; // toggle off → no-op

  // An unsubscribed, bounced or complaining address gets no offboarding email, as journey emails
  // skip it. With the consent check on, today's check stays as it is, and a bounce or a spam
  // report stops it too; the job keeps why. Asked only when an email would go.
  const address = signup.email;
  const consent = await consentGate(
    ctx,
    "offboarding",
    { email: address, purpose: "transactional" },
    async () => !(await isSuppressed(ctx, address, db)),
    { db, tally: consentTally, keepToday: "unsubscribed" },
  );
  if (!consent.ok) {
    if (consent.by === "record") await forTenant(ctx, db).emailJobs.update(job.id, { consentSkip: consent.why ?? "never_agreed" });
    return "done";
  }

  const offb = campaign.offboardingEmail;
  const mergeCtx = { signup, campaign };
  const tenant = await getTenantById(ctx.tenantId).catch(() => null);
  // Render the default copy in the language the recipient signed up in (admin-
  // authored subject/body override, and are already in their chosen language);
  // falls back to the launch then tenant default.
  const locale = signup.locale ?? resolveCampaignLocale(campaign, tenant);
  // Strip CRLF from the subject so a merge-token value (e.g. a crafted firstName)
  // can't smuggle extra email headers. The body is fine — it's HTML-escaped and
  // newlines become <br>.
  const subject = renderMergeVars(offb.subject?.trim() || defaultOffboardingSubject(locale), mergeCtx)
    .replace(/[\r\n]+/g, " ")
    .trim();
  const body = renderMergeVars(offb.body?.trim() || defaultOffboardingBody(locale), mergeCtx);

  // The Email style's colour header and card; the same subject, body and text. A styled render that throws sends today's plain email instead.
  const email = { to: signup.email, subject, body, locale };
  let message = offboardingEmail(email);
  try {
    const style = resolveTransactionalEmailStyle(tenant);
    if (style) message = offboardingEmail({ ...email, style });
  } catch (err) {
    console.warn(`[delivery] styled offboarding email failed for tenant=${ctx.tenantId} job=${job.id}, sending it plain:`, err);
  }

  const sender = resolveSender(tenant, campaign);
  const res = await sendEmail({
    ...message,
    fromEmail: sender.fromEmail,
    fromName: inboxName(tenant, sender),
    replyTo: sender.replyTo,
    ...transactionalTag(ctx.tenantId),
  });
  // "log" provider (dev/tests) counts as success, like the journey send. An
  // AMBIGUOUS result may have gone out, so it is treated as sent — never retried.
  if (!res.sent && res.provider !== "log" && !res.ambiguous) {
    throw new Error(`send:${res.reason ?? "failed"}`);
  }
  await forTenant(ctx, db).emailJobs.update(job.id, {
    emailSentAt: new Date().toISOString(),
    mandrillMessageId: res.id ?? null,
    ...ambiguityNote(ctx, job, res),
  });
  return "done";
}

/**
 * For an AMBIGUOUS send (timeout, dropped connection, unreadable response), the
 * job field that records it, plus a warning log. The caller then treats the email
 * as sent: at-most-once beats a duplicate email in someone's inbox.
 */
function ambiguityNote(
  ctx: TenantContext,
  job: EmailJob,
  res: { ambiguous?: boolean; reason?: string },
): { sendAmbiguous?: string } {
  if (!res.ambiguous) return {};
  const reason = res.reason ?? "unknown";
  console.warn(
    `[delivery] ambiguous send treated as sent (never retried): tenant=${ctx.tenantId} job=${job.id} reason=${reason}`,
  );
  return { sendAmbiguous: reason };
}

async function processJourneyStepJob(
  ctx: TenantContext,
  job: EmailJob,
  rankCache: Map<string, Map<string, number>>,
  db: FirestoreLike | undefined,
  loops: JobLoops,
  consentTally?: ShadowTally,
): Promise<JobOutcome> {
  const journeyId = String(job.payload.journeyId ?? "");
  const nodeId = String(job.payload.nodeId ?? "");
  const signupId = String(job.payload.signupId ?? "");

  const journey = await forTenant(ctx, db).journeys.getById(journeyId);
  if (!journey) throw new Error("journey_not_found");
  // Engine move D1: with WAITLIST_JOURNEY_HOLD_ON_PAUSE on, a paused/draft journey
  // (or an archived launch, below) HOLDS the step instead of ending the person's
  // sequence. Off = the original behaviour: the step is marked done, nothing more, unless the
  // journey was paused as its stopped brand was started again, which keeps everyone's place.
  const holdOnPause = isHoldOnPauseEnabled() || journey.keepsPlaces === true;
  if (!holdOnPause && journey.status !== "active") return "done"; // paused/draft → stop the chain

  const node = journey.graph.nodes.find((n) => n.id === nodeId);
  if (
    !node ||
    (node.type !== "email" && node.type !== "condition" && node.type !== "exit")
  ) {
    // Its step was removed (e.g. edited while paused): the person leaves the
    // journey rather than failing three times and being stranded.
    if (holdOnPause) return "ended:step_removed";
    throw new Error("journey_node_not_found");
  }

  const signup = await forTenant(ctx, db).signups.getById(signupId);
  // Recipient gone/unverified → drop the job (delete it) so its dedupe key is
  // freed. Don't fail (no retry) and don't tombstone as "done" (that would block
  // a re-created/re-verified contact with the same deterministic id from ever
  // re-enrolling — the exact bug this guards against).
  if (!signup || signup.status !== "verified_active" || !signup.email) return "drop";

  // Tenant-wide unsubscribe / spam / hard-bounce opt-out: stop the chain here for
  // any suppressed address (the footer's Unsubscribe writes to this store). Drop
  // (free the dedupe key) rather than tombstone, matching the guards above.
  const to = signup.email;
  const consent = await signupGate(
    ctx,
    "legacy_journey",
    { ...signup, email: to },
    () => forTenant(ctx, db).campaigns.getById(journey.campaignId),
    async () => !(await isSuppressed(ctx, to, db)),
    // Shadow counts only steps that send: a condition or an exit is asked as today.
    { db, tally: consentTally, heldSince: job.consentHeldSince ?? null, ...(node.type === "email" ? {} : noShadow()) },
  );
  if (!consent.ok) {
    if (consent.by === "today") return "drop";
    // A confirmed sign-up the record says nothing about: written again from the sign-up, and if
    // it still says nothing, tried again later, for up to 7 days from the first hold (kept on the
    // job, set once). After that it ends below like any other consent skip.
    if (consent.hold) {
      if (consent.heldSince !== (job.consentHeldSince ?? null)) await forTenant(ctx, db).emailJobs.update(job.id, { consentHeldSince: consent.heldSince });
      return "hold";
    }
    // The consent record said no (CONSENT_CHECK_ENABLED): the person leaves the journey here and the
    // job keeps why, instead of being deleted without a trace.
    await forTenant(ctx, db).emailJobs.update(job.id, { consentSkip: consent.why ?? "never_agreed" });
    return "ended:consent";
  }

  // One engine per person (engine move): someone the lifecycle engine now emails
  // leaves this journey rather than getting both engines' emails.
  if (signup.journeyEngine === "lifecycle") return "ended:other_engine";

  const campaign = await forTenant(ctx, db).campaigns.getById(journey.campaignId);
  if (!campaign) throw new Error("campaign_not_found");
  if (holdOnPause) {
    // Gone, unverified and unsubscribed people were dropped above; everyone else
    // waits while the launch is archived or the journey isn't live.
    if (campaign.archivedAt) return "held:launch_archived";
    if (journey.status !== "active") return journey.status === "draft" ? "held:journey_draft" : "held:journey_paused";
  }
  // Belt-and-braces: archiving a launch pauses its journey (which already stops
  // the chain above via the status guard), but if a journey is somehow active on
  // an archived launch, halt the step here too.
  if (campaign.archivedAt) return "done";

  // Exit node: a terminal. A "weekly" exit subscribes the recipient to the
  // launch's weekly-newsletter audience (best-effort, idempotent); every other
  // exit just ends the chain. No next step is ever enqueued from here. Placed
  // after the archived guard so a closed launch accrues no weekly subscribers.
  if (node.type === "exit") {
    if (node.data.exitTargetKind === "weekly") {
      await syncSignupToWeekly(ctx, campaign, signup);
    }
    return "done";
  }

  // Rank is needed by email merge-vars AND rank-based conditions; cache per run.
  let ranks = rankCache.get(journey.campaignId);
  if (!ranks) {
    ranks = await computeRanks(ctx, journey.campaignId, db);
    rankCache.set(journey.campaignId, ranks);
  }
  const rank = ranks.get(signup.id);

  // Condition node: evaluate live data, route down the matching branch. Nothing
  // is sent — the condition's job already absorbed any preceding wait, so it
  // fires (and reads fresh data) at exactly the right time.
  if (node.type === "condition") {
    const handle = selectBranch(node.data.branches, { signup, campaign, rank });
    const next = resolveNextStep(journey.graph, nodeId, handle);
    if (next) await enqueueNext(ctx, journey, next, signupId, db);
    return "done";
  }

  // (Tests inject one fake database for everything; production passes none.)
  const tenant = await getTenantById(ctx.tenantId, db).catch(() => null);
  const sender = resolveSender(tenant, campaign);

  // Which A/B arm this recipient gets ("control" or a variant id). Deterministic
  // per (node, recipient) so a retry re-derives the same arm — and the dedupe key
  // is unchanged, preserving idempotency. No test configured → always "control".
  const variantId = allocateVariant(node.id, signup.id, node.data.abTest).variantId;
  const arm = resolveArmContent(node, variantId);
  // Mandatory footer: a signed, per-recipient unsubscribe page URL (footer link)
  // + the one-click API URL (List-Unsubscribe header) + brand + Privacy Policy.
  const unsub = unsubscribeLinks({
    tenantId: ctx.tenantId,
    campaignId: journey.campaignId,
    signupId: signup.id,
    email: signup.email,
  });
  const footer = journeyFooterValues({ tenant, campaign, unsubscribeUrl: unsub.pageUrl });
  // The brand's own links, tagged with this journey and step (LINK_TAGS_ENABLED and its tick),
  // before the footer goes in and before the person's own values do.
  loops.linkTags ??= linkTagging(ctx, tenant, db);
  const tagger = await loops.linkTags?.tagger({ kind: "journey", id: journey.id, step: node.id, title: launchJourneyName(campaign.waitlistName) }, [arm.body]);
  const compiled = compileJourneyEmail(tagger ? { ...arm, body: tagger.body(arm.body) } : arm, { signup, campaign, rank, footer }, resolveEmailStyle(tenant));

  // Send once per job: if a prior attempt already dispatched (then failed during
  // the next-step enqueue), don't re-send — just continue to scheduling.
  if (!job.emailSentAt) {
    // The person, on the send record and the send row (ONTOLOGY_PERSON_IDS_ENABLED); never in the metadata.
    const personId = personIdForSignup(ctx.tenantId, signup);
    // What made the email (LOOPS_ENABLED, learning loops step 5): when the step went is the
    // journey's, sent by YouGrow; its words are a person's or Vizzy's draft. Read once per run.
    const made = await loops.stamps.stamp(ctx, "send_time");
    const sent = await sendMetadata(
      ctx,
      {
        tenantId: ctx.tenantId,
        campaignId: journey.campaignId,
        journeyId: journey.id,
        nodeId: node.id,
        signupId: signup.id,
        variantId,
      },
      "waitlist",
      { db, personId, made },
    );
    const res = await sendEmail({
      to: signup.email,
      subject: compiled.subject,
      html: compiled.html,
      text: compiled.text,
      fromEmail: sender.fromEmail,
      fromName: inboxName(tenant, sender),
      replyTo: sender.replyTo,
      // One-click unsubscribe (RFC 8058) — the inbox "Unsubscribe" button posts
      // to our API route. Only set when we minted a real URL (else omit, don't break).
      ...(unsub.apiUrl ? { listUnsubscribe: { url: unsub.apiUrl, oneClick: true } } : {}),
      track: { opens: true, clicks: true },
      // Echoed back verbatim on Mandrill open/click webhooks — attributes the
      // event to this step + recipient + A/B arm with no database lookup.
      // With EMAIL_SEND_RECORDS_ENABLED, a send record and a short {t, s} instead (Mandrill drops metadata over 250 bytes).
      metadata: sent.metadata,
      tags: ["journey", `node-${node.id}`],
    });
    // "log" provider (dev, no key) counts as success so the chain still advances.
    // An AMBIGUOUS result may have gone out, so it is treated as sent too — a
    // retry could put a second copy in the recipient's inbox.
    if (!res.sent && res.provider !== "log" && !res.ambiguous) {
      throw new Error(`send:${res.reason ?? "failed"}`);
    }
    await forTenant(ctx, db).emailJobs.update(job.id, {
      emailSentAt: new Date().toISOString(),
      mandrillMessageId: res.id ?? null,
      variantId,
      ...ambiguityNote(ctx, job, res),
    });
    loops.counts.made(ctx, "send_time", made, { type: "email_send" });
    // Beside made, once the email went: a stamp its send record doesn't keep (4.2 row 4).
    if (sent.unrecorded) await countSendUnrecorded(ctx, made, "send_time", { counts: loops.counts }, sent.unrecorded);
    // Record the send as an engagement event ourselves rather than depend on
    // Mandrill's "Message is sent" webhook for the denominator — open/click rates
    // are computed over delivered, and "enrolled"/"sent" counts come from these
    // `send` rows. Idempotent (same dedupe id) so it collapses with a webhook
    // "send" if that event is also enabled; best-effort so a failure here can
    // never re-send the email (the emailSentAt guard above already committed).
    await recordEmailEvent(
      ctx,
      {
        campaignId: journey.campaignId,
        journeyId: journey.id,
        nodeId: node.id,
        signupId: signup.id,
        variantId,
        type: "send",
        ts: new Date().toISOString(),
        mandrillMessageId: res.id ?? null,
        personId,
      },
      db,
    ).catch(() => {});
  }

  // Schedule the next step (walking through any wait nodes).
  const next = resolveNextStep(journey.graph, nodeId);
  if (next) await enqueueNext(ctx, journey, next, signupId, db);
  return "done";
}

/** Enqueue the next journey step for a recipient. Idempotent per (node, recipient). */
async function enqueueNext(
  ctx: TenantContext,
  journey: Journey,
  next: { nodeId: string; delayHours: number },
  signupId: string,
  db?: FirestoreLike,
): Promise<void> {
  const when = new Date(Date.now() + next.delayHours * 3600_000).toISOString();
  await enqueueEmailJob(
    ctx,
    {
      type: "journey_step",
      campaignId: journey.campaignId,
      dedupeKey: `journey:${journey.id}:${next.nodeId}:${signupId}`,
      payload: { journeyId: journey.id, nodeId: next.nodeId, signupId },
      scheduledAt: when,
    },
    db,
  );
}

// ---- Orchestration helpers ------------------------------------------------

/**
 * Enqueue (and let the worker send) a broadcast. Idempotent per broadcast id.
 * `scheduledAt` (ISO) defers delivery: the worker only picks the job up once
 * `scheduledAt <= now`, so passing a future time queues a scheduled send;
 * omitting it sends as soon as the worker next runs.
 */
export async function enqueueBroadcast(
  ctx: TenantContext,
  broadcastId: string,
  campaignId: string,
  scheduledAt?: string,
  db?: FirestoreLike,
): Promise<"enqueued" | "duplicate"> {
  const dedupeKey = `broadcast:${broadcastId}`;
  const when = scheduledAt ?? new Date().toISOString();
  const r = await enqueueEmailJob(
    ctx,
    {
      type: "broadcast",
      campaignId,
      dedupeKey,
      payload: { broadcastId },
      scheduledAt: when,
    },
    db,
  );
  if (r === "duplicate") {
    // Re-arm an existing entry to `when`. A still-"pending" job is a prior
    // schedule being re-timed (re-schedule, or "send now" collapsing it to now);
    // a "failed" job is a prior send the operator is retrying — the atomic create
    // alone would silently no-op either. An in-flight ("processing") or completed
    // ("done") job is left untouched so a send already under way can't be re-armed.
    const existing = await forTenant(ctx, db).emailJobs.getById(dedupeKey);
    if (existing && (existing.status === "pending" || existing.status === "failed")) {
      await forTenant(ctx, db).emailJobs.update(dedupeKey, {
        status: "pending",
        attempts: 0,
        scheduledAt: when,
        claimedAt: null,
        lastError: null,
      });
      return "enqueued";
    }
  }
  return r;
}

/**
 * Cancel a not-yet-sent scheduled broadcast: delete its queued job so it never
 * fires. Returns true when the job is gone (deleted, or already absent — so a
 * retry after a partial cancel is safe). Returns false when the job has already
 * been claimed by the worker ("processing") or completed — too late to cancel.
 */
export async function cancelScheduledBroadcast(
  ctx: TenantContext,
  broadcastId: string,
  db?: FirestoreLike,
): Promise<boolean> {
  const dedupeKey = `broadcast:${broadcastId}`;
  const existing = await forTenant(ctx, db).emailJobs.getById(dedupeKey);
  if (!existing) return true; // nothing queued — already effectively canceled
  if (existing.status === "pending" || existing.status === "failed") {
    await forTenant(ctx, db).emailJobs.delete(dedupeKey);
    return true;
  }
  return false; // "processing" / "done" — the send is already under way or done
}

/**
 * Activate a journey: enqueue the first email step for every current verified
 * subscriber. Idempotent per (journey, node, recipient) via the dedupe key.
 */
export async function activateJourney(
  ctx: TenantContext,
  journey: Journey,
  db?: FirestoreLike,
): Promise<{ enqueued: number }> {
  const first = firstStep(journey);
  if (!first) return { enqueued: 0 };

  const repo = forTenant(ctx, db);
  const subs = await repo.signups.find({
    where: [
      ["campaignId", "==", journey.campaignId],
      ["status", "==", "verified_active"],
    ],
  });

  let enqueued = 0;
  for (const s of subs) {
    if (!s.email) continue;
    // Someone the lifecycle engine emails never gets the original engine's journey.
    if (s.journeyEngine === "lifecycle") continue;
    const when = new Date(Date.now() + first.delayHours * 3600_000).toISOString();
    const r = await enqueueEmailJob(
      ctx,
      {
        type: "journey_step",
        campaignId: journey.campaignId,
        dedupeKey: `journey:${journey.id}:${first.nodeId}:${s.id}`,
        payload: { journeyId: journey.id, nodeId: first.nodeId, signupId: s.id },
        scheduledAt: when,
      },
      db,
    );
    if (r === "enqueued") {
      enqueued += 1;
      await stampJourneyEngine(ctx, s.id, db);
    }
  }
  return { enqueued };
}

/**
 * Record, once, that the original engine emails this person (engine move D1), so
 * the lifecycle engine never enrols them too. Transactional; never overwrites.
 */
export async function stampJourneyEngine(ctx: TenantContext, signupId: string, db?: FirestoreLike): Promise<void> {
  await forTenant(ctx, db)
    .signups.claim(signupId, (cur) => (cur.journeyEngine ? null : { journeyEngine: "legacy" as const }))
    .catch((err) => console.warn(`[journey] engine stamp failed for ${ctx.tenantId}/${signupId}:`, err));
}

/**
 * The journey's first reachable step (an email or a condition), plus the delay
 * summed from any wait nodes between the entry and it. Shared by activation
 * (enrol the existing audience) and per-signup enrolment (enrol a late joiner),
 * so both compute the entry identically. Null when the graph has no entry or the
 * entry leads nowhere.
 */
function firstStep(
  journey: Journey,
): { nodeId: string; delayHours: number } | null {
  const entry = findEntryNode(journey.graph);
  if (!entry) return null;
  // Entry may BE (or lead to) an email or a condition node.
  return entry.type === "email" || entry.type === "condition"
    ? { nodeId: entry.id, delayHours: 0 }
    : resolveNextStep(journey.graph, entry.id);
}

/**
 * Enrol a single (newly verified) signup into the campaign's journey when one is
 * active — enqueue its first step. Idempotent per (journey, node, recipient) via
 * the same dedupe key activation uses, so it's safe even if activation already
 * enrolled them. Called best-effort from the signup/verify paths so late joiners
 * (anyone who verifies AFTER activation) still enter the sequence; the scheduled
 * worker then drains the step. A missing/inactive/empty journey just "skips".
 */
export async function enrollSignupInActiveJourney(
  ctx: TenantContext,
  campaignId: string,
  signup: { id: string; email?: string | null },
  db?: FirestoreLike,
): Promise<"enqueued" | "skipped"> {
  if (!signup.email) return "skipped";
  const journey = await forTenant(ctx, db).journeys.getById(
    `journey_${campaignId}`,
  );
  // A paused journey still takes new signups when holds are on (engine move D1):
  // their welcome waits and goes out when the journey is turned back on.
  const takesSignups =
    journey?.status === "active" || (journey?.status === "paused" && isHoldOnPauseEnabled());
  if (!journey || !takesSignups) return "skipped";
  const first = firstStep(journey);
  if (!first) return "skipped";
  const when = new Date(Date.now() + first.delayHours * 3600_000).toISOString();
  const r = await enqueueEmailJob(
    ctx,
    {
      type: "journey_step",
      campaignId,
      dedupeKey: `journey:${journey.id}:${first.nodeId}:${signup.id}`,
      payload: { journeyId: journey.id, nodeId: first.nodeId, signupId: signup.id },
      scheduledAt: when,
    },
    db,
  );
  return r === "enqueued" ? "enqueued" : "skipped";
}

export type JourneyValidation = { ok: true } | { ok: false; reason: string };

/**
 * Structural pre-flight for activation. Without it, activating an empty or
 * half-wired graph returns HTTP 200 yet enqueues nobody and silently sends
 * nothing. Requires: an entry node, that leads to a sendable step, with at least
 * one email node carrying real subject + body content.
 */
export function validateJourneyGraph(graph: JourneyGraph): JourneyValidation {
  const entry = findEntryNode(graph);
  if (!entry) return { ok: false, reason: "no_entry_node" };
  const first =
    entry.type === "email" || entry.type === "condition"
      ? entry.id
      : resolveNextStep(graph, entry.id)?.nodeId;
  if (!first) return { ok: false, reason: "entry_leads_nowhere" };
  const emails = graph.nodes.filter((n) => n.type === "email");
  if (emails.length === 0) return { ok: false, reason: "no_email_node" };
  const hasContent = emails.some(
    (n) => (n.data.subject ?? "").trim() && (n.data.body ?? "").trim(),
  );
  if (!hasContent) return { ok: false, reason: "email_missing_content" };

  // Every condition node must route ALL recipients somewhere, and reference only
  // real catalog fields. Otherwise a recipient who matches no branch — or whose
  // rule names an unknown field that always evaluates false — falls to the
  // implicit "default" handle; with no "default" edge wired, resolveNextStep
  // returns null and the journey SILENTLY dead-ends. This is the guardrail for
  // that bug: block activation of a bad-field or half-wired condition graph.
  for (const node of graph.nodes) {
    if (node.type !== "condition") continue;
    const branches = node.data.branches ?? [];
    for (const b of branches) {
      const rules = b.conditions ?? (b.condition ? [b.condition] : []);
      for (const r of rules) {
        if (!CONDITION_FIELD_BY_KEY.has(r.field)) {
          return {
            ok: false,
            reason: `condition_unknown_field:${node.id}:${r.field}`,
          };
        }
      }
    }
    // Coverage: either a wired "default" else-edge, or an edge for every branch.
    const handles = new Set(
      graph.edges
        .filter((e) => e.source === node.id)
        .map((e) => e.sourceHandle ?? null),
    );
    const allBranchesWired = branches.every((b) => handles.has(b.id));
    if (!handles.has(DEFAULT_BRANCH) && !allBranchesWired) {
      return { ok: false, reason: `condition_missing_default_edge:${node.id}` };
    }
  }

  return { ok: true };
}

/** Entry = the trigger node, else the first node with no incoming edge. */
function findEntryNode(graph: JourneyGraph): JourneyNode | null {
  const trigger = graph.nodes.find((n) => n.type === "trigger");
  if (trigger) return trigger;
  const hasIncoming = new Set(graph.edges.map((e) => e.target));
  return graph.nodes.find((n) => !hasIncoming.has(n.id)) ?? null;
}

export type NextStepType = "email" | "condition" | "exit";

/**
 * From a node, follow outgoing edges through any wait nodes (summing their
 * hours) until the next email OR condition node. When leaving a condition node,
 * pass its chosen `branchHandle` to take the matching branch edge; otherwise the
 * single outgoing edge is followed. Returns null at a dead end (incl. an
 * unconnected branch). A "weekly" `exit` is surfaced as a terminal step (so the
 * worker lands on it and runs the opt-in side-effect); every other exit ends the
 * chain by returning null. Guards against cycles.
 */
export function resolveNextStep(
  graph: JourneyGraph,
  fromNodeId: string,
  branchHandle?: string,
): { nodeId: string; delayHours: number; type: NextStepType } | null {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const pick = (id: string, handle?: string) => {
    const outs = graph.edges.filter((e) => e.source === id);
    return handle
      ? outs.find((e) => (e.sourceHandle ?? null) === handle)
      : outs[0];
  };

  let current = fromNodeId;
  let delayHours = 0;
  let handle = branchHandle; // branch-directed only on the first hop
  const seen = new Set<string>([fromNodeId]);

  for (let i = 0; i <= graph.nodes.length; i += 1) {
    const nextId = pick(current, handle)?.target;
    handle = undefined;
    if (!nextId || seen.has(nextId)) return null;
    seen.add(nextId);
    const node = byId.get(nextId);
    if (!node) return null;
    // An `exit` node is an explicit terminal. A "weekly" exit is SURFACED as a
    // step so the worker lands on it and runs the weekly opt-in side-effect;
    // every other exit (a plain end-of-journey, or the authoring-only "sequence"
    // handoff) ends the chain by returning null. BEFORE the wait/email checks.
    if (node.type === "exit")
      return node.data.exitTargetKind === "weekly"
        ? { nodeId: nextId, delayHours, type: "exit" }
        : null;
    if (node.type === "email") return { nodeId: nextId, delayHours, type: "email" };
    if (node.type === "condition")
      return { nodeId: nextId, delayHours, type: "condition" };
    if (node.type === "wait") delayHours += node.data.waitHours ?? 0;
    current = nextId;
  }
  return null;
}

/**
 * The broadcast reply-to when neither the tenant nor the launch sets one:
 * EMAIL_REPLY_TO, else the address in EMAIL_FROM. MailChimp requires one, so a
 * deployment with neither fails the send with a reason instead of guessing.
 */
function replyToAddress(): string {
  const raw = (process.env.EMAIL_REPLY_TO || process.env.EMAIL_FROM || "").trim();
  const m = raw.match(/<([^>]+)>/);
  const address = (m ? m[1]! : raw).trim();
  if (!address) throw new Error("no_reply_to: set EMAIL_REPLY_TO or EMAIL_FROM");
  return address;
}
