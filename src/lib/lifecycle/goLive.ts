import { forTenant, type TenantContext } from "@/lib/tenant";
import type { WhereClause } from "@/lib/tenant/repository";
import type { FirestoreLike } from "@/lib/tenant/types";
import { RESERVED_EVENTS } from "@/lib/connect/protocol";
import type { LifecycleJourney, LifecycleVersion } from "@/lib/types/lifecycle";
import type { ProductConnection } from "@/lib/types/productConnection";
import { aboutOf, counterDocId, enrolmentIdFor, enrolUser, entryWindowHours, versionDocId } from "./enrol";
import { enrolTargets } from "./entities";
import { isLifecycleGoLiveSweepEnabled, lifecycleModeCeiling } from "./flags";
import { lowestMode } from "./policy";

/**
 * Going live (LIFECYCLE_GO_LIVE_SWEEP): when a product sign-up journey can first
 * email everyone — its own mode or the environment's ceiling rose to live — enrol
 * the people whose `signedUpAt` is still inside its window, so the product never
 * has to resend them. The tick notices the change, which covers a journey going
 * live and a ceiling lifting alike.
 *
 * It reads the connection's users by `lastSeenAt` (the existing index): anyone who
 * signed up inside the window was seen inside it. Pages resume from a cursor on the
 * journey, and enrolment is idempotent, so re-reading the edge of a page is safe.
 * Dropping below live clears the marker, so the next go-live sweeps again. So does
 * turning a journey on after a pause (./service.ts), or its product (lookAgain):
 * nobody goes in while either is paused.
 *
 * A journey takes so many people a day (its cap). With a day's full, the sweep goes on with the
 * rest the next day, from the top, since people who signed up meanwhile are over that line too.
 */

/** Users per page. A batch write gives at most 100 users the same `lastSeenAt`, so a page always gets past a tie. */
const PAGE = 500;

export interface GoLiveSweepResult {
  /** Journeys that swept this tick. */
  journeys: number;
  enrolled: number;
}

export async function sweepGoLive(
  ctx: TenantContext,
  deps: { db?: FirestoreLike; now: () => number; deadlineMs: number; pageSize?: number },
): Promise<GoLiveSweepResult> {
  const repo = forTenant(ctx, deps.db);
  const out: GoLiveSweepResult = { journeys: 0, enrolled: 0 };
  const journeys = await repo.lifecycleJourneys.find({ where: [["status", "==", "active"]], limit: 100 });
  for (const journey of journeys) {
    if (journey.audience?.kind === "waitlist" || !journey.connectionId || !journey.publishedVersion) continue;
    if (lowestMode(journey.deliveryMode, lifecycleModeCeiling()) !== "live") {
      if (journey.goLiveSweep) await repo.lifecycleJourneys.update(journey.id, { goLiveSweep: null });
      continue;
    }
    if (journey.goLiveSweep?.status === "done") continue;
    if (deps.now() >= deps.deadlineMs) break;
    const version = await repo.lifecycleVersions.getById(versionDocId(journey.id, journey.publishedVersion));
    if (!version) continue;
    if (version.settings.trigger.event !== RESERVED_EVENTS.signedUp) {
      // Nothing to sweep (milestone and opt-in times aren't indexed per user); don't look again until it drops below live.
      await repo.lifecycleJourneys.update(journey.id, { goLiveSweep: done(journey, 0, deps.now()) });
      continue;
    }
    // Nobody goes into a paused product's journeys, however they'd come (./enrol.ts). It looks once that is on again.
    const connection = await repo.productConnections.getById(journey.connectionId);
    if (connection?.status !== "active") continue;
    const today = await repo.lifecycleCounters.getById(counterDocId(journey.id, deps.now()));
    if ((today?.enrolments ?? 0) >= journey.caps.enrolmentsPerDay) continue;
    out.journeys += 1;
    out.enrolled += await sweepJourney(ctx, journey, version, connection, deps);
  }
  return out;
}

/** A paused product is turned on again: its journeys look once more for the people who signed up meanwhile. */
export async function lookAgain(ctx: TenantContext, connectionId: string, db?: FirestoreLike): Promise<void> {
  const repo = forTenant(ctx, db);
  const journeys = await repo.lifecycleJourneys.find({ where: [["connectionId", "==", connectionId], ["status", "==", "active"]], limit: 100 });
  await Promise.all(journeys.filter((j) => j.goLiveSweep).map((j) => repo.lifecycleJourneys.update(j.id, { goLiveSweep: null })));
}

/** What turning a paused journey for new users on again does. */
export interface OnResume {
  /** How many hours back it looks for who signed up meanwhile. Null where this copy doesn't look (LIFECYCLE_GO_LIVE_SWEEP). */
  hours: number | null;
  /** How many people it takes a day. */
  perDay: number;
  /** How many days after signing up somebody leaves it, emails left or not. */
  stopDays: number | null;
}

/** That, for the words on its page. Null for a journey that starts on something else, or isn't live. */
export function onResume(journey: LifecycleJourney, version: LifecycleVersion | null): OnResume | null {
  if (version?.settings.trigger.event !== RESERVED_EVENTS.signedUp || lowestMode(journey.deliveryMode, lifecycleModeCeiling()) !== "live") return null;
  return {
    hours: isLifecycleGoLiveSweepEnabled() ? entryWindowHours(version.settings) : null,
    perDay: journey.caps.enrolmentsPerDay,
    stopDays: version.settings.sendPolicy.hardStopDays,
  };
}

function done(journey: LifecycleJourney, enrolled: number, nowMs: number): NonNullable<LifecycleJourney["goLiveSweep"]> {
  return { status: "done", cursor: null, enrolled: (journey.goLiveSweep?.enrolled ?? 0) + enrolled, updatedAt: new Date(nowMs).toISOString() };
}

async function sweepJourney(
  ctx: TenantContext,
  journey: LifecycleJourney,
  version: LifecycleVersion,
  connection: ProductConnection,
  deps: { db?: FirestoreLike; now: () => number; deadlineMs: number; pageSize?: number },
): Promise<number> {
  const repo = forTenant(ctx, deps.db);
  const pageSize = deps.pageSize ?? PAGE;
  const windowMs = entryWindowHours(version.settings) * 3600_000;
  const windowStart = new Date(deps.now() - windowMs).toISOString();
  let cursor = journey.goLiveSweep?.cursor ?? null;
  let enrolled = journey.goLiveSweep?.enrolled ?? 0;
  let added = 0;
  const note = (status: "running" | "done", from: string | null) =>
    repo.lifecycleJourneys.update(journey.id, { goLiveSweep: { status, cursor: from, enrolled, updatedAt: new Date(deps.now()).toISOString() } });
  const finish = () => {
    if (added > 0) console.log(`[lifecycle] go-live sweep ${ctx.tenantId}/${journey.id}: enrolled ${added}`);
    return added;
  };
  while (deps.now() < deps.deadlineMs) {
    const where: WhereClause[] = [
      ["connectionId", "==", journey.connectionId],
      ["lastSeenAt", ">=", windowStart],
      ...(cursor ? [["lastSeenAt", "<=", cursor] as WhereClause] : []),
    ];
    const page = await repo.productUsers.find({ where, orderBy: [["lastSeenAt", "desc"]], limit: pageSize });
    for (const user of page) {
      const nowMs = deps.now();
      if (user.status !== "active" || !user.signedUpAt || nowMs - Date.parse(user.signedUpAt) > windowMs) continue;
      const about = aboutOf(version);
      for (const entityId of enrolTargets(user, about)) {
        // Already in: one read, no write.
        if (await repo.lifecycleEnrolments.getById(enrolmentIdFor(journey.id, user.id, about, entityId))) continue;
        const r = await enrolUser(ctx, { journey, version, user, source: "trigger", anchorAt: user.signedUpAt, entityId, connection }, { db: deps.db, nowMs });
        if (r.outcome === "enrolled") {
          enrolled += 1;
          added += 1;
        } else if (r.outcome === "skipped" && r.reason === "enrolment_cap") {
          await note("running", null);
          return finish();
        }
      }
    }
    const finished = page.length < pageSize;
    const last = page.at(-1)?.lastSeenAt ?? null;
    // Inclusive cursor: the page's last lastSeenAt is read again next time. Never stall on one value.
    cursor = finished || !last ? null : last === cursor ? new Date(Date.parse(last) - 1).toISOString() : last;
    await note(finished ? "done" : "running", cursor);
    if (finished) break;
  }
  return finish();
}
