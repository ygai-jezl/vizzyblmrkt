import type { TenantContext } from "@/lib/tenant";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Journey, JourneyGraph, JourneyStatus } from "@/lib/types/journey";
import {
  activateJourney,
  processEmailJobs,
  validateJourneyGraph,
} from "@/lib/email/delivery";
import { countHeldJourneySteps, endLongOverdueSteps, releaseHeldJourneySteps, type ReleaseSummary } from "./hold";
import { legacyEditorMode } from "./flags";
import { setLifecycleJourneyStatus } from "@/lib/lifecycle/service";
import { waitlistJourneyId } from "@/lib/lifecycle/waitlist/ids";
import { pairDraft } from "@/lib/aiDrafts/keep";
import { launchGraphParts } from "@/lib/aiDrafts/places/launch";
import { launchDraftId } from "@/lib/types/aiDraft";
import { countHeldWaitlistEnrolments, type WaitlistReleaseSummary } from "@/lib/lifecycle/waitlist/enrol";
import type { LifecycleJourney } from "@/lib/types/lifecycle";

/**
 * Journey persistence service — the single source of truth for saving and
 * state-changing a launch's journey. Both the admin HTTP routes (human canvas)
 * and the agent canvas endpoint (Campaign Ops Agent) call these, so the
 * validation + upsert + activation semantics can never drift between them.
 *
 * The deterministic `journey_${campaignId}` id means one journey per launch:
 * re-saving updates the same doc.
 */

/** Deterministic one-journey-per-launch id. */
export function journeyIdFor(campaignId: string): string {
  return `journey_${campaignId}`;
}

export type UpsertJourneyResult =
  /** `created`: the launch had no journey before this save. */
  | { ok: true; journey: Journey; created: boolean }
  | { ok: false; error: "campaign_not_found" | "journey_active" };

/**
 * Upsert the journey graph (draft autosave). Preserves `createdAt` + the
 * existing status unless `status` is given.
 *
 * `refuseIfActive` is the agent guard: the autonomous path must never silently
 * rewrite a LIVE journey's graph (it would change what future sends deliver) —
 * the operator has to pause it first. The human PUT path leaves this off, so
 * operators can keep editing their own active journey as before.
 */
export async function upsertJourneyDraft(
  ctx: TenantContext,
  campaignId: string,
  graph: JourneyGraph,
  opts: { status?: JourneyStatus; refuseIfActive?: boolean } = {},
): Promise<UpsertJourneyResult> {
  const repo = forTenant(ctx);
  const id = journeyIdFor(campaignId);
  const now = new Date().toISOString();

  const existing = await repo.journeys.getById(id);
  if (existing) {
    if (opts.refuseIfActive && existing.status === "active") {
      return { ok: false, error: "journey_active" };
    }
    await repo.journeys.update(id, {
      graph,
      status: opts.status ?? existing.status,
      updatedAt: now,
    });
  } else {
    // A journey can only exist for a real launch in this tenant.
    const campaign = await repo.campaigns.getById(campaignId);
    if (!campaign) return { ok: false, error: "campaign_not_found" };
    await repo.journeys.create(id, {
      campaignId,
      status: opts.status ?? "draft",
      graph,
      createdAt: now,
      updatedAt: now,
    });
  }

  const journey = await repo.journeys.getById(id);
  return { ok: true, journey: journey!, created: !existing };
}

export type SetJourneyStateResult =
  | {
      ok: true;
      status: JourneyStatus;
      enqueued?: number;
      /** People who were waiting while it was paused (engine move D1). */
      held?: ReleaseSummary;
      /** People who waited on the lifecycle engine (engine move). */
      moved?: WaitlistReleaseSummary;
      result?: { processed: number; done: number; failed: number };
    }
  | { ok: false; error: "journey_not_found" | "journey_invalid" | "launch_archived" | "original_editor_retired"; reason?: string };

/**
 * Activate the journey (enqueue the first step for every verified subscriber,
 * then kick the worker for the due ones) or pause it. The ONLY place a journey
 * flips to "active" — deliberately NOT reachable from the agent path, so an
 * agent can never start real sends.
 */
export async function setJourneyState(
  ctx: TenantContext,
  campaignId: string,
  action: "activate" | "pause",
  db?: FirestoreLike,
): Promise<SetJourneyStateResult> {
  const repo = forTenant(ctx, db);
  const id = journeyIdFor(campaignId);

  // A launch moved to the lifecycle engine controls both engines (engine move).
  const campaignFirst = await repo.campaigns.getById(campaignId);
  if (campaignFirst?.waitlistEngine === "lifecycle") return setMovedLaunchState(ctx, campaignId, action, db);

  const journey = await repo.journeys.getById(id);
  if (!journey) return { ok: false, error: "journey_not_found" };
  const now = new Date().toISOString();

  if (action === "pause") {
    // The other one first: if it fails, the launch still says its emails are on.
    await pauseOnLifecycleEngine(ctx, campaignId, db);
    await repo.journeys.update(id, { status: "paused", updatedAt: now });
    return { ok: true, status: "paused" };
  }

  // An archived launch's steps can't send: publishing would enrol everyone and
  // then stop each first email. Restore the launch first (engine move D1).
  if (campaignFirst?.archivedAt) return { ok: false, error: "launch_archived" };
  // Engine move D6: once the original editor is retired, a journey that never ran
  // can't start on it (resuming one that has run still works).
  if (journey.status === "draft" && legacyEditorMode() !== "edit") return { ok: false, error: "original_editor_retired" };

  // Refuse to activate an empty/half-wired journey: it would flip to "active",
  // enqueue nobody, and silently send nothing — the worst kind of failure.
  const valid = validateJourneyGraph(journey.graph);
  if (!valid.ok) {
    return { ok: false, error: "journey_invalid", reason: valid.reason };
  }

  const moved = campaignFirst ? await turnOnOtherEngine(ctx, campaignFirst, db) : undefined;
  // Nobody gets an email months late: whoever waited too long leaves before anything can go out.
  const overdue = await endLongOverdueSteps(ctx, journey, { db });
  await repo.journeys.update(id, { status: "active", keepsPlaces: null, updatedAt: now });
  const fresh = (await repo.journeys.getById(id))!;
  // Vizzy's emails paired with what the team turned on, the first time (AI_DRAFTS_KEPT_ENABLED; soft).
  await pairDraft(ctx, { id: launchDraftId(id), parts: () => launchGraphParts(fresh.graph), trigger: "turn_on", keptBefore: now }, { db });
  // People who waited while it was paused carry on first, then anyone new joins.
  const held = await releaseHeldJourneySteps(ctx, fresh, { db });
  held.expired += overdue;
  const { enqueued } = await activateJourney(ctx, fresh, db);
  const result = await processEmailJobs(ctx, 25, db);
  return { ok: true, status: "active", enqueued, held, ...(moved ? { moved } : {}), result };
}

/** Pause a launch's journey on the lifecycle engine with the rest of its emails, so that turning them on turns it on too. */
async function pauseOnLifecycleEngine(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<void> {
  const there = await forTenant(ctx, db).lifecycleJourneys.getById(waitlistJourneyId(campaignId));
  if (there?.status === "active") await setLifecycleJourneyStatus(ctx, there.id, "paused", { db, withLaunch: true });
}

/**
 * A launch on the original engine can have a journey on the lifecycle engine too: its rehearsal, or
 * the people finishing there since it was switched back. Pausing the launch's emails, archiving it,
 * and starting a stopped brand again, pause both, so turning its emails on turns on both. This is that
 * other one, when they were paused together. One whose rehearsal has ended stays off, and so does one
 * somebody paused on its own page.
 */
async function pausedOnOtherEngine(ctx: TenantContext, campaign: Pick<Campaign, "id" | "waitlistEngine">, db?: FirestoreLike): Promise<LifecycleJourney | null> {
  const other = await forTenant(ctx, db).lifecycleJourneys.getById(waitlistJourneyId(campaign.id));
  if (other?.status !== "paused" || !other.pausedWithLaunch || !other.publishedVersion) return null;
  return campaign.waitlistEngine === "rehearsal" || other.deliveryMode === "live" ? other : null;
}

/**
 * Turn that one on, before the launch's own: if it fails, the launch still says its emails are off.
 * Says who waited there, unless it is a rehearsal, whose emails nobody gets.
 */
async function turnOnOtherEngine(ctx: TenantContext, campaign: Campaign, db?: FirestoreLike): Promise<WaitlistReleaseSummary | undefined> {
  const other = await pausedOnOtherEngine(ctx, campaign, db);
  const on = other ? await setLifecycleJourneyStatus(ctx, other.id, "active", { db }) : null;
  return on?.ok && campaign.waitlistEngine !== "rehearsal" ? on.value.released : undefined;
}

/** How many people wait part way through a launch's paused welcome emails, on either engine: who turning them back on lets go. */
export async function countWaitingForLaunch(ctx: TenantContext, campaign: Pick<Campaign, "id" | "waitlistEngine">, db?: FirestoreLike): Promise<number> {
  const newer =
    campaign.waitlistEngine === "lifecycle" ? waitlistJourneyId(campaign.id) : campaign.waitlistEngine === "rehearsal" ? null : (await pausedOnOtherEngine(ctx, campaign, db))?.id;
  const [there, here] = await Promise.all([newer ? countHeldWaitlistEnrolments(ctx, newer, db) : 0, countHeldJourneySteps(ctx, campaign.id, db)]);
  return there + here;
}

/**
 * A launch moved to the lifecycle engine (engine move): "Turn welcome emails
 * back on" and pause control BOTH engines — its journey on the lifecycle engine,
 * and the original journey while people are still finishing on it. The
 * original journey only drains: resuming it releases whoever was waiting there
 * and never enrols anyone new.
 */
async function setMovedLaunchState(
  ctx: TenantContext,
  campaignId: string,
  action: "activate" | "pause",
  db?: FirestoreLike,
): Promise<SetJourneyStateResult> {
  const repo = forTenant(ctx, db);
  const campaign = await repo.campaigns.getById(campaignId);
  if (action === "activate" && campaign?.archivedAt) return { ok: false, error: "launch_archived" };
  const moved = await repo.lifecycleJourneys.getById(waitlistJourneyId(campaignId));
  const original = await repo.journeys.getById(journeyIdFor(campaignId));
  if (!moved && !original) return { ok: false, error: "journey_not_found" };
  const now = new Date().toISOString();

  if (action === "pause") {
    if (original?.status === "active") await repo.journeys.update(original.id, { status: "paused", updatedAt: now });
    await pauseOnLifecycleEngine(ctx, campaignId, db);
    return { ok: true, status: "paused" };
  }

  // The original first: a moved launch says its emails are on once its newer journey is, so where this fails it can be pressed again.
  let held: ReleaseSummary | undefined;
  if (original?.status === "paused" && !original.retiredAt) {
    const overdue = await endLongOverdueSteps(ctx, original, { db });
    await repo.journeys.update(original.id, { status: "active", keepsPlaces: null, updatedAt: now });
    held = await releaseHeldJourneySteps(ctx, { ...original, status: "active" }, { db });
    held.expired += overdue;
  }
  let movedRelease: WaitlistReleaseSummary | undefined;
  if (moved && moved.publishedVersion && moved.status !== "active") {
    const r = await setLifecycleJourneyStatus(ctx, moved.id, "active", { db });
    if (r.ok) movedRelease = r.value.released;
  }
  const result = await processEmailJobs(ctx, 25, db);
  return { ok: true, status: "active", enqueued: 0, ...(held ? { held } : {}), ...(movedRelease ? { moved: movedRelease } : {}), result };
}
