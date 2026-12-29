import { LEASE_MS } from "@/lib/email/delivery";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { EmailJob } from "@/lib/types/emailJob";
import type { Journey } from "@/lib/types/journey";

/**
 * Held waitlist journey steps (engine move D1). While a journey is paused or its
 * launch archived, the worker parks each person's due step as "held" instead of
 * ending their sequence (see processJourneyStepJob). Turning the journey back on
 * releases them here.
 */

/**
 * People held longer than this leave the journey on resume rather than get
 * months-old emails (owner decision, 24 Sept 2026).
 */
export const HOLD_MAX_AGE_DAYS = 90;
/**
 * Released steps go out at most this many per worker tick (the email cron runs
 * every 2 minutes and drains 100 per tenant), so a big resume can't crowd out
 * the tenant's broadcasts and invites.
 */
export const RELEASE_PER_TICK = 100;
const TICK_MS = 2 * 60_000;
const DAY = 86_400_000;
/** Steps held at a time as a running journey is paused. */
const HOLD_AT_ONCE = 25;

export interface ReleaseSummary {
  /** Back in the queue; each gets their next email. */
  released: number;
  /** Held longer than HOLD_MAX_AGE_DAYS: left the journey. */
  expired: number;
  /** Their step was removed while paused: left the journey. */
  stepRemoved: number;
}

/** A step nobody is on: waiting its turn, or left behind by a worker that died. */
const waitsSince = (now: number) => {
  const staleBefore = new Date(now - LEASE_MS).toISOString();
  return (j: Pick<EmailJob, "status" | "claimedAt">) =>
    j.status === "pending" || (j.status === "processing" && typeof j.claimedAt === "string" && j.claimedAt <= staleBefore);
};

/** A journey's steps that wait and that `also` picks, each changed as `claim` says. Says how many were. */
async function changeWaiting(
  ctx: TenantContext,
  journey: Pick<Journey, "id" | "campaignId">,
  opts: { now: number; db?: FirestoreLike; also?: (j: Pick<EmailJob, "scheduledAt">) => boolean },
  claim: (cur: EmailJob) => Partial<EmailJob>,
): Promise<number> {
  const repo = forTenant(ctx, opts.db);
  const waits = waitsSince(opts.now);
  const picked = (j: Pick<EmailJob, "status" | "claimedAt" | "scheduledAt">) => waits(j) && (opts.also?.(j) ?? true);
  let changed = 0;
  for (const status of ["pending", "processing"] as const) {
    const steps = (
      await repo.emailJobs.findFields(["type", "status", "claimedAt", "scheduledAt", "payload"], {
        where: [
          ["campaignId", "==", journey.campaignId],
          ["status", "==", status],
        ],
      })
    ).filter((j) => j.type === "journey_step" && String(j.payload?.journeyId ?? "") === journey.id && picked(j));
    for (let i = 0; i < steps.length; i += HOLD_AT_ONCE) {
      const done = await Promise.all(steps.slice(i, i + HOLD_AT_ONCE).map((j) => repo.emailJobs.claim(j.id, (cur) => (picked(cur) ? claim(cur) : null))));
      changed += done.filter(Boolean).length;
    }
  }
  return changed;
}

/**
 * Before a paused journey is turned on: the people whose next step came due longer ago than
 * HOLD_MAX_AGE_DAYS leave it. A worker holds a step as it comes due, but none ran while the brand was
 * stopped, and one that isn't held yet would go out the moment the journey is on. Says how many.
 */
export function endLongOverdueSteps(ctx: TenantContext, journey: Pick<Journey, "id" | "campaignId">, opts: { now?: number; db?: FirestoreLike } = {}): Promise<number> {
  const now = opts.now ?? Date.now();
  return changeWaiting(ctx, journey, { now, db: opts.db, also: (j) => now - Date.parse(j.scheduledAt) > HOLD_MAX_AGE_DAYS * DAY }, () => ({
    status: "done",
    endedReason: "hold_expired",
    processedAt: new Date(now).toISOString(),
    claimedAt: null,
  }));
}

/**
 * Release a journey's held steps. Idempotent: a second run finds nothing held, and two at once never
 * put back a step that has gone on since. `goOn` is asked before each; a no leaves the rest held.
 */
export async function releaseHeldJourneySteps(
  ctx: TenantContext,
  journey: Journey,
  opts: { now?: number; db?: FirestoreLike; goOn?: () => boolean } = {},
): Promise<ReleaseSummary> {
  const now = opts.now ?? Date.now();
  const repo = forTenant(ctx, opts.db);
  const held = (
    await repo.emailJobs.find({
      where: [
        ["campaignId", "==", journey.campaignId],
        ["status", "==", "held"],
      ],
    })
  )
    .filter((j) => j.type === "journey_step" && String(j.payload.journeyId ?? "") === journey.id)
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));

  const steps = new Set(journey.graph.nodes.map((n) => n.id));
  const stamp = new Date(now).toISOString();
  const summary: ReleaseSummary = { released: 0, expired: 0, stepRemoved: 0 };
  let dueSlot = 0;
  const change = (id: string, patch: Partial<EmailJob>) => repo.emailJobs.claim(id, (cur) => (cur.status === "held" ? patch : null));

  for (const job of held) {
    if (opts.goOn && !opts.goOn()) break;
    if (job.heldAt && now - Date.parse(job.heldAt) > HOLD_MAX_AGE_DAYS * DAY) {
      if (await change(job.id, { status: "done", endedReason: "hold_expired", processedAt: stamp })) summary.expired += 1;
      continue;
    }
    if (!steps.has(String(job.payload.nodeId ?? ""))) {
      if (await change(job.id, { status: "done", endedReason: "step_removed", processedAt: stamp })) summary.stepRemoved += 1;
      continue;
    }
    // Already due (the usual case): spread across worker ticks, oldest first.
    // Not yet due: keeps its own time.
    const due = Date.parse(job.scheduledAt) <= now;
    const scheduledAt = due ? new Date(now + Math.floor(dueSlot / RELEASE_PER_TICK) * TICK_MS).toISOString() : job.scheduledAt;
    if (!(await change(job.id, { status: "pending", scheduledAt, heldReason: null, heldAt: null, claimedAt: null }))) continue;
    if (due) dueSlot += 1;
    summary.released += 1;
  }
  return summary;
}

/**
 * Let go of whoever is still held in a journey that is on. Turning one on lets everyone go, but a press
 * that fails half way leaves some of them, and a worker can hold a step in the same moment. The worker
 * asks this after its own run, so nobody waits for good in a journey that says it is on.
 */
export async function releaseLeftHeld(ctx: TenantContext, opts: { db?: FirestoreLike; goOn?: () => boolean } = {}): Promise<void> {
  const repo = forTenant(ctx, opts.db);
  for (const journey of await repo.journeys.find({ where: [["status", "==", "active"]] })) {
    if (opts.goOn && !opts.goOn()) return;
    if (!(await countHeldJourneySteps(ctx, journey.campaignId, opts.db))) continue;
    // An archived launch holds its people whatever its journey says.
    const campaign = await repo.campaigns.getById(journey.campaignId);
    if (!campaign || campaign.archivedAt) continue;
    const left = await releaseHeldJourneySteps(ctx, journey, opts);
    console.warn("[journey] people were still held in a journey that is on", { tenantId: ctx.tenantId, journeyId: journey.id, ...left });
  }
}

/**
 * Pause a running journey with everyone's next step held, due or not (a stopped brand that is
 * started again, src/lib/brands/startAgain.ts). The status alone isn't enough: without
 * WAITLIST_JOURNEY_HOLD_ON_PAUSE the worker ends people's sequences as their steps come due. The
 * steps go first, so a run that fails part way finds the journey still running and carries on. A
 * step a worker is on is left to it: the journey says it keeps places, so the worker holds that one
 * too, or the one after it, when it comes due. Each counts as held since it came due, as the worker
 * would have held it, so nobody gets an email months late. Returns how many people wait.
 */
export async function pauseAndHoldEveryone(
  ctx: TenantContext,
  journey: Pick<Journey, "id" | "campaignId">,
  opts: { now?: number; db?: FirestoreLike } = {},
): Promise<number> {
  const now = opts.now ?? Date.now();
  const at = new Date(now).toISOString();
  const held = await changeWaiting(ctx, journey, { now, db: opts.db }, (cur) => ({ status: "held", heldReason: "journey_paused", heldAt: cur.scheduledAt, claimedAt: null }));
  await forTenant(ctx, opts.db).journeys.claim(journey.id, (cur) => (cur.status === "active" ? { status: "paused" as const, keepsPlaces: true, updatedAt: at } : null));
  return held;
}

/** How many people are waiting in a launch's paused journey (equality-only count). */
export async function countHeldJourneySteps(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<number> {
  return forTenant(ctx, db).emailJobs.count([
    ["campaignId", "==", campaignId],
    ["type", "==", "journey_step"],
    ["status", "==", "held"],
  ]);
}
