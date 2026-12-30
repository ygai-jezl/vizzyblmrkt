import { randomBytes } from "node:crypto";
import { z } from "zod";
import { forTenant, getTenantById, TenantIsolationError, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import {
  JourneyEmailStyleSchema,
  StoredJourneyStyleSchema,
  type JourneyEmailStyle,
  type StoredJourneyStyle,
  type Tenant,
} from "@/lib/types/tenant";
import {
  continuesFromId,
  startsOnDate,
  DeliveryMode,
  isWaitlistJourney,
  JOURNEY_COMPLETED_EVENT,
  LifecycleDraftSchema,
  LifecycleSettingsSchema,
  SendPolicySchema,
  type LifecycleDraft,
  type LifecycleJourney,
  type LifecycleSettings,
  type LifecycleVersion,
} from "@/lib/types/lifecycle";
import type { Campaign } from "@/lib/types/campaign";
import type { ProductConnection } from "@/lib/types/productConnection";
import { zodReason } from "@/lib/connect/protocol";
import { isAssetTranslationsEnabled } from "@/lib/i18n/flags";
import { publishLifecycleVersion } from "@/lib/tenant/lifecyclePublish";
import { markTranslationsQueued } from "@/lib/tenant/translations";
import { NO_CATALOG, validateLifecycleDraft, type GraphIssue } from "./graph";
import { buildProductOnboardingDraft } from "./templates/productOnboarding";
import { buildFollowOnDraft, followOnSettings, startingAfter } from "./templates/followOn";
import { resolveUpstream, upstreamCheck } from "./chain";
import { isLifecycleDateStartEnabled, isLifecycleJourneyLinksEnabled, isLifecycleSendTrackingEnabled } from "./flags";
import { versionDocId } from "./enrol";
import { isOwnOrVerifiedAddress, lifecycleSender } from "./policy";
import { waitlistJourneyId } from "./waitlist/ids";
import { backfillWaitlistJourney, endLongOverdueWaitlistEnrolments, releaseHeldWaitlistEnrolments, type WaitlistReleaseSummary } from "./waitlist/enrol";

/**
 * Lifecycle journeys: create, edit the draft, publish immutable versions, and
 * control delivery. The canvas UI and chat authoring (M4a) both go through
 * here; neither can publish on its own — publishing is a separate, human action.
 */

export type ServiceResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string; detail?: unknown };

const ok = <T>(value: T): ServiceResult<T> => ({ ok: true, value });
const fail = (status: number, error: string, detail?: unknown): ServiceResult<never> => ({ ok: false, status, error, detail });

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
export function newJourneyId(): string {
  const bytes = randomBytes(20);
  let out = "";
  for (const b of bytes) out += BASE32[b & 31];
  return `lcj_${out}`;
}

export const LIFECYCLE_TEMPLATES = ["product_onboarding", "blank", "follow_on"] as const;
export type LifecycleTemplate = (typeof LIFECYCLE_TEMPLATES)[number];

function blankDraft(): LifecycleDraft {
  return {
    graph: {
      nodes: [
        { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: { label: "Signed up" } },
        { id: "exit", type: "exit", position: { x: 260, y: 0 }, data: { label: "End" } },
      ],
      edges: [{ id: "e_trigger_out_exit", source: "trigger", target: "exit", sourceHandle: null }],
    },
    pools: [],
    settings: LifecycleSettingsSchema.parse({}),
  };
}

async function loadConnection(ctx: TenantContext, id: string, db?: FirestoreLike): Promise<ProductConnection | null> {
  return forTenant(ctx, db).productConnections.getById(id);
}

/**
 * Validate a draft for its journey's audience: a product journey against its
 * connection's catalog, a waitlist journey against its launch (signup fields).
 * `error` when the product or the launch is gone. Settings › History's restore
 * preview checks an older version with it, as a draft save would.
 */
export async function validateForAudience(
  ctx: TenantContext,
  journey: LifecycleJourney,
  draft: LifecycleDraft,
  db?: FirestoreLike,
): Promise<{ ok: boolean; issues: GraphIssue[]; error?: "connection_not_found" | "launch_not_found" }> {
  if (journey.audience?.kind === "waitlist") {
    const campaign = await forTenant(ctx, db).campaigns.getById(journey.audience.campaignId);
    if (!campaign) return { ok: false, issues: [], error: "launch_not_found" };
    return validateLifecycleDraft(draft, NO_CATALOG, { audience: "waitlist" });
  }
  const connection = await loadConnection(ctx, journey.connectionId, db);
  if (!connection) return { ok: false, issues: [], error: "connection_not_found" };
  return validateLifecycleDraft(draft, connection.catalog, {
    upstream: await upstreamCheck(ctx, journey, draft.settings, db),
    dateStart: isLifecycleDateStartEnabled(),
  });
}

/**
 * A new waitlist journey's settings: any time of day (like the original
 * engine), no hard stop, opens and clicks tracked.
 */
export function waitlistSettings(): LifecycleDraft["settings"] {
  return LifecycleSettingsSchema.parse({
    trigger: { event: "signup.verified", maxEventAgeHours: 72 },
    sendPolicy: SendPolicySchema.parse({ anytime: true, hardStopDays: null }),
    category: { key: "waitlist", label: "Launch updates" },
    tracking: { opens: true, clicks: true },
  });
}

/**
 * Create a launch's waitlist journey (engine move D2): one per launch, with a
 * fixed id. Starts as a draft; publishing is a separate, human action.
 */
export async function createWaitlistJourney(
  ctx: TenantContext,
  a: { campaignId: string; name?: string; draft?: LifecycleDraft },
  deps: { db?: FirestoreLike; nowMs?: number; authoredBy?: "human" | "agent" } = {},
): Promise<ServiceResult<{ journey: LifecycleJourney; issues: GraphIssue[] }>> {
  const repo = forTenant(ctx, deps.db);
  const campaign = await repo.campaigns.getById(a.campaignId);
  if (!campaign) return fail(404, "launch_not_found");
  const draft = a.draft ?? { ...blankDraft(), settings: waitlistSettings() };
  const parsed = LifecycleDraftSchema.safeParse(draft);
  if (!parsed.success) return fail(400, "invalid_draft", zodReason(parsed.error));
  const now = new Date(deps.nowMs ?? Date.now()).toISOString();
  let journey: LifecycleJourney;
  try {
    journey = await repo.lifecycleJourneys.create(waitlistJourneyId(campaign.id), {
      name: (a.name ?? `${campaign.waitlistName || campaign.id} welcome emails`).slice(0, 120),
      connectionId: "",
      audience: { kind: "waitlist", campaignId: campaign.id },
      workspaceId: null,
      status: "draft",
      // Publishing a waitlist journey sends for real, as it always has.
      deliveryMode: "live",
      draft: parsed.data,
      publishedVersion: null,
      liveSince: null,
      testRecipients: { userIds: [], emails: [] },
      shadowInbox: ctx.email ?? null,
      caps: { sendsPerDay: 10_000, enrolmentsPerDay: 10_000 },
      authoredBy: deps.authoredBy ?? "human",
      createdBy: ctx.userId ?? null,
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    if (err instanceof TenantIsolationError) return fail(409, "journey_exists");
    throw err;
  }
  return ok({ journey, issues: validateLifecycleDraft(parsed.data, NO_CATALOG, { audience: "waitlist" }).issues });
}

export async function getLifecycleJourney(
  ctx: TenantContext,
  id: string,
  db?: FirestoreLike,
): Promise<LifecycleJourney | null> {
  return forTenant(ctx, db).lifecycleJourneys.getById(id);
}

export async function listLifecycleJourneys(
  ctx: TenantContext,
  opts: { connectionId?: string } = {},
  db?: FirestoreLike,
): Promise<LifecycleJourney[]> {
  const rows = await forTenant(ctx, db).lifecycleJourneys.find({
    where: opts.connectionId ? [["connectionId", "==", opts.connectionId]] : [],
    limit: 100,
  });
  return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export const CreateJourneyInput = z.object({
  name: z.string().trim().min(1).max(120),
  connectionId: z.string().min(1).max(64),
  template: z.enum(LIFECYCLE_TEMPLATES).default("product_onboarding"),
  workspaceId: z.string().max(64).nullable().optional(),
  /**
   * The journey this one continues from (LIFECYCLE_JOURNEY_LINKS_ENABLED): people enter when
   * they finish it. The `follow_on` template needs one; any other template just starts after it.
   */
  afterJourneyId: z.string().min(1).max(64).nullable().optional(),
});


export async function createLifecycleJourney(
  ctx: TenantContext,
  input: unknown,
  deps: {
    db?: FirestoreLike;
    nowMs?: number;
    authoredBy?: "human" | "agent";
    /** A ready-made draft (the architect's) instead of the template's. */
    draft?: LifecycleDraft;
    /** A copy of a journey (import, Copy to) keeps the tracking it came with. */
    keepTracking?: boolean;
  } = {},
): Promise<ServiceResult<{ journey: LifecycleJourney; issues: GraphIssue[] }>> {
  const parsed = CreateJourneyInput.safeParse(input);
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const connection = await loadConnection(ctx, parsed.data.connectionId, deps.db);
  if (!connection || connection.status === "revoked") return fail(404, "connection_not_found");

  // Continuing from another journey: it must be one of this product's.
  const afterJourneyId = parsed.data.afterJourneyId ?? null;
  if (afterJourneyId && !isLifecycleJourneyLinksEnabled()) return fail(409, "journey_links_unavailable");
  if (parsed.data.template === "follow_on" && !afterJourneyId && !deps.draft) return fail(400, "after_journey_required");
  let from: LifecycleJourney | null = null;
  if (afterJourneyId) {
    const upstream = await resolveUpstream(
      ctx,
      { id: null, connectionId: connection.id },
      { trigger: { event: JOURNEY_COMPLETED_EVENT, afterJourneyId } },
      deps.db,
    );
    if (!upstream?.journey || upstream.problem) return fail(404, "after_journey_not_found");
    from = upstream.journey;
  }

  const built =
    deps.draft ??
    (parsed.data.template === "follow_on" && from
      ? buildFollowOnDraft({ afterJourneyId: from.id, from: { name: from.name, settings: from.draft.settings } })
      : parsed.data.template === "blank"
        ? // A blank canvas after another journey still sends in that journey's window, from its sender.
          { ...blankDraft(), ...(from ? { settings: followOnSettings(from.id, from.draft.settings) } : {}) }
        : buildProductOnboardingDraft(connection.catalog));
  // A ready-made draft keeps its own labels; a template's trigger is named after the journey before.
  const started = from ? startingAfter(built, from.id, deps.draft ? undefined : from.name) : built;
  // A new product journey tracks opens and clicks (LIFECYCLE_SEND_TRACKING). One that continues
  // from another keeps that journey's setting, and a copy keeps its own.
  const draft: LifecycleDraft =
    isLifecycleSendTrackingEnabled() && !from && !deps.keepTracking
      ? { ...started, settings: { ...started.settings, tracking: { opens: true, clicks: true } } }
      : started;
  const now = new Date(deps.nowMs ?? Date.now()).toISOString();
  const journey = await forTenant(ctx, deps.db).lifecycleJourneys.create(newJourneyId(), {
    name: parsed.data.name,
    connectionId: connection.id,
    workspaceId: parsed.data.workspaceId ?? null,
    status: "draft",
    deliveryMode: "test",
    draft,
    publishedVersion: null,
    liveSince: null,
    testRecipients: {
      // A sandbox's own test users are the natural test recipients.
      userIds: (connection.sandbox?.users ?? []).map((u) => u.userId).slice(0, 50),
      emails: [],
    },
    shadowInbox: ctx.email ?? null,
    caps: { sendsPerDay: 200, enrolmentsPerDay: 500 },
    authoredBy: deps.authoredBy ?? "human",
    createdBy: ctx.userId ?? null,
    createdAt: now,
    updatedAt: now,
  });
  const upstream = await upstreamCheck(ctx, journey, draft.settings, deps.db);
  return ok({ journey, issues: validateLifecycleDraft(draft, connection.catalog, { upstream, dateStart: isLifecycleDateStartEnabled() }).issues });
}

/**
 * `settings` with the journey style `style`. None (undefined or null)
 * is the brand's Email style and leaves no key, as new journeys have.
 */
export function withJourneyEmailStyle(settings: LifecycleSettings, style: unknown): LifecycleSettings {
  const { emailStyle: _replaced, ...rest } = settings;
  return style === undefined || style === null ? rest : { ...rest, emailStyle: style as StoredJourneyStyle };
}

/**
 * A draft's journey style exactly as stored (`claim` hands over the raw doc). "Keep" keeps it as is,
 * even one this build can't read (a later build's), since every reader parses it leniently.
 */
function storedJourneyEmailStyle(journey: LifecycleJourney): unknown {
  return (journey.draft as { settings?: { emailStyle?: unknown } } | undefined)?.settings?.emailStyle;
}

const DraftStyleInput = z.object({ settings: z.object({ emailStyle: JourneyEmailStyleSchema.nullable() }) });

/**
 * The journey style a human draft save sets, read from the RAW body (the draft schema reads it
 * leniently): `undefined` when the body has no `settings.emailStyle` (keep what's stored), `null`
 * for the brand's Email style, else a valid style or the reason naming the field.
 */
function journeyEmailStyleInInput(
  input: unknown,
): { ok: true; style: StoredJourneyStyle | null | undefined } | { ok: false; reason: string } {
  const settings = (input as { settings?: unknown } | null)?.settings;
  if (!settings || typeof settings !== "object" || (settings as { emailStyle?: unknown }).emailStyle === undefined) {
    return { ok: true, style: undefined };
  }
  const parsed = DraftStyleInput.safeParse(input);
  return parsed.success ? { ok: true, style: parsed.data.settings.emailStyle } : { ok: false, reason: zodReason(parsed.error) };
}

/**
 * Replace the DRAFT (graph + pools + settings). The published version is untouched.
 *
 * The draft's journey style (`settings.emailStyle`) is kept as stored unless `emailStyle` is
 * "from_input": only the human draft route passes that, and
 * then a body without the key keeps it, `null` clears it and a style must be valid (else 400).
 * Every other save (a regenerate, Vizzy's edits, an engine switch) keeps it, so a body edit never
 * drops the style and a damaged echo of it can't fail the save. The write runs in a transaction
 * that reads the stored style, so a style saved between this save's read and write isn't lost.
 */
export async function saveLifecycleDraft(
  ctx: TenantContext,
  journeyId: string,
  input: unknown,
  deps: {
    db?: FirestoreLike;
    nowMs?: number;
    authoredBy?: "human" | "agent";
    emailStyle?: "keep" | "from_input";
    /**
     * The journey's `updatedAt` the caller saw (Settings › History's restore): checked inside the
     * write, so a draft saved since answers 409 `draft_changed` and nothing is replaced.
     */
    expectUpdatedAt?: string;
    /** A restore of a published version: stamped on the journey as `draftRestoredFrom` (by is a user id). */
    restoredFrom?: { version: number; by: string | null };
  } = {},
): Promise<ServiceResult<{ journey: LifecycleJourney; issues: GraphIssue[] }>> {
  const parsed = LifecycleDraftSchema.safeParse(input);
  if (!parsed.success) return fail(400, "invalid_draft", zodReason(parsed.error));
  let style: StoredJourneyStyle | null | undefined;
  if (deps.emailStyle === "from_input") {
    const given = journeyEmailStyleInInput(input);
    if (!given.ok) return fail(400, "invalid_draft", given.reason);
    style = given.style;
  }
  const repo = forTenant(ctx, deps.db);
  const journey = await repo.lifecycleJourneys.getById(journeyId);
  if (!journey || journey.status === "archived") return fail(404, "not_found");
  const checked = await validateForAudience(ctx, journey, parsed.data, deps.db);
  if (checked.error) return fail(404, checked.error);

  const updatedAt = new Date(deps.nowMs ?? Date.now()).toISOString();
  let changed = false;
  const saved = await repo.lifecycleJourneys.claim(journeyId, (current) => {
    // A retried transaction runs this again on the fresher doc.
    changed = false;
    if (current.status === "archived") return null;
    if (deps.expectUpdatedAt !== undefined && current.updatedAt !== deps.expectUpdatedAt) {
      changed = true;
      return null;
    }
    const settings = withJourneyEmailStyle(parsed.data.settings, style !== undefined ? style : storedJourneyEmailStyle(current));
    return {
      draft: { ...parsed.data, settings },
      updatedAt,
      ...(deps.authoredBy === "agent" ? { authoredBy: "agent" as const } : {}),
      ...(deps.restoredFrom ? { draftRestoredFrom: { version: deps.restoredFrom.version, by: deps.restoredFrom.by, at: updatedAt } } : {}),
    };
  });
  if (changed) return fail(409, "draft_changed");
  if (!saved) return fail(404, "not_found");
  return ok({ journey: saved, issues: checked.issues });
}

/**
 * Set ONLY the draft's journey style (`settings.emailStyle`): Vizzy's journey_style kind. `next` gets
 * the style stored now (read leniently; null = the brand's) and returns the one to store (null = the
 * brand's, which leaves no key). It runs in a transaction on the fresh doc, so a draft save racing it
 * can't lose it and nothing else in the draft changes. The published version and the journey's live
 * style are untouched: Publish makes it live.
 */
export async function setLifecycleDraftEmailStyle(
  ctx: TenantContext,
  journeyId: string,
  next: (stored: StoredJourneyStyle | null) => JourneyEmailStyle | null,
  deps: { db?: FirestoreLike; nowMs?: number; authoredBy?: "human" | "agent" } = {},
): Promise<ServiceResult<LifecycleJourney>> {
  const updatedAt = new Date(deps.nowMs ?? Date.now()).toISOString();
  let invalid = null as string | null;
  const saved = await forTenant(ctx, deps.db).lifecycleJourneys.claim(journeyId, (current) => {
    // A retried transaction runs this again on the fresher doc.
    invalid = null;
    if (current.status === "archived") return null;
    const style = JourneyEmailStyleSchema.nullable().safeParse(
      next(StoredJourneyStyleSchema.parse(storedJourneyEmailStyle(current)) ?? null),
    );
    if (!style.success) {
      invalid = zodReason(style.error);
      return null;
    }
    return {
      draft: { ...current.draft, settings: withJourneyEmailStyle(current.draft.settings, style.data) },
      updatedAt,
      ...(deps.authoredBy === "agent" ? { authoredBy: "agent" as const } : {}),
    };
  });
  if (invalid) return fail(400, "invalid_style", invalid);
  if (!saved) return fail(404, "not_found");
  return ok(saved);
}

/**
 * Publish the draft as the next immutable version and make it the live one.
 * New enrolments use it; existing enrolments stay on the version they started
 * on. A first publish activates the journey; a paused journey stays paused.
 */
export async function publishLifecycleJourney(
  ctx: TenantContext,
  journeyId: string,
  deps: {
    db?: FirestoreLike;
    nowMs?: number;
    tenant?: Tenant | null;
    /**
     * Waitlist journeys: on the FIRST publish of a launch that never ran on the
     * original engine, enrol its existing verified signups (resumably; the tick
     * finishes a big list). `false` (the engine switch) never backfills.
     */
    backfill?: boolean;
    /**
     * The order guard: a first publish that would send to the launch's existing
     * verified signups stops with 409 `confirm_existing_signups` (detail: how many)
     * until the admin says "include" (send to them too) or "skip" (only people who
     * join from now). Absent = no question asked, as before.
     */
    existingSignups?: "ask" | "include" | "skip";
  } = {},
): Promise<ServiceResult<{ journey: LifecycleJourney; version: LifecycleVersion }>> {
  const repo = forTenant(ctx, deps.db);
  const journey = await repo.lifecycleJourneys.getById(journeyId);
  if (!journey || journey.status === "archived") return fail(404, "not_found");
  const audience = journey.audience;
  const waitlist = audience?.kind === "waitlist";
  if (audience?.kind === "waitlist") {
    const campaign = await repo.campaigns.getById(audience.campaignId);
    if (!campaign) return fail(404, "launch_not_found");
    if (campaign.archivedAt) return fail(409, "launch_archived");
  } else {
    const connection = await loadConnection(ctx, journey.connectionId, deps.db);
    if (!connection || connection.status === "revoked") return fail(409, "connection_unavailable");
  }

  const draft = LifecycleDraftSchema.safeParse(journey.draft);
  if (!draft.success) return fail(422, "invalid_draft", zodReason(draft.error));
  const { ok: valid, issues } = await validateForAudience(ctx, journey, draft.data, deps.db);
  if (!valid) return fail(422, "invalid_journey", issues);

  // Waitlist journeys send from the launch's sender as they always have (its
  // fallback included); product journeys need a verified domain to go live.
  if (!waitlist && journey.deliveryMode === "live") {
    const tenant = deps.tenant !== undefined ? deps.tenant : await getTenantById(ctx.tenantId, deps.db).catch(() => null);
    if (!lifecycleSender(tenant, draft.data.settings.sender).verified) return fail(409, "sender_unverified");
  }

  // A launch's welcome journey, published for the first time on a launch that never ran on the
  // original engine, enrols everyone already verified on its list (unless the caller says not to).
  let backfillCampaign: Campaign | null = null;
  if (audience?.kind === "waitlist" && journey.publishedVersion === null && deps.backfill !== false && deps.existingSignups !== "skip") {
    const campaign = await repo.campaigns.getById(audience.campaignId);
    const original = await repo.journeys.getById(`journey_${audience.campaignId}`);
    // One that is retired moved as a draft in an earlier version: one that had run was published here as it moved.
    const neverRan = !original || original.status === "draft" || Boolean(original.retiredAt);
    if (campaign?.waitlistEngine === "lifecycle" && neverRan) backfillCampaign = campaign;
  }
  if (backfillCampaign && deps.existingSignups === "ask") {
    const existing = await repo.signups.count([
      ["campaignId", "==", backfillCampaign.id],
      ["status", "==", "verified_active"],
    ]);
    if (existing > 0) return fail(409, "confirm_existing_signups", { existing });
  }

  const nowMs = deps.nowMs ?? Date.now();
  const now = new Date(nowMs).toISOString();
  const number = (journey.publishedVersion ?? 0) + 1;
  // The journey style goes live on publish: the version keeps it for history and the journey
  // carries it (null = the brand's) for every send.
  // A product journey's tracking goes live the same way (LIFECYCLE_SEND_TRACKING), so switching
  // opens and clicks on or off reaches people already part-way through.
  const liveTracking = isLifecycleSendTrackingEnabled() && !waitlist;
  const style = draft.data.settings.emailStyle ?? null;
  const translations = isAssetTranslationsEnabled();
  // Everyone on its launch's list goes in after this: a first pass now, and the tick carries on with a big one.
  const backfill = { status: "running" as const, cursor: null, enrolled: 0, updatedAt: now };
  const patch = {
    publishedVersion: number,
    liveSince: journey.liveSince ?? now,
    updatedAt: now,
    // The journey it continues from, as published: how the runner finds what follows a journey.
    continuesFrom: waitlist ? null : continuesFromId(draft.data.settings),
    // Whether it starts when a date passes, as published: how the daily check finds its journeys.
    startsOnDate: !waitlist && startsOnDate(draft.data.settings),
    emailStyle: style,
    ...(liveTracking ? { tracking: { opens: draft.data.settings.tracking.opens, clicks: draft.data.settings.tracking.clicks } } : {}),
    // The version now says where its draft came from, so the stamp is done with.
    ...(journey.draftRestoredFrom ? { draftRestoredFrom: null } : {}),
    // Its emails in other languages (ASSET_TRANSLATIONS_ENABLED): the translations lane checks them
    // against the brand's languages on its next run. Publishing itself translates nothing.
    ...(translations ? { translationsDue: true, translationsDueAt: now } : {}),
    ...(backfillCampaign ? { backfill } : {}),
  };
  const published = await publishLifecycleVersion(
    ctx,
    {
      journey,
      id: versionDocId(journey.id, number),
      version: {
        journeyId: journey.id,
        version: number,
        graph: draft.data.graph,
        pools: draft.data.pools,
        settings: withJourneyEmailStyle(draft.data.settings, style),
        publishedAt: now,
        publishedBy: ctx.userId ?? ctx.email ?? null,
        // A draft a restore filled says which version it came from (Settings › History).
        ...(journey.draftRestoredFrom ? { restoredFrom: journey.draftRestoredFrom.version } : {}),
      },
      patch,
    },
    deps.db,
  );
  // Somebody else published it at the same moment.
  if (!published) return fail(409, "publish_conflict");
  if (translations) {
    await markTranslationsQueued(ctx.tenantId, now, deps.db).catch((err) =>
      console.warn(`[lifecycle] translations mark ${ctx.tenantId}/${journey.id}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`),
    );
  }
  if (backfillCampaign) {
    await backfillWaitlistJourney(
      ctx,
      { ...published, campaign: backfillCampaign },
      { db: deps.db, deadlineAt: Date.now() + 15_000 },
    ).catch((err) => console.warn(`[lifecycle] backfill ${ctx.tenantId}/${journey.id}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`));
  }
  return ok(published);
}

/**
 * Pause, resume or archive. Activating needs a published version. Resuming a
 * waitlist journey releases the people who waited while it was paused (paced),
 * and is refused while its launch is archived. Resuming a product's sign-up
 * journey has it look again for who signed up meanwhile (./goLive.ts).
 * `withLaunch` when its launch is paused with it: turning the launch's emails on
 * turns this one on too.
 */
export async function setLifecycleJourneyStatus(
  ctx: TenantContext,
  journeyId: string,
  status: "active" | "paused" | "archived",
  deps: { db?: FirestoreLike; nowMs?: number; withLaunch?: boolean } = {},
): Promise<ServiceResult<LifecycleJourney & { released?: WaitlistReleaseSummary }>> {
  const repo = forTenant(ctx, deps.db);
  const journey = await repo.lifecycleJourneys.getById(journeyId);
  if (!journey || journey.status === "archived") return fail(404, "not_found");
  if (status === "active" && !journey.publishedVersion) return fail(409, "not_published");
  if (status === "active" && journey.audience?.kind === "waitlist") {
    const campaign = await repo.campaigns.getById(journey.audience.campaignId);
    if (!campaign) return fail(404, "launch_not_found");
    if (campaign.archivedAt) return fail(409, "launch_archived");
  }
  const nowMs = deps.nowMs ?? Date.now();
  const withLaunch = status === "paused" && deps.withLaunch === true && isWaitlistJourney(journey);
  const patch = {
    status,
    updatedAt: new Date(nowMs).toISOString(),
    ...(withLaunch || journey.pausedWithLaunch ? { pausedWithLaunch: withLaunch || null } : {}),
    // On again after a pause, it looks for who signed up meanwhile.
    ...(journey.goLiveSweep ? { goLiveSweep: null } : {}),
  };
  const releases = status === "active" && isWaitlistJourney(journey);
  // Nobody gets an email months late: whoever waited too long leaves before anything can go out.
  const overdue = releases ? await endLongOverdueWaitlistEnrolments(ctx, journeyId, { now: nowMs, db: deps.db }) : 0;
  await repo.lifecycleJourneys.update(journeyId, patch);
  const next = { ...journey, ...patch };
  if (releases) {
    const released = await releaseHeldWaitlistEnrolments(ctx, next, { now: nowMs, db: deps.db });
    return ok({ ...next, released: { ...released, expired: released.expired + overdue } });
  }
  return ok(next);
}

export const DeliveryInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  deliveryMode: DeliveryMode.optional(),
  testRecipients: z
    .object({
      userIds: z.array(z.string().min(1).max(256)).max(50),
      emails: z.array(z.string().email().max(254)).max(50),
    })
    .optional(),
  shadowInbox: z.string().email().max(254).nullable().optional(),
  caps: z
    .object({
      sendsPerDay: z.number().int().min(1).max(10000),
      enrolmentsPerDay: z.number().int().min(1).max(10000),
    })
    .optional(),
});

/**
 * Delivery settings. Shadow needs an inbox the operator controls (their own
 * address or a verified domain — shadow mail names the real recipient). Live
 * needs the published version's sender on a verified domain.
 */
export async function updateLifecycleDelivery(
  ctx: TenantContext,
  journeyId: string,
  input: unknown,
  deps: { db?: FirestoreLike; nowMs?: number; tenant?: Tenant | null } = {},
): Promise<ServiceResult<LifecycleJourney>> {
  const parsed = DeliveryInput.safeParse(input);
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const repo = forTenant(ctx, deps.db);
  const journey = await repo.lifecycleJourneys.getById(journeyId);
  if (!journey || journey.status === "archived") return fail(404, "not_found");
  const tenant = deps.tenant !== undefined ? deps.tenant : await getTenantById(ctx.tenantId, deps.db).catch(() => null);

  const next = { ...journey, ...parsed.data };
  if (parsed.data.shadowInbox && !isOwnOrVerifiedAddress(parsed.data.shadowInbox, { ownEmail: ctx.email, tenant })) {
    return fail(400, "shadow_inbox_not_allowed");
  }
  if (next.deliveryMode === "shadow" && !next.shadowInbox) return fail(400, "shadow_inbox_required");
  // Waitlist journeys send from the launch's sender, with its fallback, as they always have.
  if (next.deliveryMode === "live" && parsed.data.deliveryMode === "live" && !isWaitlistJourney(journey)) {
    const version = journey.publishedVersion
      ? await repo.lifecycleVersions.getById(versionDocId(journey.id, journey.publishedVersion))
      : null;
    const sender = (version?.settings ?? journey.draft.settings).sender;
    if (!lifecycleSender(tenant, sender).verified) return fail(409, "sender_unverified");
  }

  const patch = { ...parsed.data, updatedAt: new Date(deps.nowMs ?? Date.now()).toISOString() };
  await repo.lifecycleJourneys.update(journeyId, patch);
  return ok({ ...journey, ...patch });
}
