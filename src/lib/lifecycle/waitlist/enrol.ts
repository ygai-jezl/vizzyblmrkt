import { forTenant, TenantIsolationError, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import type { LifecycleJourney, LifecycleVersion, WaitlistEnrolment, WaitlistHeldReason } from "@/lib/types/lifecycle";
import { entryCursor } from "../planner";
import { isTestRecipient } from "../policy";
import { COUNTER_TTL_MS, counterDocId, utcDayKey, versionDocId } from "../enrol";
import { rehearsalEnrolmentId, waitlistEnrolmentId, waitlistJourneyId } from "./ids";
import { WAITLIST_DUE_LIMIT } from "./runner";
import { personIdForSignup, personStamp } from "@/lib/ontology/personRef";

/**
 * Who enters a launch's waitlist journey on the lifecycle engine, and when
 * they're released after a pause (engine move D2).
 *
 * ONE ENGINE PER PERSON: before a real enrolment the signup is stamped
 * `journeyEngine: "lifecycle"` in a transaction, and anyone the original engine
 * already emails (stamped "legacy", or with its journey steps queued from
 * before stamps existed) is skipped. The original engine skips anyone stamped
 * "lifecycle" (activateJourney, the router) and ends their queued steps. A shadow
 * rehearsal never stamps anyone: it only ever mails the operator's inbox.
 */

const DAY_MS = 86_400_000;
const TICK_MS = 2 * 60_000;
/** People held longer than this leave on resume rather than get months-old emails (owner decision, 24 Sept 2026). */
export const WAITLIST_HOLD_MAX_AGE_DAYS = 90;
const PAGE = 300;

export type WaitlistEnrolOutcome =
  | { outcome: "enrolled"; enrolmentId: string; held: boolean }
  | { outcome: "duplicate"; enrolmentId: string }
  | { outcome: "skipped"; reason: string };

/** The launch's waitlist journey on the lifecycle engine, with its published version (null if never published). */
export async function waitlistJourneyFor(
  ctx: TenantContext,
  campaignId: string,
  db?: FirestoreLike,
): Promise<{ journey: LifecycleJourney; version: LifecycleVersion | null } | null> {
  const repo = forTenant(ctx, db);
  const journey = await repo.lifecycleJourneys.getById(waitlistJourneyId(campaignId));
  if (!journey || journey.audience?.kind !== "waitlist" || journey.audience.campaignId !== campaignId) return null;
  const version = journey.publishedVersion
    ? await repo.lifecycleVersions.getById(versionDocId(journey.id, journey.publishedVersion))
    : null;
  return { journey, version };
}

/**
 * Whether the original engine has this person: their journey steps (queued,
 * held or done) for the launch's original journey. Covers people enrolled
 * before signups were stamped.
 */
async function hasOriginalEngineSteps(ctx: TenantContext, signup: Pick<Signup, "id" | "campaignId">, db?: FirestoreLike): Promise<boolean> {
  const repo = forTenant(ctx, db);
  const legacyId = `journey_${signup.campaignId}`; // the original engine's one journey per launch (journeyIdFor)
  const legacy = await repo.journeys.getById(legacyId);
  if (!legacy) return false;
  const steps = legacy.graph.nodes.filter((n) => n.type === "email" || n.type === "condition" || n.type === "exit");
  const jobs = await Promise.all(steps.map((n) => repo.emailJobs.getById(`journey:${legacyId}:${n.id}:${signup.id}`)));
  return jobs.some(Boolean);
}

/**
 * Stamp the person for the lifecycle engine, once, in a transaction. Returns the
 * engine they're on afterwards ("missing" when the signup is gone).
 */
export async function claimLifecycleEngine(
  ctx: TenantContext,
  signup: Pick<Signup, "id" | "campaignId" | "journeyEngine">,
  db?: FirestoreLike,
): Promise<"lifecycle" | "legacy" | "missing"> {
  if (signup.journeyEngine) return signup.journeyEngine;
  const repo = forTenant(ctx, db);
  if (await hasOriginalEngineSteps(ctx, signup, db)) {
    await repo.signups
      .claim(signup.id, (cur) => (cur.journeyEngine ? null : { journeyEngine: "legacy" as const }))
      .catch(() => null);
    return "legacy";
  }
  const saw: { engine: Signup["journeyEngine"] | "missing" } = { engine: "missing" };
  const stamped = await repo.signups.claim(signup.id, (cur) => {
    saw.engine = cur.journeyEngine ?? null;
    return cur.journeyEngine ? null : { journeyEngine: "lifecycle" as const };
  });
  if (stamped) return "lifecycle";
  return saw.engine ?? "missing";
}

/**
 * Enrol one verified signup in its launch's waitlist journey. A paused journey
 * (or archived launch) still enrols: the person is parked and starts when the
 * journey is turned back on. Enrolment is never capped. Idempotent: a person
 * enters a journey once.
 */
export async function enrolWaitlistSignup(
  ctx: TenantContext,
  a: {
    journey: LifecycleJourney;
    version: LifecycleVersion;
    campaign: Pick<Campaign, "id" | "archivedAt">;
    signup: Signup;
    source: "trigger" | "manual" | "backfill";
    /** A shadow rehearsal: stamps nobody, mails only the shadow inbox. */
    rehearsal?: boolean;
  },
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<WaitlistEnrolOutcome> {
  const { journey, version, campaign, signup } = a;
  const skipped = (reason: string): WaitlistEnrolOutcome => ({ outcome: "skipped", reason });
  if (journey.audience?.kind !== "waitlist" || journey.audience.campaignId !== campaign.id || signup.campaignId !== campaign.id) {
    return skipped("wrong_launch");
  }
  if (journey.status !== "active" && journey.status !== "paused") return skipped("journey_not_live");
  if (version.journeyId !== journey.id) return skipped("wrong_version");
  if (signup.status !== "verified_active" || !signup.email) return skipped("not_verified");
  const mode = a.rehearsal ? "shadow" : journey.deliveryMode;
  if (mode === "test" && !isTestRecipient(journey, { externalUserId: signup.id, email: signup.email })) {
    return skipped("not_a_test_recipient");
  }
  const cursor = entryCursor(version.graph);
  if (!cursor) return skipped("journey_empty");

  const repo = forTenant(ctx, deps.db);
  const id = a.rehearsal ? rehearsalEnrolmentId(journey.id, signup.id) : waitlistEnrolmentId(journey.id, signup.id);
  if (!a.rehearsal) {
    if (await repo.waitlistEnrolments.getById(id)) return { outcome: "duplicate", enrolmentId: id };
    const engine = await claimLifecycleEngine(ctx, signup, deps.db);
    if (engine === "missing") return skipped("signup_missing");
    if (engine !== "lifecycle") return skipped("on_original_engine");
  }

  const nowMs = deps.nowMs ?? Date.now();
  const now = new Date(nowMs).toISOString();
  const heldReason: WaitlistHeldReason | null = campaign.archivedAt
    ? "launch_archived"
    : journey.status !== "active"
      ? "journey_paused"
      : null;
  try {
    await repo.waitlistEnrolments.create(id, {
      journeyId: journey.id,
      versionId: version.id,
      campaignId: campaign.id,
      signupId: signup.id,
      // The person, from the sign-up (ONTOLOGY_PERSON_IDS_ENABLED). A rehearsal is nobody's.
      ...(a.rehearsal ? {} : personStamp(personIdForSignup(ctx.tenantId, signup))),
      mode,
      status: "active",
      stopReason: null,
      source: a.source,
      requireApproval: false,
      anchorAt: now,
      lastSentAt: null,
      cursor: { nodeId: cursor },
      nextRunAt: heldReason ? null : now,
      heldReason,
      heldAt: heldReason ? now : null,
      windowExemptUntil: null,
      leaseId: null,
      leaseUntil: null,
      pendingSend: null,
      sentItems: [],
      usedInsightIds: [],
      failures: 0,
      log: [{ at: now, event: "enrolled", detail: `${a.source} · ${mode}${heldReason ? ` · waiting (${heldReason.replace(/_/g, " ")})` : ""}` }],
      ...(a.rehearsal ? { rehearsal: true } : {}),
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    if (err instanceof TenantIsolationError) return { outcome: "duplicate", enrolmentId: id };
    throw err;
  }

  await repo.lifecycleCounters
    .upsert(
      counterDocId(journey.id, nowMs),
      () => ({ journeyId: journey.id, day: utcDayKey(nowMs), sends: 0, enrolments: 1, ttlAt: new Date(nowMs + COUNTER_TTL_MS) }),
      (cur) => ({ enrolments: (cur.enrolments ?? 0) + 1 }),
    )
    .catch((err) => {
      console.warn(`[lifecycle] waitlist enrolment counter failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    });
  return { outcome: "enrolled", enrolmentId: id, held: heldReason !== null };
}

export interface WaitlistReleaseSummary {
  /** Back in the queue; each gets their next email. */
  released: number;
  /** Held longer than WAITLIST_HOLD_MAX_AGE_DAYS: left the journey. */
  expired: number;
}

/**
 * Before a paused waitlist journey is turned on: the people whose next email came due longer ago than
 * WAITLIST_HOLD_MAX_AGE_DAYS leave it. The runner parks people as they come due, but it didn't run
 * while the brand was stopped, and whoever isn't parked yet would get theirs the moment the journey is
 * on. Says how many.
 */
export async function endLongOverdueWaitlistEnrolments(ctx: TenantContext, journeyId: string, opts: { now?: number; db?: FirestoreLike } = {}): Promise<number> {
  const now = opts.now ?? Date.now();
  const at = new Date(now).toISOString();
  const tooOld = new Date(now - WAITLIST_HOLD_MAX_AGE_DAYS * DAY_MS).toISOString();
  const repo = forTenant(ctx, opts.db);
  const overdue = (e: Pick<WaitlistEnrolment, "status" | "heldReason" | "nextRunAt" | "leaseUntil">) =>
    e.status === "active" && !e.heldReason && typeof e.nextRunAt === "string" && e.nextRunAt < tooOld && !(typeof e.leaseUntil === "string" && e.leaseUntil > at);
  let ended = 0;
  for (let last: string | null = null; ; ) {
    const page: Array<Pick<WaitlistEnrolment, "id" | "status" | "heldReason" | "nextRunAt" | "leaseUntil">> = await repo.waitlistEnrolments.findFields(["status", "heldReason", "nextRunAt", "leaseUntil"], {
      where: [
        ["journeyId", "==", journeyId],
        ["status", "==", "active"],
      ],
      orderBy: [["__name__", "asc"]],
      limit: PAGE,
      ...(last ? { startAfter: [last] } : {}),
    });
    for (const e of page.filter(overdue)) {
      if (await repo.waitlistEnrolments.claim(e.id, (cur) => (overdue(cur) ? { status: "exited" as const, stopReason: "hold_expired", cursor: null, nextRunAt: null, updatedAt: at } : null))) ended += 1;
    }
    if (page.length < PAGE) return ended;
    last = page[page.length - 1]!.id;
  }
}

/**
 * Release a waitlist journey's parked people once it's live again and the launch
 * isn't archived: back into the queue, paced at one tick's worth at a time so a
 * big resume can't crowd out the tenant's other journeys. Idempotent. `goOn` is
 * asked before each; a no leaves the rest parked.
 */
export async function releaseHeldWaitlistEnrolments(
  ctx: TenantContext,
  journey: Pick<LifecycleJourney, "id" | "status">,
  opts: { now?: number; db?: FirestoreLike; goOn?: () => boolean } = {},
): Promise<WaitlistReleaseSummary> {
  const summary: WaitlistReleaseSummary = { released: 0, expired: 0 };
  if (journey.status !== "active") return summary;
  const now = opts.now ?? Date.now();
  const stamp = new Date(now).toISOString();
  const repo = forTenant(ctx, opts.db);
  let slot = 0;
  for (const reason of ["journey_paused", "launch_archived"] as const) {
    for (let page = 0; page < 10_000; page += 1) {
      const held: WaitlistEnrolment[] = await repo.waitlistEnrolments.find({
        where: [
          ["journeyId", "==", journey.id],
          ["heldReason", "==", reason],
        ],
        limit: PAGE,
      });
      if (held.length === 0) break;
      held.sort((x, y) => (x.heldAt ?? "").localeCompare(y.heldAt ?? ""));
      for (const e of held) {
        if (opts.goOn && !opts.goOn()) return summary;
        const expired = e.heldAt ? now - Date.parse(e.heldAt) > WAITLIST_HOLD_MAX_AGE_DAYS * DAY_MS : false;
        const ok = await repo.waitlistEnrolments.claim(e.id, (cur) => {
          if (cur.heldReason !== reason || cur.status !== "active") return null;
          if (expired) {
            return {
              status: "exited" as const,
              stopReason: "hold_expired",
              heldReason: null,
              cursor: null,
              nextRunAt: null,
              updatedAt: stamp,
            };
          }
          return {
            heldReason: null,
            heldAt: null,
            nextRunAt: new Date(now + Math.floor(slot / WAITLIST_DUE_LIMIT) * TICK_MS).toISOString(),
            updatedAt: stamp,
          };
        });
        if (!ok) continue;
        if (expired) summary.expired += 1;
        else {
          summary.released += 1;
          slot += 1;
        }
      }
      if (held.length < PAGE) break;
    }
  }
  return summary;
}

/**
 * Let go of whoever is still parked in a waitlist journey that is on. Turning one on lets everyone go,
 * but a run that was under way goes on parking people, and a press that fails half way leaves some of
 * them. The worker asks this after its own run, so nobody waits for good in a journey that says it is on.
 */
export async function releaseLeftParked(ctx: TenantContext, journeys: readonly LifecycleJourney[], opts: { now?: number; db?: FirestoreLike; goOn?: () => boolean } = {}): Promise<void> {
  for (const journey of journeys) {
    if (journey.status !== "active" || journey.audience?.kind !== "waitlist") continue;
    if (opts.goOn && !opts.goOn()) return;
    if (!(await countHeldWaitlistEnrolments(ctx, journey.id, opts.db))) continue;
    // An archived launch holds its people whatever its journey says.
    const campaign = await forTenant(ctx, opts.db).campaigns.getById(journey.audience.campaignId);
    if (!campaign || campaign.archivedAt) continue;
    const left = await releaseHeldWaitlistEnrolments(ctx, journey, opts);
    console.warn("[lifecycle] people were still parked in a waitlist journey that is on", { tenantId: ctx.tenantId, journeyId: journey.id, ...left });
  }
}

/** How many people are waiting in a launch's paused waitlist journey (equality-only count). */
export async function countHeldWaitlistEnrolments(ctx: TenantContext, journeyId: string, db?: FirestoreLike): Promise<number> {
  const repo = forTenant(ctx, db);
  const [paused, archived] = await Promise.all([
    repo.waitlistEnrolments.count([
      ["journeyId", "==", journeyId],
      ["heldReason", "==", "journey_paused"],
    ]),
    repo.waitlistEnrolments.count([
      ["journeyId", "==", journeyId],
      ["heldReason", "==", "launch_archived"],
    ]),
  ]);
  return paused + archived;
}

/**
 * Since when somebody who joined a launch can have been left out of its journey here: its first publish, which
 * asked about everyone before. While the launch was back on the original engine with nothing published there,
 * nobody emailed whoever joined. Past WAITLIST_HOLD_MAX_AGE_DAYS a welcome is too late. Null when its emails
 * go to no real person, or never have.
 */
export function leftOutSince(journey: Pick<LifecycleJourney, "publishedVersion" | "liveSince" | "deliveryMode"> | null, nowMs: number): string | null {
  if (!journey?.publishedVersion || !journey.liveSince || journey.deliveryMode !== "live") return null;
  const oldest = new Date(nowMs - WAITLIST_HOLD_MAX_AGE_DAYS * DAY_MS).toISOString();
  return journey.liveSince > oldest ? journey.liveSince : oldest;
}

/** How many of a launch's verified signups joined after that and are in neither engine's journey. */
export async function countLeftOut(ctx: TenantContext, campaignId: string, since: string, db?: FirestoreLike): Promise<number> {
  const people = await forTenant(ctx, db).signups.findFields(["createdAt", "email", "journeyEngine", "unsubscribedAt"], {
    where: [
      ["campaignId", "==", campaignId],
      ["status", "==", "verified_active"],
    ],
  });
  return people.filter((s) => s.createdAt > since && s.email && !s.journeyEngine && !s.unsubscribedAt).length;
}

/**
 * Enrol a launch's existing verified signups (a launch that never ran on the
 * original engine, on its first publish), or those its backfill's `since` reaches.
 * Resumable: stops at the deadline and leaves a cursor on the journey; the next
 * call carries on. Returns whether it finished.
 */
export async function backfillWaitlistJourney(
  ctx: TenantContext,
  a: { journey: LifecycleJourney; version: LifecycleVersion; campaign: Campaign },
  deps: { db?: FirestoreLike; now?: () => number; deadlineAt?: number } = {},
): Promise<{ enrolled: number; done: boolean }> {
  const clock = deps.now ?? Date.now;
  const deadline = deps.deadlineAt ?? clock() + 20_000;
  const repo = forTenant(ctx, deps.db);
  const fresh = await repo.lifecycleJourneys.getById(a.journey.id);
  if (!fresh || fresh.backfill?.status === "done") return { enrolled: 0, done: true };
  const { cursor = null, since = null } = fresh.backfill ?? {};
  // Equality-only (no composite index); processed in id order so a cursor resumes it.
  const people = (
    await repo.signups.find({
      where: [
        ["campaignId", "==", a.campaign.id],
        ["status", "==", "verified_active"],
      ],
    })
  )
    .filter((s) => (cursor === null || s.id > cursor) && (since === null || s.createdAt > since))
    .sort((x, y) => x.id.localeCompare(y.id));

  let enrolled = 0;
  let last = cursor;
  let done = true;
  for (const signup of people) {
    if (clock() >= deadline) {
      done = false;
      break;
    }
    const r = await enrolWaitlistSignup(
      ctx,
      { journey: fresh, version: a.version, campaign: a.campaign, signup, source: "backfill" },
      { db: deps.db, nowMs: clock() },
    );
    if (r.outcome === "enrolled") enrolled += 1;
    last = signup.id;
  }
  await repo.lifecycleJourneys.update(a.journey.id, {
    backfill: {
      ...(since ? { since } : {}),
      status: done ? "done" : "running",
      cursor: last,
      enrolled: (fresh.backfill?.enrolled ?? 0) + enrolled,
      updatedAt: new Date(clock()).toISOString(),
    },
  });
  return { enrolled, done };
}
