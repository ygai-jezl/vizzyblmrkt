import { fingerprintOf } from "@/lib/agentRecord/fingerprints";
import { legacyEditorMode } from "@/lib/journey/flags";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Journey, JourneyStatus } from "@/lib/types/journey";
import type { LifecycleDraft, LifecycleJourney } from "@/lib/types/lifecycle";
import {
  createWaitlistJourney,
  publishLifecycleJourney,
  saveLifecycleDraft,
  setLifecycleJourneyStatus,
  updateLifecycleDelivery,
  type ServiceResult,
} from "../service";
import { versionDocId } from "../enrol";
import { convertLegacyJourney, type ConversionReport } from "./convert";
import { backfillWaitlistJourney, countLeftOut, leftOutSince } from "./enrol";
import { waitlistJourneyId } from "./ids";
import { previewEngineMove, type EngineMovePreview } from "./preview";
import { isWaitlistEngineEnabled, isWaitlistEnginePilot } from "./flags";

/**
 * SWITCHING a launch between journey engines (engine move D5), one launch at a
 * time, with a way back:
 *
 *   rehearse       the converted journey runs in SHADOW on the lifecycle engine
 *                  for new signups: only the operator's inbox gets its mail and
 *                  nobody is stamped; the original engine still emails everyone.
 *   switch         the converted journey goes live on the lifecycle engine with
 *                  NO backfill, then the launch flips — new signups get only the
 *                  new engine. People part-way through finish on the original
 *                  journey, which retires itself once nobody is left
 *                  (reconcileWaitlistDrains). A draft nobody published stays one.
 *                  Switched there again, the journey it left there goes on as it was,
 *                  unless the original has been changed since.
 *   rollback       new signups go back to the original engine; people already on
 *                  the new one finish there. Emails that are off stay off, and
 *                  what was never published stays unpublished.
 *
 * The emergency brake is WAITLIST_ENGINE_ENABLED=false: everyone on the new
 * engine waits, and nobody is dropped. Every switch is recorded on the launch.
 */

export type EngineAction = "rehearse" | "end_rehearsal" | "switch" | "rollback";

export interface EngineStatus {
  engine: "legacy" | "rehearsal" | "lifecycle";
  since: string | null;
  history: NonNullable<Campaign["waitlistEngineHistory"]>;
  enabled: boolean;
  pilot: boolean;
  preview: EngineMovePreview;
  /** Signups who've had emails from BOTH engines' journeys. Must stay 0. */
  doubleSends: number;
  /** The original journey retired itself once everyone had finished on it. */
  originalRetired: boolean;
  /** Nobody can publish an original journey here any more, only turn on one that has run (WAITLIST_LEGACY_EDITOR). */
  originalClosed: boolean;
  /** While it runs on the lifecycle engine: how its original journey would be if it switched back now. Null when it has none. */
  comesBackAs: JourneyStatus | null;
  /** Its journey on the lifecycle engine: whether anybody has published it, and why its emails reach nobody at the moment (null when they do). Null when it has none. */
  newer: { published: boolean; waiting: Waiting | null } | null;
  /** While it runs on the original engine: which emails it would have on the lifecycle one. */
  brings: Brings | null;
  /** Once it is back on the original engine: who is still part way through its journey on the lifecycle engine. Null when nobody is. */
  stillThere: StillThere | null;
}

/**
 * Why the emails of a launch's journey on the lifecycle engine don't reach its people at the moment. All
 * but "shadow" hold them where they are; that one goes on, to the operator's inbox instead of to them.
 */
export type Waiting = "paused" | "engine_off" | "test" | "shadow";

/** Which emails a launch gets on the lifecycle engine: made from the original's, the ones it left there, or the original's over those, as they were changed later. */
export type Brings = "originals" | "its_own" | "originals_again";

/** People part way through the journey a launch has switched back from, and why they get none of its emails at the moment. */
export interface StillThere {
  people: number;
  waiting: Waiting | null;
}

const fail = (status: number, error: string, detail?: unknown): ServiceResult<never> => ({ ok: false, status, error, detail });

/**
 * The ZERO-DOUBLE-SEND check: how many of a launch's signups have a send from
 * both its original journey and its journey on the lifecycle engine. Counts only.
 */
export async function countDoubleSends(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<number> {
  const repo = forTenant(ctx, db);
  const sentBy = async (journeyId: string) =>
    new Set(
      (
        await repo.emailEvents.find({
          where: [
            ["journeyId", "==", journeyId],
            ["type", "==", "send"],
          ],
          limit: 50_000,
        })
      ).map((e) => e.signupId),
    );
  const [original, moved] = await Promise.all([sentBy(`journey_${campaignId}`), sentBy(waitlistJourneyId(campaignId))]);
  let both = 0;
  for (const id of moved) if (original.has(id)) both += 1;
  return both;
}

export async function engineStatus(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<EngineStatus | null> {
  const repo = forTenant(ctx, db);
  const [campaign, preview, doubleSends, original, moved] = await Promise.all([
    repo.campaigns.getById(campaignId),
    previewEngineMove(ctx, campaignId, db),
    countDoubleSends(ctx, campaignId, db).catch(() => 0),
    repo.journeys.getById(`journey_${campaignId}`),
    repo.lifecycleJourneys.getById(waitlistJourneyId(campaignId)),
  ]);
  if (!campaign || !preview) return null;
  const engine = campaign.waitlistEngine ?? "legacy";
  return {
    engine,
    since: campaign.waitlistEngineSince ?? null,
    history: campaign.waitlistEngineHistory ?? [],
    enabled: isWaitlistEngineEnabled(),
    pilot: isWaitlistEnginePilot(ctx.tenantId),
    preview,
    doubleSends,
    originalRetired: Boolean(original?.retiredAt),
    originalClosed: legacyEditorMode() !== "edit",
    comesBackAs: engine === "lifecycle" ? comesBackAs(campaign, original, moved) : null,
    newer: moved ? { published: moved.publishedVersion !== null, waiting: whyWaiting(moved) } : null,
    brings: engine === "lifecycle" ? null : bringsOver(campaign, original, moved),
    stillThere: await stillOnLifecycle(ctx, campaign, db),
  };
}

function whyWaiting(moved: Pick<LifecycleJourney, "status" | "deliveryMode"> | null): Waiting | null {
  if (moved?.status !== "active") return "paused";
  if (!isWaitlistEngineEnabled()) return "engine_off";
  return moved.deliveryMode === "live" ? null : moved.deliveryMode;
}

/** Put the converted draft on the launch's lifecycle journey (creating it the first time). */
async function saveConverted(
  ctx: TenantContext,
  campaignId: string,
  draft: LifecycleDraft,
  deps: { db?: FirestoreLike; nowMs: number },
): Promise<ServiceResult<LifecycleJourney>> {
  const id = waitlistJourneyId(campaignId);
  const existing = await forTenant(ctx, deps.db).lifecycleJourneys.getById(id);
  const saved = existing
    ? await saveLifecycleDraft(ctx, id, draft, { db: deps.db, nowMs: deps.nowMs, authoredBy: "human", emailStyle: "keep" })
    : await createWaitlistJourney(ctx, { campaignId, draft }, { db: deps.db, nowMs: deps.nowMs });
  return saved.ok ? { ok: true, value: saved.value.journey } : saved;
}

async function recordEngine(
  ctx: TenantContext,
  campaign: Campaign,
  engine: "legacy" | "rehearsal" | "lifecycle",
  deps: { db?: FirestoreLike; nowMs: number },
  also: Pick<Partial<Campaign>, "waitlistOriginalPrint"> = {},
): Promise<void> {
  const at = new Date(deps.nowMs).toISOString();
  await forTenant(ctx, deps.db).campaigns.update(campaign.id, {
    ...also,
    waitlistEngine: engine,
    waitlistEngineSince: engine === "lifecycle" ? at : (campaign.waitlistEngineSince ?? null),
    waitlistEngineHistory: [...(campaign.waitlistEngineHistory ?? []), { engine, at, by: ctx.email ?? ctx.userId ?? null }].slice(-50),
  });
}

/** Remove a rehearsal's shadow enrolments (never stamped, never real). */
async function purgeRehearsal(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<number> {
  return forTenant(ctx, db).waitlistEnrolments.deleteWhere([
    ["journeyId", "==", waitlistJourneyId(campaignId)],
    ["rehearsal", "==", true],
  ]);
}

/**
 * How a launch's original journey is once the launch has switched back, or null when it has none. One that
 * hasn't retired stays as it is: people are still finishing there, and Pause covers both, or nobody has ever
 * published it. A retired one comes back as the launch's emails are now, so that switching back never turns
 * any on: it sends only where the newer one really does, to people and not to a test or a shadow inbox.
 * Drafts used to retire too: one that moved as a draft, so that the newer journey was first published after
 * the switch or never, is a draft again. Nobody has published its words.
 */
function comesBackAs(campaign: Pick<Campaign, "waitlistEngineSince">, original: Journey | null, moved: LifecycleJourney | null): JourneyStatus | null {
  if (!original?.retiredAt) return original?.status ?? null;
  const since = campaign.waitlistEngineSince;
  if (moved && since && !(moved.liveSince && moved.liveSince <= since)) return "draft";
  return moved?.status === "active" && moved.deliveryMode === "live" ? "active" : "paused";
}

/** An original journey's emails and the way through them, without where its steps sit on the canvas. Null when it has none. */
function printOf(original: Pick<Journey, "graph"> | null): string | null {
  if (!original) return null;
  const { nodes, edges } = original.graph;
  return fingerprintOf([nodes.map(({ id, type, data }) => ({ id, type, data })), edges.map(({ source, target, sourceHandle }) => ({ source, target, sourceHandle: sourceHandle ?? null }))]);
}

/** When a launch that moved came back to the original engine. Null when it hasn't, or its history no longer says. */
function cameBackAt({ waitlistEngineHistory: history = [] }: Pick<Campaign, "waitlistEngineHistory">): string | null {
  const last = history.map((h) => h.engine).lastIndexOf("lifecycle");
  return (last < 0 ? undefined : history.slice(last + 1).find((h) => h.engine === "legacy"))?.at ?? null;
}

/**
 * Which emails a launch gets on moving to the lifecycle engine. One that has been there finds its journey as
 * it left it, with what was written in the new editor, unless the original's emails have been changed since
 * it came back: the later words win. While people get the original's, only a published one can take over.
 */
function bringsOver(campaign: Pick<Campaign, "waitlistEngineSince" | "waitlistEngineHistory" | "waitlistOriginalPrint">, original: Journey | null, there: LifecycleJourney | null): Brings {
  const { waitlistOriginalPrint: print, waitlistEngineSince: since } = campaign;
  if (!there || !since) return "originals";
  // One that came back before the launch kept this goes by when the original was last saved.
  const isChanged = print === undefined ? original !== null && original.updatedAt > (cameBackAt(campaign) ?? since) : printOf(original) !== print;
  const canTakeOver = there.publishedVersion !== null || !original || original.status === "draft";
  return isChanged || !canTakeOver ? "originals_again" : "its_own";
}

/**
 * The people still part way through the journey a launch has switched back from: its emails to them go on,
 * and are paused and turned on again from that journey's own page. Null when nobody is, for a launch that
 * never moved, and while it runs there or rehearses.
 */
export async function stillOnLifecycle(ctx: TenantContext, campaign: Pick<Campaign, "id" | "waitlistEngine" | "waitlistEngineSince">, db?: FirestoreLike): Promise<StillThere | null> {
  if (!campaign.waitlistEngineSince || (campaign.waitlistEngine ?? "legacy") !== "legacy") return null;
  const repo = forTenant(ctx, db);
  const id = waitlistJourneyId(campaign.id);
  const people = await repo.waitlistEnrolments.count([
    ["journeyId", "==", id],
    ["status", "==", "active"],
  ]);
  return people ? { people, waiting: whyWaiting(await repo.lifecycleJourneys.getById(id)) } : null;
}

export async function switchEngine(
  ctx: TenantContext,
  campaignId: string,
  action: EngineAction,
  deps: {
    db?: FirestoreLike;
    nowMs?: number;
    /**
     * Switching a launch there again when it was back on the original engine with nothing published there: whoever
     * joined meanwhile got no emails. It stops with 409 `confirm_existing_signups` (detail: how many) until the
     * admin says "include" (send to them too) or "skip" (only people who join from now), as a first publish does.
     */
    existingSignups?: "include" | "skip";
  } = {},
): Promise<ServiceResult<{ engine: EngineStatus["engine"]; report?: ConversionReport; purged?: number }>> {
  const nowMs = deps.nowMs ?? Date.now();
  const d = { db: deps.db, nowMs };
  const repo = forTenant(ctx, deps.db);
  const campaign = await repo.campaigns.getById(campaignId);
  if (!campaign) return fail(404, "launch_not_found");
  const engine = campaign.waitlistEngine ?? "legacy";

  if (action === "rollback") {
    // Always possible, even outside the pilot: new signups go back to the original engine.
    if (engine !== "lifecycle") return fail(409, "not_on_lifecycle");
    const [original, moved] = await Promise.all([repo.journeys.getById(`journey_${campaignId}`), repo.lifecycleJourneys.getById(waitlistJourneyId(campaignId))]);
    if (original?.retiredAt) {
      await repo.journeys.update(original.id, { status: comesBackAs(campaign, original, moved) ?? "paused", retiredAt: null, updatedAt: new Date(nowMs).toISOString() });
    }
    await recordEngine(ctx, campaign, "legacy", d, { waitlistOriginalPrint: printOf(original) });
    return { ok: true, value: { engine: "legacy" } };
  }
  if (action === "end_rehearsal") {
    if (engine !== "rehearsal") return fail(409, "not_rehearsing");
    const purged = await purgeRehearsal(ctx, campaignId, deps.db);
    const moved = await repo.lifecycleJourneys.getById(waitlistJourneyId(campaignId));
    if (moved?.status === "active") await setLifecycleJourneyStatus(ctx, moved.id, "paused", d);
    await recordEngine(ctx, campaign, "legacy", d);
    return { ok: true, value: { engine: "legacy", purged } };
  }

  if (!isWaitlistEngineEnabled()) return fail(409, "engine_off");
  if (!isWaitlistEnginePilot(ctx.tenantId)) return fail(403, "not_in_pilot");
  if (engine === "lifecycle") return fail(409, "already_moved");
  if (campaign.archivedAt) return fail(409, "launch_archived");
  const [original, there] = await Promise.all([repo.journeys.getById(`journey_${campaignId}`), repo.lifecycleJourneys.getById(waitlistJourneyId(campaignId))]);
  // A journey that has never run (none yet, or a draft) moves as a draft: its first publish enrols everyone.
  const neverRan = !original || original.status === "draft";
  if (original?.status === "paused") return fail(409, "journey_paused");

  // The journey it left there, when that goes on as it is.
  const kept = bringsOver(campaign, original, there) === "its_own" ? there : null;
  const { draft, report } = original && !kept
    ? convertLegacyJourney(original, { lenient: neverRan })
    : { draft: null, report: undefined };
  if (original && !kept && !draft) return fail(422, "cannot_convert", report?.blocking);

  if (action === "rehearse") {
    if (neverRan) return fail(409, "nothing_to_rehearse");
    if (!ctx.email) return fail(409, "no_shadow_inbox");
    // The rehearsal takes that journey's emails to the operator's inbox: not while real people are still on it.
    if (await stillOnLifecycle(ctx, campaign, deps.db)) return fail(409, "people_still_there");
    const on = await goOn(ctx, campaignId, { kept, draft, deliveryMode: "shadow", shadowInbox: ctx.email }, d);
    if (!on.ok) return on;
    await recordEngine(ctx, campaign, "rehearsal", d);
    return { ok: true, value: { engine: "rehearsal", report } };
  }

  // switch
  if (neverRan) {
    const since = leftOutSince(there, nowMs);
    const leftOut = since ? await countLeftOut(ctx, campaignId, since, deps.db) : 0;
    if (leftOut && !deps.existingSignups) return fail(409, "confirm_existing_signups", { existing: leftOut });
    const purged = await purgeRehearsal(ctx, campaignId, deps.db);
    // Nothing to drain: the launch starts on the new engine with a draft to publish, or goes on with its own journey there.
    if (draft) {
      const saved = await saveConverted(ctx, campaignId, draft, d);
      if (!saved.ok) return saved;
    } else if (!there) {
      const created = await createWaitlistJourney(ctx, { campaignId }, d);
      if (!created.ok) return created;
    }
    // Before the launch moves: where the rest fails it can be pressed again, and nobody goes in twice.
    if (leftOut && deps.existingSignups === "include") await takeInLeftOut(ctx, campaign, there!, since!, d);
    await recordEngine(ctx, campaign, "lifecycle", d);
    return { ok: true, value: { engine: "lifecycle", report, purged } };
  }
  // The original is live: go live on the new engine first (no backfill), then flip the launch.
  const purged = await purgeRehearsal(ctx, campaignId, deps.db);
  const on = await goOn(ctx, campaignId, { kept, draft, deliveryMode: "live" }, d);
  if (!on.ok) return on;
  await recordEngine(ctx, campaign, "lifecycle", d);
  return { ok: true, value: { engine: "lifecycle", report, purged } };
}

/** Turn a launch's journey on the lifecycle engine on in a delivery mode: the one it `kept` there as it is, or `draft` published over it, with no backfill. */
async function goOn(
  ctx: TenantContext,
  campaignId: string,
  { kept, draft, ...delivery }: { kept: LifecycleJourney | null; draft: LifecycleDraft | null; deliveryMode: "live" | "shadow"; shadowInbox?: string },
  d: { db?: FirestoreLike; nowMs: number },
): Promise<ServiceResult<null>> {
  const saved: ServiceResult<LifecycleJourney> = kept ? { ok: true, value: kept } : await saveConverted(ctx, campaignId, draft!, d);
  if (!saved.ok) return saved;
  const { id } = saved.value;
  const delivered = await updateLifecycleDelivery(ctx, id, delivery, d);
  if (!delivered.ok) return delivered;
  let { status } = saved.value;
  if (!kept) {
    const published = await publishLifecycleJourney(ctx, id, { ...d, backfill: false });
    if (!published.ok) return published;
    status = published.value.journey.status;
  }
  if (status !== "active") {
    const resumed = await setLifecycleJourneyStatus(ctx, id, "active", d);
    if (!resumed.ok) return resumed;
  }
  return { ok: true, value: null };
}

/** Send the launch's published journey there to whoever joined while nobody emailed them: a first pass now, and the tick carries on with a big list. */
async function takeInLeftOut(ctx: TenantContext, campaign: Campaign, there: LifecycleJourney, since: string, d: { db?: FirestoreLike; nowMs: number }): Promise<void> {
  const repo = forTenant(ctx, d.db);
  // Its first list may still be going in: then it starts over, for everyone on it as well.
  const isStillFirst = there.backfill?.status === "running" && !there.backfill.since;
  const backfill = { status: "running" as const, cursor: null, enrolled: 0, updatedAt: new Date(d.nowMs).toISOString(), since: isStillFirst ? null : since };
  await repo.lifecycleJourneys.update(there.id, { backfill });
  const version = await repo.lifecycleVersions.getById(versionDocId(there.id, there.publishedVersion!));
  if (!version) return;
  await backfillWaitlistJourney(ctx, { journey: { ...there, backfill }, version, campaign }, { db: d.db, deadlineAt: Date.now() + 15_000 }).catch((err) =>
    console.warn(`[lifecycle] left out ${ctx.tenantId}/${there.id}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`),
  );
}

/**
 * Retire each moved launch's original journey once nobody is left part-way
 * through it (run by the tick). A draft has nobody to wait for and nothing to
 * retire from: marking it would hide that nobody ever published it, from the
 * first publish on the new engine and from switching back. Idempotent; counts only.
 */
export async function reconcileWaitlistDrains(ctx: TenantContext, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<{ retired: number }> {
  const repo = forTenant(ctx, deps.db);
  const moved = await repo.campaigns.find({ where: [["waitlistEngine", "==", "lifecycle"]], limit: 200 });
  let retired = 0;
  for (const c of moved) {
    const original = await repo.journeys.getById(`journey_${c.id}`);
    if (!original || original.retiredAt || original.status === "draft") continue;
    const left = await Promise.all(
      (["pending", "held", "processing"] as const).map((status) =>
        repo.emailJobs.count([
          ["campaignId", "==", c.id],
          ["type", "==", "journey_step"],
          ["status", "==", status],
        ]),
      ),
    );
    if (left.some((n) => n > 0)) continue;
    const at = new Date(deps.nowMs ?? Date.now()).toISOString();
    await repo.journeys.update(original.id, { status: "paused", retiredAt: at, updatedAt: at });
    retired += 1;
  }
  return { retired };
}

/** People still part-way through a moved launch's original journey (pending, held or sending). */
export async function countFinishingOnOriginal(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<number> {
  const repo = forTenant(ctx, db);
  const counts = await Promise.all(
    (["pending", "held", "processing"] as const).map((status) =>
      repo.emailJobs.count([
        ["campaignId", "==", campaignId],
        ["type", "==", "journey_step"],
        ["status", "==", status],
      ]),
    ),
  );
  return counts.reduce((a, b) => a + b, 0);
}
