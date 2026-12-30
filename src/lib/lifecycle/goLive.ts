import { forTenant, type TenantContext } from "@/lib/tenant";
import type { WhereClause } from "@/lib/tenant/repository";
import type { FirestoreLike } from "@/lib/tenant/types";
import { RESERVED_EVENTS } from "@/lib/connect/protocol";
import { continuesFromId, dateStartOf, startsOnDate, type LifecycleJourney, type LifecycleVersion } from "@/lib/types/lifecycle";
import type { ProductConnection } from "@/lib/types/productConnection";
import { aboutOf, counterDocId, enrolmentIdFor, enrolUser, entryWindowHours, lookFrom, lookTomorrow, versionDocId } from "./enrol";
import { enrolTargets } from "./entities";
import { isLifecycleDateStartEnabled, isLifecycleGoLiveSweepEnabled, lifecycleModeCeiling } from "./flags";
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
 * rest the next day, from the top, since people who signed up meanwhile are over that line too, and
 * as far back as when it began, so nobody drops out of reach while they wait their turn. Whoever signs
 * up on a full day, with no sweep going on, has it begin again (./enrol.ts, lookTomorrow).
 */

/** Users per page. A batch write gives at most 100 users the same `lastSeenAt`, so a page always gets past a tie. */
const PAGE = 500;
const DAY_MS = 24 * 3600_000;
/** How long somebody may wait their turn in a journey with no last day: as long as the longest one there is. */
const LONGEST_DAYS = 60;

type Sweep = NonNullable<LifecycleJourney["goLiveSweep"]>;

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
      await repo.lifecycleJourneys.update(journey.id, { goLiveSweep: { status: "done", cursor: null, enrolled: journey.goLiveSweep?.enrolled ?? 0, updatedAt: new Date(deps.now()).toISOString() } });
      continue;
    }
    // Nobody goes into a paused product's journeys, however they'd come (./enrol.ts). It looks once that is on again.
    const connection = await repo.productConnections.getById(journey.connectionId);
    if (connection?.status !== "active") continue;
    const begun = journey.goLiveSweep ?? (await begin(ctx, journey, version, deps));
    if (!begun || (await isDayFull(ctx, journey, deps))) continue;
    out.journeys += 1;
    out.enrolled += await sweepJourney(ctx, { journey, version, connection, begun }, deps);
  }
  return out;
}

/** Begin a journey's sweep: from here on it reaches as far back as it does now, whenever it gets to people. Null when somebody has just changed it. */
async function begin(ctx: TenantContext, journey: LifecycleJourney, version: LifecycleVersion, deps: { db?: FirestoreLike; now: () => number }): Promise<Sweep | null> {
  const nowMs = deps.now();
  const sweep: Sweep = { status: "running", cursor: null, enrolled: 0, updatedAt: new Date(nowMs).toISOString(), from: lookFrom(version, nowMs) };
  const begun = await forTenant(ctx, deps.db).lifecycleJourneys.claim(journey.id, (cur) => (cur.status === "active" && !cur.goLiveSweep ? { goLiveSweep: sweep } : null));
  return begun && sweep;
}

/** Whether a journey has taken in as many people today as it may. */
async function isDayFull(ctx: TenantContext, journey: LifecycleJourney, deps: { db?: FirestoreLike; now: () => number }): Promise<boolean> {
  const today = await forTenant(ctx, deps.db).lifecycleCounters.getById(counterDocId(journey.id, deps.now()));
  return (today?.enrolments ?? 0) >= journey.caps.enrolmentsPerDay;
}

/** A paused product is turned on again: its journeys look once more for the people who signed up meanwhile. */
export async function lookAgain(ctx: TenantContext, connectionId: string, db?: FirestoreLike): Promise<void> {
  const repo = forTenant(ctx, db);
  const journeys = await repo.lifecycleJourneys.find({ where: [["connectionId", "==", connectionId], ["status", "==", "active"]], limit: 100 });
  await Promise.all(journeys.filter((j) => j.goLiveSweep).map((j) => repo.lifecycleJourneys.update(j.id, { goLiveSweep: null })));
}

/** What turning a paused journey on again does for whoever would have joined it meanwhile, by what starts it. */
export type OnResume =
  /** It looks back so many hours for who signed up, and takes so many a day. Null hours: this copy doesn't look (LIFECYCLE_GO_LIVE_SWEEP). */
  | { start: "signup"; hours: number | null; perDay: number }
  /** Its daily check still finds whoever passed the date, for so many days (./dateStart.ts). */
  | { start: "date"; days: number }
  /** Finishing another journey hands people on at that moment, and never again (./chain.ts). That journey's name, when it is known. */
  | { start: "journey"; name: string | null }
  /** Something people do starts it, and when each of them did it isn't kept by journey. */
  | { start: "event" };

/** That, for the words on its page. Null when it isn't live, or can't take anybody in. `nameOf` names a journey by its id. */
export function onResume(journey: LifecycleJourney, version: LifecycleVersion | null, nameOf: (journeyId: string) => string | undefined = () => undefined): OnResume | null {
  if (!version || lowestMode(journey.deliveryMode, lifecycleModeCeiling()) !== "live") return null;
  const { settings } = version;
  if (settings.trigger.event === RESERVED_EVENTS.signedUp) {
    return { start: "signup", hours: isLifecycleGoLiveSweepEnabled() ? entryWindowHours(settings) : null, perDay: journey.caps.enrolmentsPerDay };
  }
  if (startsOnDate(settings)) {
    const date = dateStartOf(settings);
    return date && isLifecycleDateStartEnabled() ? { start: "date", days: date.windowDays } : null;
  }
  const before = continuesFromId(settings);
  return before ? { start: "journey", name: nameOf(before) ?? null } : { start: "event" };
}

async function sweepJourney(
  ctx: TenantContext,
  { journey, version, connection, begun }: { journey: LifecycleJourney; version: LifecycleVersion; connection: ProductConnection; begun: Sweep },
  deps: { db?: FirestoreLike; now: () => number; deadlineMs: number; pageSize?: number },
): Promise<number> {
  const repo = forTenant(ctx, deps.db);
  const pageSize = deps.pageSize ?? PAGE;
  const { from = lookFrom(version, deps.now()) } = begun;
  // Past their last day they'd leave again at once with no email (entryWindowHours).
  const staysMs = (version.settings.sendPolicy.hardStopDays ?? LONGEST_DAYS) * DAY_MS;
  const isInReach = (signedUpAt: string, nowMs: number) => Date.parse(signedUpAt) >= Date.parse(from) && nowMs - Date.parse(signedUpAt) <= staysMs;
  const oldest = new Date(Math.max(Date.parse(from), deps.now() - staysMs)).toISOString();
  let { cursor, enrolled } = begun;
  let added = 0;
  let last = begun;
  /** Note how far it got. False when somebody has turned the journey off and on meanwhile: the next run begins again. */
  const note = async (status: Sweep["status"], at: string | null) => {
    const next: Sweep = { status, cursor: at, enrolled, updatedAt: new Date(deps.now()).toISOString(), from };
    const isStill = await repo.lifecycleJourneys.claim(journey.id, ({ goLiveSweep: s }) => (s?.updatedAt === last.updatedAt && s.status === last.status && s.cursor === last.cursor ? { goLiveSweep: next } : null));
    last = next;
    return Boolean(isStill);
  };
  const finish = () => {
    if (added > 0) console.log(`[lifecycle] go-live sweep ${ctx.tenantId}/${journey.id}: enrolled ${added}`);
    return added;
  };
  while (deps.now() < deps.deadlineMs) {
    const where: WhereClause[] = [
      ["connectionId", "==", journey.connectionId],
      ["lastSeenAt", ">=", oldest],
      ...(cursor ? [["lastSeenAt", "<=", cursor] as WhereClause] : []),
    ];
    const page = await repo.productUsers.find({ where, orderBy: [["lastSeenAt", "desc"]], limit: pageSize });
    for (const user of page) {
      const nowMs = deps.now();
      if (user.status !== "active" || !user.signedUpAt || !isInReach(user.signedUpAt, nowMs)) continue;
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
    const end = page.at(-1)?.lastSeenAt ?? null;
    // Inclusive cursor: the page's last lastSeenAt is read again next time. Never stall on one value.
    cursor = finished || !end ? null : end === cursor ? new Date(Date.parse(end) - 1).toISOString() : end;
    if (!(await note(finished ? "done" : "running", cursor))) break;
    if (finished) {
      // Its last people filled the day: somebody may have signed up just now and met a full one, while it still ran.
      if (await isDayFull(ctx, journey, deps)) await lookTomorrow(ctx, { journey, version }, { db: deps.db, nowMs: deps.now() });
      break;
    }
  }
  return finish();
}
