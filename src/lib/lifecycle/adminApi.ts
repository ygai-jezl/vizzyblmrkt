import { followedByEmail, keepDraft, pairDraft } from "@/lib/aiDrafts/keep";
import { lifecycleDraftParts } from "@/lib/aiDrafts/places/journey";
import { lifecycleDraftId } from "@/lib/types/aiDraft";
import { z } from "zod";
import { translationsFeature } from "@/lib/i18n/translationsAdmin";
import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { continuesFromId, dateStartOf, type LifecycleEnrolment, type LifecycleJourney } from "@/lib/types/lifecycle";
import type { ConnectionCatalog, ProductConnection } from "@/lib/types/productConnection";
import type { Tenant } from "@/lib/types/tenant";
import { ConsentBasis } from "@/lib/types/productConnection";
import { zodReason } from "@/lib/connect/protocol";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { productUserDocId } from "@/lib/connect/profile";
import { fireSandboxEvent } from "@/lib/connect/sandbox";
import { environmentOf, productNameOf } from "@/lib/connect/environments";
import { NO_CATALOG, validateLifecycleDraft } from "./graph";
import { launchNewsletterOf } from "@/lib/newsletter/launch";
import { planTimeline, type PlannedStep, type PlanScenario } from "./planner";
import { completionMs, journeyTimeline, timelineText } from "./timeline";
import { chainView, journeysBefore, linkNextJourney, resolveUpstream, type RunningDesign } from "./chain";
import { personalOffsetMinutes, resolveTimezone } from "./sendWindow";
import {
  createLifecycleJourney,
  getLifecycleJourney,
  listLifecycleJourneys,
  publishLifecycleJourney,
  saveLifecycleDraft,
  setLifecycleJourneyStatus,
  updateLifecycleDelivery,
  type ServiceResult,
} from "./service";
import { enrolPerson, versionDocId } from "./enrol";
import { isEntitiesEnabled } from "@/lib/connect/v2/flags";
import { JOURNEY_ABOUT_DEFAULT } from "@/lib/types/lifecycle";
import { entityViewFor, kindLabel } from "./entities";
import { lifecycleSender } from "./policy";
import { isOrderGuardsEnabled } from "@/lib/guards/flags";
import {
  isLifecycleAiDraftsEnabled,
  isLifecycleChatAuthoringEnabled,
  isLifecycleConsentAtSendEnabled,
  isLifecycleDateStartEnabled,
  isLifecycleJourneyLinksEnabled,
  isLifecycleOptInAfterSignupEnabled,
  lifecycleModeCeiling,
  isLifecycleSendTrackingEnabled,
} from "./flags";
import { brandHasWhatsNewBlock } from "@/lib/whatsNew/access";
import { isPersonViewEnabled } from "@/lib/audience/flags";
import { isOntologyPersonIdsEnabled } from "@/lib/ontology/flags";
import { checkDatesNow, enrolOnDateByHand } from "./dateStart";
import { onResume } from "./goLive";
import { runEnrolmentNow, type RunnerDeps } from "./runner";
import { keptForJourney, skillsForPieces } from "@/lib/brandSkills/writers/forPieces";
import { NotSkillsSchema } from "@/lib/types/brandSkill";
import { architectAfter, architectLifecycleDraft, emailCount } from "./architect";
import { duplicateJourney, exportJourneyDocument, importJourneyDocument, type ExportWhich } from "./transfer";
import { resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import { inboxName, resolveFooterBrand, resolveSender } from "@/lib/email/sender";
import { resolveEmailStyle } from "@/lib/email/resolveEmailStyle";
import { paletteChips } from "@/components/admin/brand-kit/emailStyleForm";
import { countHeldWaitlistEnrolments } from "./waitlist/enrol";
import { runWaitlistEnrolmentNow } from "./waitlist/runner";
import { forgetLinesTurnedOn } from "./turnedDown";
import { setJourneyState } from "@/lib/journey/service";
import { closeDraft, memberOf } from "@/lib/agentRecord/record";
import { lifecycleDraftPrint } from "@/lib/agentRecord/fingerprints";

/**
 * The Lifecycle → Journeys admin API (thin routes in src/app/api/admin/lifecycle
 * call these). Each returns `{ status, body }`. Reads are open to members;
 * anything that changes state is admin-only (enforced by the route gate).
 */

export type ApiResult = { status: number; body: unknown };

const ok = (body: unknown, status = 200): ApiResult => ({ status, body });
const fail = (status: number, error: string, detail?: unknown): ApiResult => ({
  status,
  body: detail === undefined ? { error } : { error, detail },
});
function fromService<T>(r: ServiceResult<T>, map: (v: T) => unknown, status = 200): ApiResult {
  return r.ok ? ok(map(r.value), status) : fail(r.status, r.error, r.detail);
}

const DAY_MS = 86_400_000;

async function loadJourney(ctx: TenantContext, id: string, db?: FirestoreLike): Promise<LifecycleJourney | null> {
  const j = await getLifecycleJourney(ctx, id, db);
  return j && j.status !== "archived" ? j : null;
}

// ---- Journeys ----------------------------------------------------------------------------

export async function listJourneys(ctx: TenantContext, opts: { connectionId?: string }, db?: FirestoreLike): Promise<ApiResult> {
  const [journeys, connections] = await Promise.all([
    listLifecycleJourneys(ctx, opts, db),
    forTenant(ctx, db).productConnections.find({ limit: 100 }),
  ]);
  const names = new Map(connections.map((c) => [c.id, c.name]));
  const byId = new Map(connections.map((c) => [c.id, c]));
  // Waitlist journeys (engine move) belong to their launch, not a product.
  const listed = journeys.filter((j) => j.status !== "archived" && j.audience?.kind !== "waitlist");
  const links = isLifecycleJourneyLinksEnabled();
  return ok({
    ...(links ? { features: { journeyLinks: true } } : {}),
    journeys: listed.map((j) => ({
      id: j.id,
      name: j.name,
      connectionId: j.connectionId,
      connectionName: names.get(j.connectionId) ?? null,
      status: j.status,
      deliveryMode: j.deliveryMode,
      publishedVersion: j.publishedVersion,
      authoredBy: j.authoredBy,
      updatedAt: j.updatedAt,
      // Journey links: what it continues from, and its timeline for a journey that would follow it.
      ...(links ? { continuesFrom: linkedName(j, listed), timeline: timelineOf(j, byId.get(j.connectionId)) } : {}),
    })),
    connections: connections
      .filter((c) => c.status !== "revoked")
      .map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        stepCount: c.catalog.onboardingSteps.length,
        // Lets "Copy to…" offer "Promote to Production" between a product's environments.
        environment: c.kind === "custom" ? environmentOf(c) : null,
        product: productNameOf(c),
      })),
  });
}

/** The journey `j`'s draft continues from, by name (null = a product event starts it). */
function linkedName(j: LifecycleJourney, all: LifecycleJourney[]): { id: string; name: string | null } | null {
  const id = continuesFromId(j.draft.settings);
  return id ? { id, name: all.find((o) => o.id === id)?.name ?? null } : null;
}

/** A journey's timeline in numbers and in words (its draft, in its product's timezone). */
function timelineOf(j: Pick<LifecycleJourney, "draft">, connection: Pick<ProductConnection, "catalog" | "defaults"> | undefined) {
  if (!connection) return null;
  try {
    const t = journeyTimeline(j.draft, connection.catalog, { timezone: connection.defaults.timezone });
    return { ...t, text: timelineText(t) };
  } catch {
    return null; // a draft too broken to walk has no timeline
  }
}

export async function createJourney(ctx: TenantContext, input: unknown, db?: FirestoreLike): Promise<ApiResult> {
  return fromService(await createLifecycleJourney(ctx, input, { db }), (v) => v, 201);
}

/**
 * What the journey editor's Email style section and its preview need: that it's on, that a
 * journey's gradient and header text draw (header options), the brand's colours as quick picks,
 * and the name a band falls back on, as resolveJourneyEmailStyle has it.
 */
function journeyStyleDetail(tenant: Tenant | null) {
  return {
    features: { journeyEmailStyle: true, emailHeaderOptions: true },
    journeyStyle: { palette: paletteChips(tenant?.brandKit), fallbackName: resolveFooterBrand(tenant, null) },
  };
}

export async function getJourneyDetail(ctx: TenantContext, id: string, db?: FirestoreLike): Promise<ApiResult> {
  const journey = await loadJourney(ctx, id, db);
  if (!journey) return fail(404, "not_found");
  const repo = forTenant(ctx, db);
  if (journey.audience?.kind === "waitlist") {
    // A launch's welcome journey on the lifecycle engine (engine move): it sends
    // from the launch's sender (with its fallback), to the launch's signups.
    const [campaign, version, tenant, held, newsletter] = await Promise.all([
      repo.campaigns.getById(journey.audience.campaignId),
      journey.publishedVersion ? repo.lifecycleVersions.getById(versionDocId(id, journey.publishedVersion)) : null,
      getTenantById(ctx.tenantId, db).catch(() => null),
      countHeldWaitlistEnrolments(ctx, id, db).catch(() => 0),
      // The brand's one newsletter, for the End step's words (null with its switch off, or unread).
      launchNewsletterOf(ctx, journey.audience.campaignId, db).catch(() => null),
    ]);
    const sender = resolveSender(tenant, campaign);
    const own = journeyStyleDetail(tenant);
    return ok({
      journey,
      audience: "waitlist",
      connection: null,
      // Its idea says which product its weekly newsletter takes What's new from (Work task 39).
      launch: campaign
        ? { id: campaign.id, name: campaign.waitlistName || campaign.id, archived: Boolean(campaign.archivedAt), idea: campaign.idea ?? null, ...(newsletter ? { newsletter } : {}) }
        : null,
      held,
      // Past the last day of the version they're on somebody leaves, held or not: this one's, or an earlier one's.
      ...(held && version && (version.version > 1 || version.settings.sendPolicy.hardStopDays !== null) ? { mayEnd: true } : {}),
      version: version ? { version: version.version, publishedAt: version.publishedAt, publishedBy: version.publishedBy ?? null } : null,
      issues: validateLifecycleDraft(journey.draft, NO_CATALOG, { audience: "waitlist" }).issues,
      sender: { verified: true, fromEmail: sender.fromEmail ?? null, fromName: inboxName(tenant, sender) ?? null },
      // Previews wear what the send does: the launch's footer brand and the Email style.
      footerBrand: resolveFooterBrand(tenant, campaign),
      emailStyle: resolveEmailStyle(tenant),
      postalAddress: tenant?.emailSenderConfig?.postalAddress ?? null,
      modeCeiling: "live",
      features: {
        chatAuthoring: false,
        aiLines: false,
        consentAtSend: false,
        optInAfterSignup: false,
        entities: false,
        emailStyle: true,
        ...(translationsFeature(tenant) ? { translations: true } : {}),
        ...own.features,
      },
      journeyStyle: own.journeyStyle,
    });
  }
  const links = isLifecycleJourneyLinksEnabled();
  const [connection, version, tenant, siblings, upstream] = await Promise.all([
    repo.productConnections.getById(journey.connectionId),
    journey.publishedVersion ? repo.lifecycleVersions.getById(versionDocId(id, journey.publishedVersion)) : null,
    getTenantById(ctx.tenantId, db).catch(() => null),
    // Journey links: the product's other journeys, which this one can continue from or lead to.
    links ? repo.lifecycleJourneys.find({ where: [["connectionId", "==", journey.connectionId]], limit: 100 }) : [],
    resolveUpstream(ctx, journey, journey.draft.settings, db),
  ]);
  const sender = lifecycleSender(tenant, journey.draft.settings.sender);
  const own = journeyStyleDetail(tenant);
  const whatsNewBlock = await brandHasWhatsNewBlock(ctx, async () => tenant);
  const others = siblings.filter((o) => o.id !== id && o.status !== "archived" && o.audience?.kind !== "waitlist");
  const resume = journey.status === "paused" && connection?.status === "active" ? onResume(journey, version, (before) => siblings.find((o) => o.id === before)?.name) : null;
  return ok({
    journey,
    audience: "product",
    launch: null,
    ...(resume ? { resume } : {}),
    connection: connection
      ? {
          id: connection.id,
          name: connection.name,
          kind: connection.kind,
          status: connection.status,
          catalog: connection.catalog,
          linkDomains: connection.linkDomains,
          defaults: connection.defaults,
          contextConfigured: Boolean(connection.contextEndpoint?.enabled),
          sandboxUsers: (connection.sandbox?.users ?? []).map((u) => ({ userId: u.userId, email: u.email, firstName: u.firstName ?? null })),
        }
      : null,
    version: version ? { version: version.version, publishedAt: version.publishedAt, publishedBy: version.publishedBy ?? null } : null,
    issues: connection
      ? validateLifecycleDraft(journey.draft, connection.catalog, {
          upstream: upstream ? (upstream.problem ?? "ok") : undefined,
          dateStart: isLifecycleDateStartEnabled(),
        }).issues
      : [],
    // Journey links: what this journey continues from and leads to, and the journeys it could.
    ...(links
      ? {
          chain: {
            ...chainView(journey, others, upstream?.problem ?? null),
            journeys: others.map((o) => ({
              id: o.id,
              name: o.name,
              status: o.status,
              publishedVersion: o.publishedVersion,
              continuesFrom: continuesFromId(o.draft.settings),
              timeline: timelineOf(o, connection ?? undefined),
            })),
          },
        }
      : {}),
    sender: { verified: sender.verified, fromEmail: sender.fromEmail ?? null, fromName: inboxName(tenant, sender) ?? null },
    // The footer brand when the journey names no sender (as the runner falls back), and the Email style.
    footerBrand: resolveFooterBrand(tenant, null),
    emailStyle: resolveEmailStyle(tenant),
    postalAddress: tenant?.emailSenderConfig?.postalAddress ?? null,
    modeCeiling: lifecycleModeCeiling(),
    features: {
      chatAuthoring: isLifecycleChatAuthoringEnabled(),
      aiLines: isLifecycleAiDraftsEnabled(),
      consentAtSend: isLifecycleConsentAtSendEnabled(),
      optInAfterSignup: isLifecycleOptInAfterSignupEnabled(),
      entities: isEntitiesEnabled(),
      emailStyle: true,
      ...(links ? { journeyLinks: true } : {}),
      ...(isLifecycleDateStartEnabled() ? { dateStart: true } : {}),
      ...(isLifecycleSendTrackingEnabled() ? { sendTracking: true } : {}),
      ...(whatsNewBlock ? { whatsNewBlock: true } : {}),
      ...(isPersonViewEnabled() ? { personView: true } : {}),
      ...(translationsFeature(tenant) ? { translations: true } : {}),
      ...own.features,
    },
    journeyStyle: own.journeyStyle,
  });
}

/** How long "Check now" may run in one request; a big product finishes on the next ticks. */
const CHECK_NOW_BUDGET_MS = 20_000;

/**
 * "Check now" on a journey that starts when a date passes (LIFECYCLE_DATE_START): run today's
 * check of the product's people straight away, instead of waiting for the daily one. The usual
 * entry rules apply — in test mode only the test recipients enter.
 */
export async function checkJourneyDates(
  ctx: TenantContext,
  id: string,
  deps: { db?: FirestoreLike; now?: () => number } = {},
): Promise<ApiResult> {
  if (!isLifecycleDateStartEnabled()) return fail(404, "not_found");
  const journey = await loadJourney(ctx, id, deps.db);
  if (!journey) return fail(404, "not_found");
  if (journey.status !== "active" || !journey.publishedVersion) return fail(409, "journey_not_active");
  if (!journey.startsOnDate) return fail(409, "not_a_date_start");
  const now = deps.now ?? Date.now;
  const r = await checkDatesNow(ctx, journey, { db: deps.db, now, deadlineMs: now() + CHECK_NOW_BUDGET_MS });
  if (!r) return fail(409, "connection_unavailable");
  return ok(r);
}

/**
 * "Then continue to…" on a journey's End (LIFECYCLE_JOURNEY_LINKS_ENABLED): make another
 * journey start after this one. It changes the other journey's DRAFT; publishing it is still
 * a person's decision there.
 */
export async function continueJourneyTo(ctx: TenantContext, id: string, input: unknown, db?: FirestoreLike): Promise<ApiResult> {
  if (!isLifecycleJourneyLinksEnabled()) return fail(404, "not_found");
  const r = await linkNextJourney(ctx, id, input, { db, authoredBy: "human" });
  if (!r.ok) return fail(r.status, r.error, r.detail);
  const next = r.value.next;
  return ok({ next: { id: next.id, name: next.name, status: next.status, publishedVersion: next.publishedVersion } });
}

/** The editor's Save: the one draft save that can set the journey style (`settings.emailStyle`). */
export async function saveDraft(ctx: TenantContext, id: string, input: unknown, db?: FirestoreLike): Promise<ApiResult> {
  return fromService(await saveLifecycleDraft(ctx, id, input, { db, authoredBy: "human", emailStyle: "from_input" }), (v) => v);
}

const PublishInput = z.object({ existingSignups: z.enum(["include", "skip"]).optional() }).optional();

/**
 * The editor's Publish. With the order guards on, a welcome email's first publish asks
 * first (409 `confirm_existing_signups`) and the editor sends the admin's answer back.
 */
export async function publishJourney(ctx: TenantContext, id: string, input?: unknown, db?: FirestoreLike): Promise<ApiResult> {
  const parsed = PublishInput.safeParse(input ?? undefined);
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const answer = parsed.data?.existingSignups;
  const existingSignups = answer ?? (isOrderGuardsEnabled() ? "ask" : undefined);
  const r = await publishLifecycleJourney(ctx, id, { db, existingSignups });
  // A draft Vizzy made is kept by the person who published it (agent record). The engine
  // switch's own publishes don't come through here, so they record nothing.
  if (r.ok) await closeDraft(ctx, { kind: "lifecycle_journey", ref: id }, { to: "acted", by: memberOf(ctx), fingerprint: lifecycleDraftPrint(r.value.journey.draft) }, { db });
  // The AI's draft, whoever made it (Generate, Vizzy, or a launch's emails), paired with what was published (Work task 56).
  if (r.ok) await pairDraft(ctx, { id: lifecycleDraftId(id), parts: () => lifecycleDraftParts(r.value.journey.draft), trigger: "publish", keptBefore: r.value.version.publishedAt }, { db });
  if (r.ok) await forgetLinesTurnedOn(ctx, r.value.version, db);
  return fromService(r, (v) => ({
    journey: v.journey,
    version: { version: v.version.version, publishedAt: v.version.publishedAt },
  }));
}

const StatusInput = z.object({ status: z.enum(["active", "paused", "archived"]) });

export async function setJourneyStatus(ctx: TenantContext, id: string, input: unknown, db?: FirestoreLike): Promise<ApiResult> {
  const parsed = StatusInput.safeParse(input);
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const journey = await loadJourney(ctx, id, db);
  const audience = journey?.audience;
  if (parsed.data.status === "archived" && audience?.kind === "waitlist") {
    // A launch's welcome journey is paused (or its launch archived), never archived on its own:
    // archiving would end everyone's sequence.
    return fail(409, "pause_instead");
  }
  if (journey && audience?.kind === "waitlist" && parsed.data.status !== "archived") {
    // A moved launch's Pause and Resume control both engines while people are still
    // finishing on the original journey (as the launch's own controls do).
    const campaign = await forTenant(ctx, db).campaigns.getById(audience.campaignId);
    if (campaign?.waitlistEngine === "lifecycle") {
      const r = await setJourneyState(ctx, audience.campaignId, parsed.data.status === "active" ? "activate" : "pause", db);
      if (!r.ok) return fail(r.error === "journey_not_found" ? 404 : r.error === "journey_invalid" ? 422 : 409, r.error);
      const fresh = await loadJourney(ctx, id, db);
      return ok({ journey: fresh, ...(r.moved ? { released: r.moved } : {}) });
    }
  }
  const r = await setLifecycleJourneyStatus(ctx, id, parsed.data.status, { db });
  // Archived before anyone published it: a draft Vizzy made is dismissed by that person (agent record).
  if (r.ok && parsed.data.status === "archived") await closeDraft(ctx, { kind: "lifecycle_journey", ref: id }, { to: "declined", reason: "dismissed", by: memberOf(ctx) }, { db });
  return fromService(r, ({ released, ...journey }) => ({
    journey,
    ...(released ? { released } : {}),
  }));
}

export async function patchJourney(ctx: TenantContext, id: string, input: unknown, db?: FirestoreLike): Promise<ApiResult> {
  return fromService(await updateLifecycleDelivery(ctx, id, input, { db }), (journey) => ({ journey }));
}

// ---- Enrolments --------------------------------------------------------------------------

export async function listEnrolments(
  ctx: TenantContext,
  journeyId: string,
  opts: { limit?: number },
  db?: FirestoreLike,
): Promise<ApiResult> {
  const journey = await loadJourney(ctx, journeyId, db);
  if (!journey) return fail(404, "not_found");
  const repo = forTenant(ctx, db);
  if (journey.audience?.kind === "waitlist") {
    const rows = await repo.waitlistEnrolments.find({
      where: [["journeyId", "==", journeyId]],
      orderBy: [["createdAt", "desc"]],
      limit: Math.min(Math.max(opts.limit ?? 100, 1), 200),
    });
    const signups = new Map(
      (await Promise.all([...new Set(rows.map((r) => r.signupId))].map((sid) => repo.signups.getById(sid)))).flatMap((u) =>
        u ? [[u.id, u] as const] : [],
      ),
    );
    return ok({
      enrolments: rows.map((e) => {
        const u = signups.get(e.signupId);
        return { ...e, user: u ? { email: u.email ?? null, firstName: u.firstName ?? null, status: u.status } : null };
      }),
    });
  }
  const rows = await repo.lifecycleEnrolments.find({
    where: [["journeyId", "==", journeyId]],
    orderBy: [["createdAt", "desc"]],
    limit: Math.min(Math.max(opts.limit ?? 100, 1), 200),
  });
  const users = new Map(
    (await Promise.all([...new Set(rows.map((r) => r.productUserId))].map((uid) => repo.productUsers.getById(uid)))).flatMap(
      (u) => (u ? [[u.id, u] as const] : []),
    ),
  );
  return ok({
    enrolments: rows.map((e) => {
      const u = users.get(e.productUserId);
      return { ...e, user: u ? { email: u.email ?? null, firstName: u.firstName ?? null, status: u.status } : null };
    }),
  });
}

const EnrolInput = z.object({ userId: z.string().trim().min(1).max(256) });

/**
 * Enrol one existing product user by hand (their own product user id). A
 * Sandbox's test user who hasn't been sent to us yet is sent first — through
 * the real signed ingest path, as the Sandbox's "Signed up" would — so the
 * demo can start from the journey page. A real product's user must already
 * have arrived from the product.
 */
export async function enrolByHand(
  ctx: TenantContext,
  journeyId: string,
  input: unknown,
  db?: FirestoreLike,
  nowMs = Date.now(),
): Promise<ApiResult> {
  const parsed = EnrolInput.safeParse(input);
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const journey = await loadJourney(ctx, journeyId, db);
  if (!journey) return fail(404, "not_found");
  // Waitlist journeys enrol the launch's verified signups themselves.
  if (journey.audience?.kind === "waitlist") return fail(409, "not_for_waitlist");
  if (journey.status !== "active" || !journey.publishedVersion) return fail(409, "journey_not_active");
  const repo = forTenant(ctx, db);
  const userDocId = productUserDocId(journey.connectionId, parsed.data.userId);
  const [version, found] = await Promise.all([
    repo.lifecycleVersions.getById(versionDocId(journey.id, journey.publishedVersion)),
    repo.productUsers.getById(userDocId),
  ]);
  if (!version) return fail(409, "version_missing");
  // The journey's connection, read at most once: for a Sandbox user, a date start and the person on the enrolment.
  let connection: ProductConnection | null | undefined;
  const loadConnection = async () =>
    connection === undefined ? (connection = await repo.productConnections.getById(journey.connectionId)) : connection;
  let user = found;
  if (!user) {
    const conn = await loadConnection();
    const isSandboxUser = conn?.kind === "sandbox" && conn.sandbox?.users.some((u) => u.userId === parsed.data.userId);
    if (!conn || !isSandboxUser) return fail(404, "user_not_found");
    // The Sandbox sends the test user's state first, through the real API v2 write path.
    const sent = await fireSandboxEvent(ctx, conn, parsed.data.userId, { kind: "identify" }, { db, nowMs });
    if (sent.status !== 200) return fail(409, "sandbox_send_failed", JSON.stringify(sent.body).slice(0, 200));
    user = await repo.productUsers.getById(userDocId);
    if (!user) return fail(404, "user_not_found");
  }
  // A journey that starts when a date passes keeps the date they have now, so it stops when it moves on.
  const start = isLifecycleDateStartEnabled() ? dateStartOf(version.settings) : null;
  const catalog = start ? (await loadConnection())?.catalog : null;
  // The person on the enrolment comes from the connection (ONTOLOGY_PERSON_IDS_ENABLED).
  const held = isOntologyPersonIdsEnabled() ? await loadConnection() : connection;
  // A journey about each of their entities enrols them once per entity.
  const rs =
    start && catalog
      ? await enrolOnDateByHand(ctx, { journey, version, user, catalog, start, connection: held }, { db, nowMs })
      : await enrolPerson(ctx, { journey, version, user, source: "manual", anchorAt: new Date(nowMs).toISOString(), connection: held }, { db, nowMs });
  const enrolledOne = rs.find((r) => r.outcome === "enrolled");
  if (enrolledOne && enrolledOne.outcome === "enrolled") return ok({ enrolmentId: enrolledOne.enrolmentId }, 201);
  const r = rs[0];
  if (!r) return fail(409, "no_entities");
  if (r.outcome === "duplicate") return fail(409, "already_enrolled", r.enrolmentId);
  if (r.outcome === "skipped") return fail(409, r.reason);
  return fail(409, "not_enrolled");
}

export async function runNow(ctx: TenantContext, enrolmentId: string, deps: RunnerDeps = {}): Promise<ApiResult> {
  // A waitlist journey's enrolment (engine move) lives in its own collection.
  const waitlist = await forTenant(ctx, deps.db).waitlistEnrolments.getById(enrolmentId);
  const r = waitlist ? await runWaitlistEnrolmentNow(ctx, enrolmentId, deps) : await runEnrolmentNow(ctx, enrolmentId, deps);
  if (r.ok) return ok({ outcome: r.outcome });
  return fail(r.error === "not_found" ? 404 : 409, r.error);
}

/** Take one user out of a journey (e.g. they asked by email). */
export async function stopEnrolment(
  ctx: TenantContext,
  enrolmentId: string,
  db?: FirestoreLike,
  nowMs = Date.now(),
): Promise<ApiResult> {
  const now = new Date(nowMs).toISOString();
  const repo = forTenant(ctx, db);
  const waitlist = await repo.waitlistEnrolments.getById(enrolmentId);
  if (waitlist) {
    const stopped = await repo.waitlistEnrolments.claim(enrolmentId, (cur) => {
      if (cur.status !== "active" || (cur.leaseUntil && cur.leaseUntil > now)) return null;
      return {
        status: "exited" as const,
        stopReason: "stopped_by_admin",
        cursor: null,
        nextRunAt: null,
        heldReason: null,
        log: [...cur.log, { at: now, event: "stopped", detail: `by ${ctx.email ?? ctx.userId ?? "admin"}` }].slice(-40),
        updatedAt: now,
      };
    });
    return stopped ? ok({ enrolment: stopped }) : fail(409, waitlist.status === "active" ? "busy" : "not_active");
  }
  const existing = await repo.lifecycleEnrolments.getById(enrolmentId);
  if (!existing) return fail(404, "not_found");
  const done = await repo.lifecycleEnrolments.claim(enrolmentId, (cur) => {
    if (cur.status !== "active" || (cur.leaseUntil && cur.leaseUntil > now)) return null;
    return {
      status: "exited",
      stopReason: "stopped_by_admin",
      cursor: null,
      nextRunAt: null,
      log: [...cur.log, { at: now, event: "stopped", detail: `by ${ctx.email ?? ctx.userId ?? "admin"}` }].slice(-40),
      updatedAt: now,
    };
  });
  return done ? ok({ enrolment: done }) : fail(409, existing.status === "active" ? "busy" : "not_active");
}

// ---- Timeline preview --------------------------------------------------------------------

const PreviewInput = z.object({
  timezone: z.string().max(64).optional(),
  anchorAt: z.iso.datetime({ offset: true }).optional(),
  /** Step id → hours after sign-up when the user completes it (absent = never). */
  stepsDoneAfterHours: z.record(z.string().max(64), z.number().min(0).max(60 * 24)).default({}),
  facts: z.record(z.string().max(64), z.union([z.string().max(200), z.number(), z.boolean()])).optional(),
  consentBasis: ConsentBasis.optional(),
  /** The product's user id, for the same send-minute the runner would pick. */
  userId: z.string().max(256).optional(),
});

/** Dry-run the DRAFT for one imagined user: when each email would go out. */
export async function previewJourney(
  ctx: TenantContext,
  journeyId: string,
  input: unknown,
  db?: FirestoreLike,
  nowMs = Date.now(),
): Promise<ApiResult> {
  const parsed = PreviewInput.safeParse(input ?? {});
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const journey = await loadJourney(ctx, journeyId, db);
  if (!journey) return fail(404, "not_found");
  if (journey.audience?.kind === "waitlist") return fail(409, "not_for_waitlist");
  const connection = await forTenant(ctx, db).productConnections.getById(journey.connectionId);
  if (!connection) return fail(404, "connection_not_found");

  const p = parsed.data;
  const policy = journey.draft.settings.sendPolicy;
  const tz = resolveTimezone(p.timezone, connection.defaults.timezone, policy.fallbackTimezone);
  const anchorMs = p.anchorAt ? Date.parse(p.anchorAt) : nowMs;
  const seed = p.userId ? productUserDocId(connection.id, p.userId) : `preview:${journeyId}`;
  const scenario: Omit<PlanScenario, "anchorMs" | "offsetMin"> = {
    tz,
    stepsDoneAt: Object.fromEntries(Object.entries(p.stepsDoneAfterHours).map(([k, h]) => [k, anchorMs + h * 3600_000])),
    facts: p.facts,
    consentBasis: p.consentBasis,
    ...(isLifecycleConsentAtSendEnabled() ? { marketingBases: connection.consentPolicy.marketingBases } : {}),
  };
  const plan = (design: RunningDesign, startMs: number) =>
    planTimeline({ graph: design.graph, pools: design.pools, policy: design.settings.sendPolicy }, connection.catalog as ConnectionCatalog, {
      ...scenario,
      anchorMs: startMs,
      offsetMin: personalOffsetMinutes(seed, design.settings.sendPolicy),
    });
  const shown = (s: PlannedStep) => ({ ...s, at: new Date(s.atMs).toISOString(), day: Math.floor((s.atMs - anchorMs) / DAY_MS) + 1 });

  // A journey that continues from another starts when that one ends: walk the journeys
  // before it first (as they run today), so this one's clock starts where they finish.
  const before: Array<{ journeyId: string; name: string; steps: Array<ReturnType<typeof shown>> }> = [];
  let startMs: number | null = anchorMs;
  if (isLifecycleJourneyLinksEnabled()) {
    for (const up of await journeysBefore(ctx, journey, db)) {
      const upSteps = plan(up.design, startMs);
      before.push({ journeyId: up.journey.id, name: up.journey.name, steps: upSteps.map(shown) });
      startMs = completionMs(upSteps);
      if (startMs === null) break; // stopped early: they'd never reach the next journey
    }
  }
  const steps = startMs === null ? [] : plan(journey.draft, startMs);
  // For a real user: which of their entities (brands, workspaces…) the emails would be about.
  const aboutSetting = journey.draft.settings.about ?? JOURNEY_ABOUT_DEFAULT;
  let about: Record<string, unknown> | null = null;
  if (isEntitiesEnabled() && p.userId && aboutSetting.mode !== "person") {
    const user = await forTenant(ctx, db).productUsers.getById(productUserDocId(connection.id, p.userId));
    if (!user || user.status !== "active") about = { found: false };
    else {
      const view = entityViewFor(user, aboutSetting, connection.catalog);
      about = {
        found: true,
        mode: aboutSetting.mode,
        one: kindLabel(aboutSetting.kind, connection.catalog),
        many: kindLabel(aboutSetting.kind, connection.catalog, true),
        count: view.list.length,
        entity: view.entity ? { id: view.entity.id, name: view.entity.entity.name } : null,
      };
    }
  }
  return ok({
    timezone: tz,
    anchorAt: new Date(anchorMs).toISOString(),
    steps: steps.map(shown),
    about,
    // Journey links: the journeys they go through first, and whether they'd get as far as this one.
    ...(before.length ? { before, reached: startMs !== null, startsAt: startMs === null ? null : new Date(startMs).toISOString() } : {}),
  });
}

// ---- Analytics ---------------------------------------------------------------------------

type ItemStats = {
  poolId: string;
  itemId: string;
  label: string;
  sent: number;
  unknown: number;
  skipped: number;
  /** AI-line emails: how many carried the reviewed line vs the standard version, and why. */
  ai: number;
  standard: number;
  fallbackReasons: Record<string, number>;
  byMode: Record<string, number>;
  opens: number;
  clicks: number;
  unsubscribes: number;
  bounces: number;
  complaints: number;
};

export async function journeyAnalytics(ctx: TenantContext, journeyId: string, db?: FirestoreLike): Promise<ApiResult> {
  const journey = await loadJourney(ctx, journeyId, db);
  if (!journey) return fail(404, "not_found");
  const repo = forTenant(ctx, db);
  const waitlist = journey.audience?.kind === "waitlist" ? journey.audience : null;
  const [enrolments, events, connection] = await Promise.all([
    waitlist
      ? repo.waitlistEnrolments.find({ where: [["journeyId", "==", journeyId]], limit: 2000 })
      : repo.lifecycleEnrolments.find({ where: [["journeyId", "==", journeyId]], limit: 2000 }),
    repo.emailEvents.find({ where: [["journeyId", "==", journeyId]], limit: 5000 }),
    waitlist ? null : repo.productConnections.getById(journey.connectionId),
  ]);

  const labels = new Map<string, string>();
  for (const pool of journey.draft.pools) for (const item of pool.items) labels.set(`${pool.id}:${item.id}`, item.label);
  const items = new Map<string, ItemStats>();
  const itemFor = (poolId: string, itemId: string): ItemStats => {
    const key = `${poolId}:${itemId}`;
    let s = items.get(key);
    if (!s) {
      s = {
        poolId,
        itemId,
        label: labels.get(key) ?? itemId,
        sent: 0,
        unknown: 0,
        skipped: 0,
        ai: 0,
        standard: 0,
        fallbackReasons: {},
        byMode: {},
        opens: 0,
        clicks: 0,
        unsubscribes: 0,
        bounces: 0,
        complaints: 0,
      };
      items.set(key, s);
    }
    return s;
  };
  const byStatus: Record<LifecycleEnrolment["status"], number> = { active: 0, completed: 0, exited: 0 };
  const stopReasons: Record<string, number> = {};
  const poolOfItem = new Map<string, string>();
  for (const e of enrolments) {
    byStatus[e.status] += 1;
    if (e.status === "exited" && e.stopReason) stopReasons[e.stopReason] = (stopReasons[e.stopReason] ?? 0) + 1;
    for (const s of e.sentItems) {
      const st = itemFor(s.poolId, s.itemId);
      poolOfItem.set(s.itemId, s.poolId);
      if (s.status === "skipped") {
        st.skipped += 1;
        continue;
      }
      if (s.status === "sent") st.sent += 1;
      else st.unknown += 1;
      st.byMode[s.mode] = (st.byMode[s.mode] ?? 0) + 1;
      if (s.version === "ai") st.ai += 1;
      if (s.version === "fallback") {
        st.standard += 1;
        const why = (s.reason ?? "unknown").split(" · ")[0]!;
        st.fallbackReasons[why] = (st.fallbackReasons[why] ?? 0) + 1;
      }
    }
  }
  // Engagement from the provider's webhooks (unique per recipient + item).
  for (const ev of events) {
    const poolId = poolOfItem.get(ev.variantId);
    if (!poolId) continue;
    const st = itemFor(poolId, ev.variantId);
    if (ev.type === "open") st.opens += 1;
    else if (ev.type === "click") st.clicks += 1;
    else if (ev.type === "unsub") st.unsubscribes += 1;
    else if (ev.type === "bounce" || ev.type === "soft_bounce" || ev.type === "reject") st.bounces += 1;
    else if (ev.type === "spam") st.complaints += 1;
  }

  // The goal: every onboarding step done within 7 days of enrolling (product journeys only).
  const steps = connection?.catalog.onboardingSteps ?? [];
  let eligible = 0;
  let onboarded = 0;
  const hoursToOnboarded: number[] = [];
  if (steps.length > 0 && enrolments.length > 0) {
    const users = await repo.productUsers.find({ where: [["connectionId", "==", journey.connectionId]], limit: 5000 });
    const byId = new Map(users.map((u) => [u.id, u]));
    for (const e of enrolments) {
      const u = "productUserId" in e ? byId.get(e.productUserId) : undefined;
      if (!u) continue;
      eligible += 1;
      const done = steps.map((s) => u.steps[s.id]?.doneAt).filter((d): d is string => Boolean(d));
      if (done.length < steps.length) continue;
      const last = Math.max(...done.map((d) => Date.parse(d)));
      const hours = (last - Date.parse(e.anchorAt)) / 3600_000;
      if (hours <= 7 * 24) {
        onboarded += 1;
        hoursToOnboarded.push(Math.max(0, hours));
      }
    }
  }
  hoursToOnboarded.sort((a, b) => a - b);
  const median = hoursToOnboarded.length ? hoursToOnboarded[Math.floor((hoursToOnboarded.length - 1) / 2)]! : null;

  return ok({
    // `people`: how many different people those entries are (a journey people can enter again counts them twice).
    enrolments: { total: enrolments.length, people: new Set(enrolments.map((e) => ("productUserId" in e ? e.productUserId : e.signupId))).size, ...byStatus, stopReasons },
    items: [...items.values()].sort((a, b) => a.poolId.localeCompare(b.poolId) || a.itemId.localeCompare(b.itemId)),
    goal: waitlist
      ? null
      : {
          label: "All onboarding steps done within 7 days",
          eligible,
          reached: onboarded,
          rate: eligible ? onboarded / eligible : null,
          medianHoursToOnboarded: median === null ? null : Math.round(median * 10) / 10,
        },
    truncated: enrolments.length >= 2000 || events.length >= 5000,
  });
}

// ---- Generate (the canvas's AI button) -----------------------------------------------------

const GenerateInput = z.object({
  brief: z.string().max(2000).default(""),
  options: z.unknown().optional(),
  /** Skills someone said aren't for this journey (BRAND_SKILLS_WRITERS_ENABLED). */
  notSkills: NotSkillsSchema,
});

/** Rebuild the draft from the template with fresh on-brand copy (the architect Vizzy uses). */
export async function generateJourneyDraft(
  ctx: TenantContext,
  journeyId: string,
  input: unknown,
  deps: { db?: FirestoreLike; generate?: (prompt: string) => Promise<string | null> } = {},
): Promise<ApiResult> {
  const parsed = GenerateInput.safeParse(input ?? {});
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const journey = await loadJourney(ctx, journeyId, deps.db);
  if (!journey) return fail(404, "not_found");
  if (journey.audience?.kind === "waitlist") return fail(409, "not_for_waitlist");
  const [connection, tenant] = await Promise.all([
    forTenant(ctx, deps.db).productConnections.getById(journey.connectionId),
    getTenantById(ctx.tenantId, deps.db).catch(() => null),
  ]);
  if (!connection) return fail(404, "connection_not_found");
  // A journey that continues from another is rebuilt as the sequence that follows it.
  const upstream = isLifecycleJourneyLinksEnabled() ? await resolveUpstream(ctx, journey, journey.draft.settings, deps.db) : null;
  if (upstream && (upstream.problem || !upstream.journey)) return fail(409, `continue_from_${upstream.problem ?? "not_found"}`);
  const started = Date.now();
  const built = await architectLifecycleDraft({
    connection,
    ...(upstream?.journey ? { template: "follow_on" as const, after: architectAfter(upstream.journey) } : {}),
    current: journey.draft,
    options: parsed.data.options,
    brief: parsed.data.brief,
    brandVoice: resolveBrandVoiceText({ tenantBrandVoice: tenant?.brandVoice }),
    generate: deps.generate,
    askSkills: (asks) => skillsForPieces(ctx, asks.map((ask) => ({ ...ask, not: parsed.data.notSkills })), { db: deps.db }),
    usage: aiUsage(ctx, "journeys", { db: deps.db, tenant }),
  });
  if ("error" in built) return fail(422, "invalid_options", built.detail);
  // A rebuilt draft keeps the journey's style.
  const saved = await saveLifecycleDraft(ctx, journeyId, built.draft, { db: deps.db, authoredBy: "human", emailStyle: "keep" });
  if (!saved.ok) return fail(saved.status, saved.error, saved.detail);
  // Counted made where it is saved (LOOPS_ENABLED, learning loops step 5).
  const made = (await learnedFor(ctx, "journeys")).stamp;
  await countMade(ctx, "journeys", made, { type: "lifecycle_journey", db: deps.db });
  // The brand's skills its emails followed, for the line above the canvas (BRAND_SKILLS_WRITERS_ENABLED).
  const skills = await keptForJourney(ctx, built.skills, emailCount(built.draft), Date.now() - started, { db: deps.db });
  // Kept beside what the team publishes (AI_DRAFTS_KEPT_ENABLED, Work task 56).
  await keepDraft(ctx, { id: lifecycleDraftId(journeyId), kind: "journeys", parts: () => lifecycleDraftParts(saved.value.journey.draft), made, journeyId, skills: followedByEmail(skills) }, { db: deps.db });
  // AI credits: once saved, each email whose copy the model wrote (none when it kept the template's).
  if (built.written) await countAction(ctx, "journey_email", built.written, { db: deps.db });
  return ok({ journey: saved.value.journey, issues: saved.value.issues, notes: built.notes, ...(skills ? { skills } : {}) });
}

// ---- Moving journeys between products and accounts ------------------------------------------

export async function exportJourney(ctx: TenantContext, id: string, which: ExportWhich, db?: FirestoreLike): Promise<ApiResult> {
  return fromService(await exportJourneyDocument(ctx, id, { which, db }), (v) => v);
}

export async function importJourney(ctx: TenantContext, input: unknown, db?: FirestoreLike): Promise<ApiResult> {
  return fromService(await importJourneyDocument(ctx, input, { db }), (v) => v, 201);
}

export async function duplicateJourneyTo(ctx: TenantContext, id: string, input: unknown, db?: FirestoreLike): Promise<ApiResult> {
  const journey = await loadJourney(ctx, id, db);
  if (journey?.audience?.kind === "waitlist") return fail(409, "not_for_waitlist");
  return fromService(await duplicateJourney(ctx, id, input, { db }), (v) => v, 201);
}
