import { createHash } from "node:crypto";
import { forTenant, TenantIsolationError, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { ConsentPolicy, ProductConnection } from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";
import type { LifecycleJourney, LifecycleSettings, LifecycleVersion } from "@/lib/types/lifecycle";
import { RESERVED_EVENTS } from "@/lib/connect/protocol";
import { isLifecycleConsentAtSendEnabled, isLifecycleGoLiveSweepEnabled, lifecycleModeCeiling } from "./flags";
import { entryCursor } from "./planner";
import { allowsMarketing, isTestRecipient, lowestMode } from "./policy";
import { isEntitiesEnabled } from "@/lib/connect/v2/flags";
import { DATE_PASSED_EVENT, dateStartOf, JOURNEY_ABOUT_DEFAULT, JOURNEY_COMPLETED_EVENT, type JourneyAbout } from "@/lib/types/lifecycle";
import { enrolTargets } from "./entities";
import { isOntologyPersonIdsEnabled } from "@/lib/ontology/flags";
import { personIdForProductUser, personStamp } from "@/lib/ontology/personRef";

/**
 * Enrolment: a product user entering a published lifecycle journey. The
 * enrolment document IS the runner's queue item, created atomically with a
 * deterministic id per (journey, user) — so a user enters a journey at most
 * once, however many times the trigger event arrives (re-entry: never).
 *
 * The one exception is a journey that starts when a date passes and lets people
 * enter again (./dateStart.ts): its ids also carry the date entered on, so a new
 * quiet spell is a new entry and the same one never is.
 */

const DAY_MS = 86_400_000;
export const COUNTER_TTL_MS = 40 * DAY_MS;

export function enrolmentDocId(journeyId: string, productUserId: string): string {
  return `enr_${createHash("sha256").update(`${journeyId}\n${productUserId}`).digest("hex").slice(0, 40)}`;
}

/** A journey's "About" setting as enrolment reads it (the person, when entities are off). */
export function aboutOf(version: Pick<LifecycleVersion, "settings">): JourneyAbout {
  return isEntitiesEnabled() ? (version.settings.about ?? JOURNEY_ABOUT_DEFAULT) : JOURNEY_ABOUT_DEFAULT;
}

/**
 * The enrolment's id: one per person — or, for a journey about each entity, one per person and
 * entity. `dateAt` (see `reentryDateOf`): one per date entered on as well.
 */
export function enrolmentIdFor(journeyId: string, productUserId: string, about: JourneyAbout, entityId: string | null, dateAt?: string | null): string {
  const who = about.mode === "each" && entityId ? `${productUserId}#${entityId}` : productUserId;
  return enrolmentDocId(journeyId, dateAt ? `${who}@${dateAt}` : who);
}

/**
 * The date an entry's id carries: the date entered on (UTC ISO), for a journey that starts when a
 * date passes and lets people enter again. Null for every other journey — one entry per person.
 */
export function reentryDateOf(version: Pick<LifecycleVersion, "settings">, dateAt: string | null | undefined): string | null {
  const start = dateStartOf(version.settings);
  return start && start.reenterAfterDays !== null && dateAt ? dateAt : null;
}

/** UTC day key for the daily counters, e.g. "20260921". */
export function utcDayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
}

export function counterDocId(journeyId: string, ms: number): string {
  return `${journeyId}_${utcDayKey(ms)}`;
}

export function versionDocId(journeyId: string, version: number): string {
  return `${journeyId}_v${version}`;
}

export type EnrolOutcome =
  | { outcome: "enrolled"; enrolmentId: string }
  | { outcome: "duplicate"; enrolmentId: string }
  | { outcome: "skipped"; reason: string };

export async function enrolUser(
  ctx: TenantContext,
  a: {
    journey: LifecycleJourney;
    version: LifecycleVersion;
    user: ProductUser;
    source: "trigger" | "manual" | "backfill";
    /** When the journey clock starts (the trigger event's time). */
    anchorAt: string;
    requireApproval?: boolean;
    /** The connection's consent policy, when the caller has it (else read when a journey needs it). */
    consentPolicy?: ConsentPolicy;
    /** The entity this enrolment is about (a journey about each of them, or the trigger's). */
    entityId?: string | null;
    /** The journey they just finished, when this one continues from it (./chain.ts). */
    fromJourneyId?: string | null;
    /** The date they enter on, for a journey that starts when a date passes (./dateStart.ts). */
    dateAt?: string | null;
    /**
     * The journey's connection, when the caller holds it: the person on the enrolment is worked
     * out from it (ONTOLOGY_PERSON_IDS_ENABLED). Null when it is known to be missing. Left out,
     * it is read once, only while the switch is on.
     */
    connection?: Pick<ProductConnection, "kind" | "status"> | null;
  },
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<EnrolOutcome> {
  const nowMs = deps.nowMs ?? Date.now();
  const now = new Date(nowMs).toISOString();
  const { journey, version, user } = a;
  if (journey.status !== "active") return { outcome: "skipped", reason: "journey_not_active" };
  if (user.status !== "active") return { outcome: "skipped", reason: "user_deleted" };
  if (user.connectionId !== journey.connectionId) return { outcome: "skipped", reason: "wrong_connection" };
  // API v2: the product's own "never email" and opt-out apply to every journey.
  if (user.excluded) return { outcome: "skipped", reason: "excluded" };
  if (user.subscribed === false) return { outcome: "skipped", reason: "unsubscribed_in_product" };
  // The mode the runner will send in: capped by this environment's ceiling when going
  // live is swept (the sweep enrols real people once it's live; holding them would
  // send the whole sequence late).
  const mode = isLifecycleGoLiveSweepEnabled() ? lowestMode(journey.deliveryMode, lifecycleModeCeiling()) : journey.deliveryMode;
  if (mode === "test" && !isTestRecipient(journey, user)) {
    return { outcome: "skipped", reason: "not_a_test_recipient" };
  }
  const repo = forTenant(ctx, deps.db);
  // The connection, read at most once here, and only when the caller didn't pass what's needed.
  let read: ProductConnection | null | undefined;
  const readConnection = async () => (read === undefined ? (read = await repo.productConnections.getById(journey.connectionId)) : read);
  // A consent-only journey admits people whose consent (as the product sent it) allows marketing.
  if (isLifecycleConsentAtSendEnabled() && version.settings.entry?.requireMarketingConsent) {
    const policy = a.consentPolicy ?? (await readConnection())?.consentPolicy;
    if (!policy || !allowsMarketing(policy, user.consent?.basis)) return { outcome: "skipped", reason: "no_marketing_consent" };
  }

  const counterId = counterDocId(journey.id, nowMs);
  const counter = await repo.lifecycleCounters.getById(counterId);
  if ((counter?.enrolments ?? 0) >= journey.caps.enrolmentsPerDay) {
    console.warn(`[lifecycle] enrolment cap reached: ${ctx.tenantId}/${journey.id}`);
    if (a.source === "trigger") await lookTomorrow(ctx, { journey, version }, { db: deps.db, nowMs });
    return { outcome: "skipped", reason: "enrolment_cap" };
  }

  const id = enrolmentIdFor(journey.id, user.id, aboutOf(version), a.entityId ?? null, reentryDateOf(version, a.dateAt));
  const cursor = entryCursor(version.graph);
  // The person on the row. Callers pass the connection; reading it here is only a safety net.
  const connection = a.connection !== undefined ? a.connection : isOntologyPersonIdsEnabled() ? await readConnection() : null;
  const person = personIdForProductUser(ctx.tenantId, user, connection);
  try {
    await repo.lifecycleEnrolments.create(id, {
      journeyId: journey.id,
      versionId: version.id,
      connectionId: journey.connectionId,
      productUserId: user.id,
      externalUserId: user.externalUserId,
      ...personStamp(person),
      mode: journey.deliveryMode,
      status: cursor ? "active" : "completed",
      stopReason: null,
      source: a.source,
      requireApproval: a.requireApproval ?? a.source === "backfill",
      anchorAt: a.anchorAt,
      ...(a.fromJourneyId ? { fromJourneyId: a.fromJourneyId } : {}),
      ...(a.dateAt ? { dateAt: a.dateAt } : {}),
      entityId: a.entityId ?? null,
      lastSentAt: null,
      cursor: cursor ? { nodeId: cursor } : null,
      nextRunAt: cursor ? now : null,
      windowExemptUntil: null,
      leaseId: null,
      leaseUntil: null,
      pendingSend: null,
      sentItems: [],
      usedInsightIds: [],
      failures: 0,
      log: [{ at: now, event: "enrolled", detail: `${a.fromJourneyId ? "finished the journey before" : a.dateAt && a.source === "trigger" ? "date passed" : a.source} · ${journey.deliveryMode}` }],
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    if (err instanceof TenantIsolationError) return { outcome: "duplicate", enrolmentId: id };
    throw err;
  }

  await repo.lifecycleCounters
    .upsert(
      counterId,
      () => ({ journeyId: journey.id, day: utcDayKey(nowMs), sends: 0, enrolments: 1, ttlAt: new Date(nowMs + COUNTER_TTL_MS) }),
      (cur) => ({ enrolments: (cur.enrolments ?? 0) + 1 }),
    )
    .catch((err) => {
      console.warn(`[lifecycle] enrolment counter failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    });
  return { outcome: "enrolled", enrolmentId: id };
}

/**
 * Enrol one person — once per entity when the journey is about each of their
 * entities (none yet: no enrolment), else once. `triggerEntityId`: the entity the
 * trigger happened to, which a journey about each, or about "the trigger's", uses.
 */
export async function enrolPerson(
  ctx: TenantContext,
  a: Omit<Parameters<typeof enrolUser>[1], "entityId"> & { triggerEntityId?: string | null },
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<EnrolOutcome[]> {
  const { triggerEntityId, ...rest } = a;
  const out: EnrolOutcome[] = [];
  for (const entityId of enrolTargets(a.user, aboutOf(a.version), triggerEntityId)) {
    out.push(await enrolUser(ctx, { ...rest, entityId }, deps));
  }
  return out;
}

/** The sign-up window when no sign-up journey sets one (the trigger's default). */
export const DEFAULT_SIGNUP_WINDOW_HOURS = 72;

/**
 * How many hours after what starts it (a sign-up, an export) a journey still takes somebody: its
 * "Ignore events older than", or its "Stop after" when that is shorter. Past that they'd leave again
 * at once with no email, and nobody enters the same journey twice.
 */
export function entryWindowHours({ trigger, sendPolicy }: Pick<LifecycleSettings, "trigger" | "sendPolicy">): number {
  return sendPolicy.hardStopDays === null ? trigger.maxEventAgeHours : Math.min(trigger.maxEventAgeHours, sendPolicy.hardStopDays * 24);
}

/** The earliest sign-up a journey still takes somebody for now. */
export function lookFrom(version: Pick<LifecycleVersion, "settings">, nowMs: number): string {
  return new Date(nowMs - entryWindowHours(version.settings) * 3600_000).toISOString();
}

/**
 * Somebody signed up on a day a journey had taken in as many people as it may. With the look for people who
 * signed up (./goLive.ts) over, it begins again, so that they join the next day without their product having to
 * send them again. One that is still going on, or hasn't begun, reaches them as it is.
 */
export async function lookTomorrow(ctx: TenantContext, { journey, version }: { journey: Pick<LifecycleJourney, "id">; version: LifecycleVersion }, deps: { db?: FirestoreLike; nowMs: number }): Promise<void> {
  if (!isLifecycleGoLiveSweepEnabled() || version.settings.trigger.event !== RESERVED_EVENTS.signedUp) return;
  const updatedAt = new Date(deps.nowMs).toISOString();
  await forTenant(ctx, deps.db).lifecycleJourneys.claim(journey.id, ({ goLiveSweep: s }) => (s?.status === "done" ? { goLiveSweep: { ...s, status: "running", cursor: null, updatedAt, from: lookFrom(version, deps.nowMs) } } : null));
}

/**
 * How long after signing up a sign-up journey can still take someone: the
 * longest window among the journeys that start on `user.signed_up`, or 72 hours
 * when there are none.
 */
export function signupWindowHours(journeys: ReadonlyArray<{ version: LifecycleVersion }>): number {
  let hours = 0;
  for (const { version } of journeys) {
    if (version.settings.trigger.event === RESERVED_EVENTS.signedUp) hours = Math.max(hours, entryWindowHours(version.settings));
  }
  return hours || DEFAULT_SIGNUP_WINDOW_HOURS;
}

/** Whether someone's sign-up window has passed, counted from `signedUpAt` (else when we first heard of them). */
export function pastSignupWindow(user: Pick<ProductUser, "signedUpAt" | "firstSeenAt">, windowHours: number, nowMs: number): boolean {
  const from = Date.parse(user.signedUpAt ?? user.firstSeenAt);
  return !Number.isFinite(from) || nowMs - from > windowHours * 3600_000;
}

/** What the trigger paths need from the connection (its consent policy saves a read; its kind finds the person). */
export type EnrolConnection = Pick<ProductConnection, "id" | "status" | "kind"> & Partial<Pick<ProductConnection, "consentPolicy">>;

/** Active journeys on a connection, each with its published version. */
export async function activeJourneysFor(
  ctx: TenantContext,
  connectionId: string,
  db?: FirestoreLike,
): Promise<Array<{ journey: LifecycleJourney; version: LifecycleVersion }>> {
  const repo = forTenant(ctx, db);
  const journeys = await repo.lifecycleJourneys.find({
    where: [
      ["connectionId", "==", connectionId],
      ["status", "==", "active"],
    ],
    limit: 20,
  });
  const out: Array<{ journey: LifecycleJourney; version: LifecycleVersion }> = [];
  for (const journey of journeys) {
    if (!journey.publishedVersion) continue;
    const version = await repo.lifecycleVersions.getById(versionDocId(journey.id, journey.publishedVersion));
    if (version) out.push({ journey, version });
  }
  return out;
}

/**
 * API v2: enrol users in the active sign-up journeys (triggered by
 * `user.signed_up`) whose window their `signedUpAt` is still inside. It runs on
 * EVERY write, so a retry, a late write, or a journey that goes live later still
 * enrols the people inside its window — and it's idempotent (one enrolment per
 * journey and user). Best-effort per user, like enrolOnEvents.
 */
export async function enrolOnSignup(
  ctx: TenantContext,
  connection: EnrolConnection,
  users: ProductUser[],
  deps: { db?: FirestoreLike; nowMs?: number; journeys?: Array<{ journey: LifecycleJourney; version: LifecycleVersion }> } = {},
): Promise<{ enrolled: number }> {
  const candidates = users.filter((u) => u.status === "active" && u.signedUpAt);
  if (candidates.length === 0 || connection.status !== "active") return { enrolled: 0 };
  const nowMs = deps.nowMs ?? Date.now();
  const journeys = (deps.journeys ?? (await activeJourneysFor(ctx, connection.id, deps.db))).filter(
    ({ version }) => version.settings.trigger.event === RESERVED_EVENTS.signedUp,
  );
  const repo = forTenant(ctx, deps.db);
  let enrolled = 0;
  for (const user of candidates) {
    const signedUpMs = Date.parse(user.signedUpAt!);
    for (const { journey, version } of journeys) {
      if (nowMs - signedUpMs > entryWindowHours(version.settings) * 3600_000) continue;
      try {
        const about = aboutOf(version);
        for (const entityId of enrolTargets(user, about)) {
          // Already in: one read, no write (this runs on every write for the whole window).
          if (await repo.lifecycleEnrolments.getById(enrolmentIdFor(journey.id, user.id, about, entityId))) continue;
          const r = await enrolUser(
            ctx,
            { journey, version, user, source: "trigger", anchorAt: user.signedUpAt!, consentPolicy: connection.consentPolicy, entityId, connection },
            { db: deps.db, nowMs },
          );
          if (r.outcome === "enrolled") enrolled += 1;
        }
      } catch (err) {
        const m = err instanceof Error ? err.message.slice(0, 200) : "error";
        console.error(`[lifecycle] sign-up enrol failed ${ctx.tenantId}/${journey.id}/${user.id}: ${m}`);
      }
    }
  }
  return { enrolled };
}

export interface TriggerEvent {
  user: ProductUser;
  event: string;
  /** The event's own time (UTC ISO). */
  timestamp: string;
  /** The entity it happened to (API v2 `entities`), when there is one. */
  entityId?: string | null;
}

/**
 * The ingest hook: enrol users whose event just triggered an active journey on
 * this connection. Events older than the journey takes (entryWindowHours, e.g. a
 * backfill replay) don't enrol. Best-effort per user — one failure never fails
 * the ingest batch (it's logged; a manual enrol can repair it).
 */
export async function enrolOnEvents(
  ctx: TenantContext,
  connection: EnrolConnection,
  events: TriggerEvent[],
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<{ enrolled: number }> {
  if (events.length === 0 || connection.status !== "active") return { enrolled: 0 };
  const nowMs = deps.nowMs ?? Date.now();
  const journeys = await activeJourneysFor(ctx, connection.id, deps.db);
  let enrolled = 0;
  for (const e of events) {
    for (const { journey, version } of journeys) {
      const trigger = version.settings.trigger;
      // A journey that continues from another is started by the runner (./chain.ts), and one that
      // starts when a date passes by the daily check (./dateStart.ts): never by an event.
      if (trigger.event === JOURNEY_COMPLETED_EVENT || trigger.event === DATE_PASSED_EVENT || trigger.event !== e.event) continue;
      if (nowMs - Date.parse(e.timestamp) > entryWindowHours(version.settings) * 3600_000) continue;
      try {
        const rs = await enrolPerson(
          ctx,
          { journey, version, user: e.user, source: "trigger", anchorAt: e.timestamp, consentPolicy: connection.consentPolicy, triggerEntityId: e.entityId ?? null, connection },
          { db: deps.db, nowMs },
        );
        enrolled += rs.filter((r) => r.outcome === "enrolled").length;
      } catch (err) {
        const m = err instanceof Error ? err.message.slice(0, 200) : "error";
        console.error(`[lifecycle] enrol failed ${ctx.tenantId}/${journey.id}/${e.user.id}: ${m}`);
      }
    }
  }
  return { enrolled };
}
