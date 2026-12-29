import { randomUUID } from "node:crypto";
import { CountBuffer } from "@/lib/loops/count";
import { rootOf, withRoot } from "@/lib/loops/made";
import { isRuleResultsKeptEnabled } from "@/lib/loops/picks/flags";
import { RunCache as LoopsRunCache } from "@/lib/loops/runCache";
import type { Made } from "@/lib/types/loopStamp";
import { claimLifecycleSend, forTenant, getTenantById, isStoppedBrand, listAllTenants, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import type { ConsentBasis, ProductConnection } from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";
import type {
  DeliveryMode,
  LifecycleEnrolment,
  LifecycleJourney,
  LifecycleSettings,
  LifecycleVersion,
  SendPolicy,
} from "@/lib/types/lifecycle";
import { contextBreakerOpen, fetchProductContext, recordContextHealth, type ContextResult } from "@/lib/connect/contextClient";
import { sendConnectionWebhook } from "@/lib/connect/webhookClient";
import { effectiveBasis } from "@/lib/connect/profile";
import type { ProductContext } from "@/lib/connect/protocol";
import { sendEmail, type EmailMessage, type EmailResult } from "@/lib/email";
import { isSuppressedFor } from "@/lib/email/suppression";
import { consentGate, noShadow, ShadowTally } from "@/lib/email/consentGate";
import { recordLiveProductGrant } from "@/lib/consent/record";
import type { ConsentInputs } from "@/lib/email/consentCheck";
import { countSendUnrecorded, sendMetadata } from "@/lib/email/sends";
import { lifecycleUnsubscribeLinks, resolvePrivacyUrl } from "@/lib/email/footer";
import { recordEmailEvent } from "@/lib/email/events";
import { METADATA_LIMIT_BYTES, enrolmentSendMetadata, metadataBytes } from "@/lib/email/mandrillWebhook";
import { inboxName, resolveFooterBrand } from "@/lib/email/sender";
import { resolveJourneyEmailStyle } from "@/lib/email/resolveEmailStyle";
import { linkTagging, type LinkTagging } from "@/lib/linkTags/load";
import type { AiDraft } from "@/lib/types/lifecycle";
import type { Translation } from "@/lib/types/translation";
import { emailVersionFor, versionLanguage, type EmailVersion } from "@/lib/i18n/emailVersion";
import { brandLanguages } from "@/lib/i18n/languageReaders";
import { normalizeLocale, DEFAULT_LOCALE } from "@/lib/i18n/locale";
import { translationIdOf } from "@/lib/types/translation";
import { decideNext, type Decision, type WalkResult, type WalkState } from "./planner";
import { nextNodeId } from "./graph";
import { localHour, nextWindowAt } from "./sendWindow";
import { renderLifecycleEmail, usesWhatsNewBlock, type RenderedEmail } from "./render";
import { approvedSectionFor, type ApprovedSection } from "@/lib/whatsNew/newsletter";
import { buildRecipientContext, buildRenderValues, nextStepOf, pickInsight, safeChecklist } from "./recipientContext";
import { allowsMarketing, isTestRecipient, lifecycleSender, lowestMode } from "./policy";
import {
  isLifecycleAiDraftsEnabled,
  isLifecycleConsentAtSendEnabled,
  isLifecycleDateStartEnabled,
  isLifecycleGoLiveSweepEnabled,
  isLifecycleJourneyLinksEnabled,
  isLifecycleSendTrackingEnabled,
  lifecycleModeCeiling,
  isWhatsNewBlockEnabled,
} from "./flags";
import { continueToNextJourneys, followersOf, type Follower } from "./chain";
import { personIdForProductUser } from "@/lib/ontology/personRef";
import { sweepGoLive } from "./goLive";
import { sweepDateStarts } from "./dateStart";
import { COUNTER_TTL_MS, counterDocId, utcDayKey } from "./enrol";
import { drainConnectionWebhooks, type WebhookDrainResult } from "./webhooksOut";
import { recipientClock, walkEnvFor, walkStateOf } from "./walk";
import { draftDocId, scheduleDraft, supersedeDrafts } from "./drafts";
import { decideSendVersion, type SendVersion } from "./decide";
import { prepareDraft, prepareDueDrafts, type PrepareDeps, type PrepareResult } from "./prepare";
import { runWaitlistTick } from "./waitlist/tick";
import { isPersonLinksEnabled } from "@/lib/audience/flags";
import { sweepPeople, syncOwedPeople } from "@/lib/audience/personSweep";
import { repairPendingMoves } from "@/lib/ontology/moves";
import { expireDueAgentActions } from "@/lib/ontology/agentActions";
import { isWaitlistEngineEnabled } from "./waitlist/flags";
import { isEntitiesEnabled } from "@/lib/connect/v2/flags";
import { dateStartOf, JOURNEY_ABOUT_DEFAULT } from "@/lib/types/lifecycle";
import { parseFactDate } from "@/lib/connect/dateFacts";
import { factDateMs } from "./fields";
import { entityViewFor, viewedUser, type EntityView } from "./entities";
import {
  cursorOf,
  DAY_MS,
  iso,
  leaseEnrolment,
  nextUtcMidnight,
  openRun,
  runWalkLoop,
  withLog,
  type DeliverResult,
  type EnrolmentRunOutcome,
} from "./enrolmentRun";

export type { EnrolmentRunOutcome } from "./enrolmentRun";

/**
 * The lifecycle RUNNER. Each due enrolment is one queue item, processed by the
 * 2-minute tick (Cloud Scheduler → /api/admin/lifecycle/tick):
 *
 *   lease → gates (journey / connection / user / hard stop / opt-outs)
 *         → walk the graph (planner.decideNext) with the product's live context
 *         → email: consent → recipient for the delivery mode → frequency cap
 *                  → render → claim (daily cap + pendingSend, atomically)
 *                  → send → commit
 *
 * Exactly-once-or-never: a send is claimed (`pendingSend`) before the provider
 * call. If the process dies before the commit, the next run records it as
 * `unknown` and moves on — it is never resent. Ambiguous provider answers are
 * treated the same way. At most one email per enrolment per run. The lease,
 * commit and walk loop are shared with waitlist journeys (./enrolmentRun.ts).
 */

export const LIFECYCLE_RUN_BUDGET_MS = 80_000;
/** The least time a tenant gets in a tick, however many tenants share it. */
const MIN_TENANT_SLICE_MS = 5_000;
const CONCURRENCY = 4;
const DUE_LIMIT = 50;
/** Re-check a blocked enrolment (paused journey, mode ceiling…) this often. */
const HOLD_MS = 30 * 60_000;
const PRODUCT_HOLD_DEFAULT_MS = 6 * 3600_000;
const PRODUCT_HOLD_MAX_MS = DAY_MS;
/** Runs that may fail handing someone on to the next journey before this one finishes without it. */
const HANDOVER_RETRIES = 3;
/** Minimum gap between two lifecycle emails to one user, across journeys. */
const FREQUENCY_GAP_MS = 20 * 3600_000;

export interface RunnerDeps {
  db?: FirestoreLike;
  now?: () => number;
  send?: (msg: EmailMessage) => Promise<EmailResult>;
  fetchContext?: typeof fetchProductContext;
  sendWebhook?: typeof sendConnectionWebhook;
  listTenants?: () => Promise<Tenant[]>;
  budgetMs?: number;
  /** AI line writer for draft preparation (tests inject a stub). */
  generate?: PrepareDeps["generate"];
}

/** Per-tick memo of the documents many enrolments share. */
export class RunCache {
  private tenantP?: Promise<Tenant | null>;
  private readonly journeys = new Map<string, Promise<LifecycleJourney | null>>();
  private readonly versions = new Map<string, Promise<LifecycleVersion | null>>();
  private readonly connections = new Map<string, Promise<ProductConnection | null>>();
  private readonly followers = new Map<string, Promise<Follower[]>>();
  private readonly translations = new Map<string, Promise<Translation | null>>();
  private readonly whatsNewSections = new Map<string, Promise<ApprovedSection | null>>();
  private linkTagsP?: Promise<LinkTagging | null>;
  readonly healthNoted = new Set<string>();
  /** Learning loops step 5 (4.1): the run's stamps, read once per kind, and its counts, written once when the run ends. */
  readonly stamps: LoopsRunCache;
  readonly counts: CountBuffer;
  /** Consent check shadow (CONSENT_CHECK_SHADOW_ENABLED): the run's disagreements, logged when it ends. */
  readonly consent = new ShadowTally();

  constructor(
    private readonly ctx: TenantContext,
    private readonly db?: FirestoreLike,
  ) {
    this.stamps = new LoopsRunCache({});
    this.counts = new CountBuffer({ db });
  }

  private memo<T>(map: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
    let p = map.get(key);
    if (!p) {
      p = load();
      map.set(key, p);
    }
    return p;
  }

  tenant(): Promise<Tenant | null> {
    this.tenantP ??= getTenantById(this.ctx.tenantId, this.db).catch(() => null);
    return this.tenantP;
  }
  journey(id: string) {
    return this.memo(this.journeys, id, () => forTenant(this.ctx, this.db).lifecycleJourneys.getById(id));
  }
  version(id: string) {
    return this.memo(this.versions, id, () => forTenant(this.ctx, this.db).lifecycleVersions.getById(id));
  }
  connection(id: string) {
    return this.memo(this.connections, id, () => forTenant(this.ctx, this.db).productConnections.getById(id));
  }
  /** The active journeys that continue from this one (LIFECYCLE_JOURNEY_LINKS_ENABLED). */
  followersOf(journey: Pick<LifecycleJourney, "id" | "connectionId">) {
    return this.memo(this.followers, journey.id, () => followersOf(this.ctx, journey, this.db));
  }
  /** One journey email in one language (ASSET_TRANSLATIONS_ENABLED), read once per tick. */
  translation(id: string) {
    return this.memo(this.translations, id, () => forTenant(this.ctx, this.db).translations.getById(id));
  }
  /**
   * A product's What's new section approved in the last 14 days (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED),
   * read once per tick for every email that has the block. Null: none, or the product's setting off.
   */
  whatsNew(connectionId: string, nowMs: number) {
    return this.memo(this.whatsNewSections, connectionId, () => approvedSectionFor(this.ctx, connectionId, { db: this.db, now: () => new Date(nowMs) }));
  }
  /** Tagging the brand's own links (LINK_TAGS_ENABLED), what it reads about the brand read once per tick. Null: the switch or its tick is off. */
  linkTags(): Promise<LinkTagging | null> {
    this.linkTagsP ??= this.tenant().then((t) => linkTagging(this.ctx, t, this.db));
    return this.linkTagsP;
  }
}

interface RunScope {
  ctx: TenantContext;
  deps: RunnerDeps;
  cache: RunCache;
  enrolment: LifecycleEnrolment;
  leaseId: string;
  journey: LifecycleJourney;
  version: LifecycleVersion;
  connection: ProductConnection;
  user: ProductUser;
  /** API v2 entities: what this run is about (`user` is already viewed through it). */
  entities?: EntityView;
  mode: DeliveryMode;
  tz: string;
  offsetMin: number;
  policy: SendPolicy;
  settings: LifecycleSettings;
  nowMs: number;
  /** Their consent record as this run read it (shadow and check), so a marketing email asks it again without a read. */
  consentInputs?: ConsentInputs | null;
}

/**
 * Process ONE enrolment if it's due and not leased elsewhere. Safe to call from
 * overlapping ticks: the lease makes it single-flight.
 */
export async function processEnrolment(
  ctx: TenantContext,
  enrolmentId: string,
  deps: RunnerDeps = {},
  opts: { cache?: RunCache; seed?: LifecycleEnrolment } = {},
): Promise<EnrolmentRunOutcome> {
  if (opts.cache) return processWith(ctx, enrolmentId, deps, { ...opts, cache: opts.cache });
  // One enrolment on its own (Run next step now): its counts are written when it is done.
  const cache = new RunCache(ctx, deps.db);
  try {
    return await processWith(ctx, enrolmentId, deps, { ...opts, cache });
  } finally {
    try {
      await cache.counts.flush();
    } finally {
      cache.consent.flush();
    }
  }
}

async function processWith(
  ctx: TenantContext,
  enrolmentId: string,
  deps: RunnerDeps,
  opts: { cache: RunCache; seed?: LifecycleEnrolment },
): Promise<EnrolmentRunOutcome> {
  const clock = deps.now ?? Date.now;
  const cache = opts.cache;
  const repo = forTenant(ctx, deps.db);
  const nowMs = clock();

  const seed = opts.seed ?? (await repo.lifecycleEnrolments.getById(enrolmentId));
  if (!seed || seed.status !== "active") return "not_due";
  // Versions are immutable, so it's safe to load before the lease.
  const version = await cache.version(seed.versionId);

  const leaseId = randomUUID();
  const leased = await leaseEnrolment(repo.lifecycleEnrolments, enrolmentId, { nowMs, leaseId, version });
  if (!leased) return "not_due";

  const retireDrafts = () =>
    supersedeDrafts(ctx, enrolmentId, { db: deps.db, nowMs }).catch((err) => {
      console.warn(`[lifecycle] supersede drafts ${ctx.tenantId}/${enrolmentId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      return 0;
    });
  const run = openRun(repo.lifecycleEnrolments, enrolmentId, {
    leaseId,
    nowMs,
    clock,
    label: `${ctx.tenantId}/${enrolmentId}`,
    onFinished: retireDrafts,
  });
  const { log, stop, hold } = run;

  try {
    if (!version) return await stop("version_missing");
    const journey = await cache.journey(leased.journeyId);
    if (!journey || journey.status === "archived") return await stop("journey_archived");
    if (journey.status !== "active") return await hold(nowMs + HOLD_MS, "journey_paused");
    const connection = await cache.connection(leased.connectionId);
    if (!connection || connection.status === "revoked") return await stop("connection_revoked");
    if (connection.status !== "active") return await hold(nowMs + HOLD_MS, "connection_paused");
    const stored = await repo.productUsers.getById(leased.productUserId);
    if (!stored || stored.status !== "active") return await stop("user_deleted");

    const settings = version.settings;
    // API v2 entities: which of their workspaces, brands or projects this run is about.
    const about = isEntitiesEnabled() ? (settings.about ?? JOURNEY_ABOUT_DEFAULT) : null;
    const entities: EntityView | undefined = about
      ? entityViewFor(stored, about, connection.catalog, { pinned: leased.entityId ?? null, triggerId: leased.entityId ?? null })
      : undefined;
    if (about?.mode === "each" && !entities?.entity) return await stop("entity_removed");
    if (about?.mode === "one" && about.pick !== "focus" && entities?.entity && entities.entity.id !== leased.entityId) {
      // Every rule but `focus` keeps its first choice, so a sequence never switches mid-way.
      await repo.lifecycleEnrolments.update(enrolmentId, { entityId: entities.entity.id });
      log("entity_chosen", entities.entity.id);
    }
    const user = entities ? viewedUser(stored, entities, connection.catalog) : stored;
    const policy = settings.sendPolicy;
    const anchorMs = Date.parse(leased.anchorAt);
    if (policy.hardStopDays !== null && nowMs > anchorMs + policy.hardStopDays * DAY_MS) return await stop("hard_stop");
    if (user.emailPreferences[settings.category.key]?.subscribed === false) return await stop("unsubscribed_in_product");
    // API v2: exclusion and the product's opt-out are stored state — no context pull needed.
    if (user.excluded) return await stop(`excluded: ${user.excluded.reason}`);
    if (user.subscribed === false) return await stop("unsubscribed_in_product");
    // Their opt-outs (and, with F2's switches, the consent record for this product's service
    // email: a stop on everything, this category's one-click; the product's own no was checked above).
    // A journey in shadow delivery mails the operator, so shadow neither reads nor counts it.
    let consentInputs: ConsentInputs | null | undefined;
    if (user.email) {
      const email = user.email;
      const consent = await consentGate(
        ctx,
        "product_journey",
        { email, purpose: "product_email", scope: `product:${connection.id}`, service: true, topic: settings.category.key, productAllows: true },
        async () => !(await isSuppressedFor(ctx, email, settings.category.key, deps.db)),
        { db: deps.db, tally: cache.consent, ...(lowestMode(leased.mode, journey.deliveryMode, lifecycleModeCeiling()) === "shadow" ? noShadow() : {}) },
      );
      // With the check on (CONSENT_CHECK_ENABLED) the record decides, and the stop keeps why.
      if (!consent.ok) return await stop(consent.by === "record" ? `consent: ${consent.why ?? "never_agreed"}` : "unsubscribed");
      consentInputs = consent.inputs ?? undefined;
    }
    // A journey that started when a date passed stops once that date has moved on (they came
    // back). Here from the stored state; again below from the product's live answer.
    const dateMoved = dateMovedCheck(leased, settings);
    if (dateMoved?.(parseFactDate(user.facts?.[dateMoved.fact]?.value))) return await stop("date_moved");
    const mode = lowestMode(leased.mode, journey.deliveryMode, lifecycleModeCeiling());
    // Held for its mode and never started: once the trigger's window has passed it
    // leaves, instead of sending the whole sequence late when the mode opens up.
    if (
      isLifecycleGoLiveSweepEnabled() &&
      mode === "test" &&
      !isTestRecipient(journey, user) &&
      leased.sentItems.length === 0 &&
      nowMs - anchorMs > settings.trigger.maxEventAgeHours * 3600_000
    ) {
      return await stop("window_passed");
    }

    const scope: RunScope = {
      ctx,
      deps,
      cache,
      enrolment: leased,
      leaseId,
      journey,
      version,
      connection,
      user,
      entities,
      mode,
      ...recipientClock(user, connection, version),
      policy,
      settings,
      nowMs,
      consentInputs,
    };

    const startCursor = leased.cursor?.nodeId ?? null;
    const excluded = new Set<string>();
    let context: ProductContext | null = null;
    const env = (state: WalkState, c: ProductContext | null, probe?: { used: boolean }) =>
      walkEnvFor({
        version,
        user,
        connection,
        context: c,
        tz: scope.tz,
        offsetMin: scope.offsetMin,
        anchorMs,
        emailsSent: () => state.sent.filter((s) => s.status !== "skipped").length,
        excluded,
        probe,
        entities,
      });

    // Walk once without context: a run that only reaches a wait needs no call
    // to the product. Anything that reads the user's state (a condition, a pool
    // pick, a send) gets ONE live context pull — when the product has a context
    // endpoint (it's optional: the stored state is used otherwise) — then the
    // walk is redone with it.
    const state: WalkState = walkStateOf(leased, nowMs);
    const probe = { used: false };
    let walk: WalkResult = decideNext(state, env(state, null, probe));
    // About each entity separately: at most one email a day to the person across them.
    if (about?.mode === "each" && walk.decision.kind === "send") {
      const siblings = await repo.lifecycleEnrolments.find({ where: [["productUserId", "==", stored.id]], limit: 60 });
      const lastMs = Math.max(
        0,
        ...siblings
          .filter((e) => e.journeyId === journey.id && e.id !== enrolmentId && e.lastSentAt)
          .map((e) => Date.parse(e.lastSentAt!)),
      );
      if (nowMs - lastMs < DAY_MS) return await hold(lastMs + DAY_MS, "entity_frequency_cap");
    }
    const hasEndpoint = Boolean(connection.contextEndpoint?.enabled && connection.contextEndpoint.url);
    if (hasEndpoint && (probe.used || walk.decision.kind === "send")) {
      if (contextBreakerOpen(connection, nowMs)) {
        // Recent pulls failed: don't spend this tick waiting on the product.
        log("context_skipped", "recent pulls failed; using the stored state");
      } else {
        const res = await (deps.fetchContext ?? fetchProductContext)(
          connection,
          {
            userId: user.externalUserId,
            purpose: "send",
            journeyId: journey.id,
            nodeId: startCursor,
            // Only when the email is about one entity: products that don't send entities never see the field.
            ...(entities?.entity ? { entity: { id: entities.entity.id, kind: entities.entity.entity.kind } } : {}),
          },
          { db: deps.db, nowMs },
        );
        await noteContextHealth(scope, res);
        if (res.ok) {
          context = res.context;
          if (context.exit) return await stop(`product_exit: ${context.exit.reason}`);
          // The live date, just before an email: someone who came back this morning isn't nudged.
          if (dateMoved?.(factDateMs(dateMoved.fact, { context, user }))) return await stop("date_moved");
          if (context.hold) {
            const asked = context.hold.until ? Date.parse(context.hold.until) : nowMs + PRODUCT_HOLD_DEFAULT_MS;
            const until = Math.min(Math.max(asked, nowMs + 60_000), nowMs + PRODUCT_HOLD_MAX_MS);
            return await hold(until, "product_hold", context.hold.reason);
          }
        } else {
          log("context_unavailable", res.error);
        }
      }
      walk = decideNext(state, env(state, context));
    }

    return await runWalkLoop(run, walk, {
      enrolment: leased,
      mode: scope.mode,
      excluded,
      clock,
      walk: (s) => decideNext(s, env(s, context)),
      deliver: (d, s, usedInsightIds) => deliver(scope, d, context, usedInsightIds, s),
      onWaitBooked: async (s, runAtMs) => {
        if (!isLifecycleAiDraftsEnabled()) return;
        // Predict the email this booked slot will send; if it carries an AI
        // line, book a draft so it can be written and reviewed ahead of time.
        const ahead = decideNext({ ...s, nowMs: runAtMs }, env(s, context)).decision;
        if (ahead.kind === "send") {
          await scheduleDraft(
            ctx,
            { enrolment: leased, version, nodeId: ahead.nodeId, poolId: ahead.pool.id, item: ahead.item, sendAtMs: runAtMs },
            { db: deps.db, nowMs },
          ).catch((err) => {
            console.warn(`[lifecycle] draft booking ${ctx.tenantId}/${enrolmentId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
          });
        }
      },
      // They reached the end: hand them on to the journeys that continue from this one,
      // BEFORE the commit — a failure retries the run, and enrolling again enrols nobody twice.
      // It gets a run of its own, so a retry never touches the record of the last email.
      completeInOwnRun: isLifecycleJourneyLinksEnabled(),
      beforeComplete: isLifecycleJourneyLinksEnabled()
        ? async () => {
            try {
              const handed = await continueToNextJourneys(
                ctx,
                {
                  from: journey,
                  user: stored,
                  entityId: leased.entityId ?? null,
                  consentPolicy: connection.consentPolicy,
                  followers: await cache.followersOf(journey),
                  connection,
                },
                { db: deps.db, nowMs: clock() },
              );
              for (const h of handed) {
                if (h.outcome === "skipped") log("not_continued", `${h.name}: ${(h.reason ?? "skipped").replace(/_/g, " ")}`);
                else log("continued", h.name);
              }
            } catch (err) {
              // A few retries, then this journey still finishes: the next journey's trouble isn't its own.
              if (leased.failures < HANDOVER_RETRIES) throw err;
              const m = err instanceof Error ? err.message.slice(0, 200) : "error";
              console.error(`[lifecycle] hand-on failed ${ctx.tenantId}/${enrolmentId}: ${m}`);
              log("not_continued", `couldn't hand on: ${m}`);
            }
          }
        : undefined,
      onFinished: retireDrafts,
    });
  } catch (err) {
    return run.fail(err, leased.failures);
  }
}

/**
 * For an enrolment in a journey that starts when a date passes (LIFECYCLE_DATE_START) and
 * stops when it moves: whether a date (epoch ms; null = unknown) is later than the one they
 * entered on. Null when this enrolment has no such rule. An unknown date never stops anyone.
 */
function dateMovedCheck(
  enrolment: Pick<LifecycleEnrolment, "dateAt">,
  settings: LifecycleSettings,
): (((dateMs: number | null) => boolean) & { fact: string }) | null {
  const start = isLifecycleDateStartEnabled() ? dateStartOf(settings) : null;
  const enteredMs = enrolment.dateAt ? Date.parse(enrolment.dateAt) : NaN;
  if (!start?.stopWhenDateMoves || !Number.isFinite(enteredMs)) return null;
  return Object.assign((dateMs: number | null) => dateMs !== null && dateMs > enteredMs, { fact: start.fact });
}

/** Record context health at most once per connection per tick. */
async function noteContextHealth(s: RunScope, res: ContextResult): Promise<void> {
  if (s.cache.healthNoted.has(s.connection.id)) return;
  s.cache.healthNoted.add(s.connection.id);
  await recordContextHealth(s.ctx, s.connection, res, s.deps.db).catch(() => {});
}

async function deliver(
  s: RunScope,
  d: Extract<Decision, { kind: "send" }>,
  context: ProductContext | null,
  usedInsightIds: string[],
  state: WalkState,
): Promise<DeliverResult> {
  const { ctx, deps, journey, connection, user, settings, mode } = s;
  const { item } = d;
  const clock = deps.now ?? Date.now;
  const holdFor = (ms: number, event: string, detail?: string): DeliverResult => ({ kind: "hold", untilMs: s.nowMs + ms, event, detail });
  const nextDayWindow = () => nextWindowAt(s.nowMs, s.tz, s.policy, s.offsetMin, { afterLocalDateOfMs: s.nowMs });

  // The product can opt the user out of this category in its own context.
  if (context?.consent?.categories?.[settings.category.key] === false) return { kind: "exit", reason: "unsubscribed_in_product" };
  // Marketing needs a basis this connection accepts; service mail doesn't. Without
  // one the email is skipped, so it never goes out late when consent arrives
  // (flag off: held until then, however long that takes).
  let basis: ConsentBasis | null = null;
  if (item.messageClass === "marketing") {
    basis = context?.consent?.basis
      ? effectiveBasis(context.consent.basis, user.email, connection)
      : (user.consent?.basis ?? "none");
    if (!allowsMarketing(connection.consentPolicy, basis)) {
      if (isLifecycleConsentAtSendEnabled()) return { kind: "skipped", reason: "no_marketing_consent" };
      return { kind: "hold", untilMs: nextDayWindow(), event: "waiting_for_consent", detail: `basis: ${basis}` };
    }
  }
  if (!user.email) return { kind: "hold", untilMs: nextDayWindow(), event: "no_email" };

  // Who actually receives it, by delivery mode.
  let to = user.email;
  if (mode === "test" && !isTestRecipient(journey, user)) return holdFor(HOLD_MS, "mode_blocked", "test mode: not a test recipient");
  if (mode === "shadow") {
    if (!journey.shadowInbox) return holdFor(HOLD_MS, "no_shadow_inbox");
    to = journey.shadowInbox;
  }
  // A marketing class email to the person asks the record too (F2): an admin's Withdraw or their
  // own stop ends it, while the product's service emails keep going. The product's live basis, just
  // checked, counts as its agreement while no stop names the email (productLive), and is kept on
  // the record when the record has none. Shadow delivery mails the operator, so it isn't asked.
  if (item.messageClass === "marketing" && mode !== "shadow") {
    const consent = await consentGate(
      ctx,
      "product_journey_marketing",
      { email: user.email, purpose: "product_email", scope: `product:${connection.id}`, marketingClass: true, topic: settings.category.key, productAllows: true, productLive: true },
      () => true,
      { db: deps.db, tally: s.cache.consent, inputs: s.consentInputs ?? undefined },
    );
    // Skipped, never held: the journey goes on to its service emails, as a missing basis does.
    if (!consent.ok) return { kind: "skipped", reason: `consent: ${consent.why ?? "never_agreed"}` };
    if (consent.by === "record" && !consent.proof && basis) await recordLiveProductGrant(ctx, connection, user, basis, { db: deps.db });
  }
  const tenant = await s.cache.tenant();
  const sender = lifecycleSender(tenant, settings.sender);
  if (mode === "live" && !sender.verified) return holdFor(HOLD_MS, "sender_unverified");
  const postalAddress = tenant?.emailSenderConfig?.postalAddress?.trim() || null;
  if (mode === "live" && item.messageClass === "marketing" && !postalAddress) return holdFor(HOLD_MS, "postal_address_missing");

  // At most one lifecycle email per user per FREQUENCY_GAP, across journeys.
  const others = await forTenant(ctx, deps.db).lifecycleEnrolments.find({
    where: [["productUserId", "==", user.id]],
    limit: 20,
  });
  const recent = others
    .filter((e) => e.id !== s.enrolment.id && e.lastSentAt)
    .map((e) => Date.parse(e.lastSentAt!))
    .filter((ms) => s.nowMs - ms < FREQUENCY_GAP_MS);
  if (recent.length > 0) {
    const until = nextWindowAt(Math.max(...recent) + FREQUENCY_GAP_MS, s.tz, s.policy, s.offsetMin);
    return { kind: "hold", untilMs: until, event: "frequency_cap" };
  }

  // Render. Shadow mail carries no real unsubscribe token (the operator's
  // inbox must never be able to unsubscribe the real user).
  const links =
    mode === "shadow"
      ? { pageUrl: "", apiUrl: "" }
      : lifecycleUnsubscribeLinks({
          tenantId: ctx.tenantId,
          email: user.email,
          recipientId: user.id,
          connectionId: connection.id,
          category: settings.category.key,
          categoryLabel: settings.category.label,
        });
  if (mode !== "shadow" && item.messageClass === "marketing" && !links.apiUrl) {
    return holdFor(HOLD_MS, "unsubscribe_unconfigured");
  }
  const privacyUrl = resolvePrivacyUrl(tenant);
  const rc = buildRecipientContext({
    user,
    connection,
    context,
    emailsSent: state.sent.filter((x) => x.status !== "skipped").length,
    enrolledAtMs: state.anchorMs,
    nowMs: s.nowMs,
    entities: s.entities,
  });
  const steps = safeChecklist(rc, connection.linkDomains);
  const footer = {
    brand: sender.fromName || resolveFooterBrand(tenant, null),
    unsubscribeUrl: links.pageUrl || privacyUrl,
    managePreferencesUrl: links.pageUrl || privacyUrl,
    privacyUrl,
    postalAddress,
  };
  // Every version (standard, AI, test, shadow) wears the same Email style: the journey's own look
  // as last published (whatever version this enrolment is on), else the brand's; null = today's look.
  const style = resolveJourneyEmailStyle(tenant, journey.emailStyle);
  // The reader's language (ASSET_TRANSLATIONS_ENABLED): the approved translation of this email in
  // their own language, else the brand's. Test and shadow mail show what the person would get.
  const base = normalizeLocale(tenant?.defaultLocale) ?? DEFAULT_LOCALE;
  const languages = brandLanguages(tenant);
  const versionIn = (lang: string | null) =>
    emailVersionFor({ item, base, lang, load: (l) => s.cache.translation(translationIdOf(journey.id, d.pool.id, item.id, l)) });
  const baseVersion: EmailVersion<typeof item> = { item, language: null };
  let readerVersion = await versionIn(versionLanguage(user.locale, base, languages));
  // The What's new block (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED): the product's approved section, read
  // only for an email that has the block. None: the block renders nothing and the email still sends.
  const section =
    isWhatsNewBlockEnabled() && (usesWhatsNewBlock(item) || usesWhatsNewBlock(readerVersion.item)) ? await s.cache.whatsNew(connection.id, s.nowMs) : null;
  const whatsNew = section ? { markdown: section.markdown } : null;
  // The brand's own links, tagged with this journey and step (LINK_TAGS_ENABLED). Only an email that
  // really goes to the person: a test or a practice run would count as something that went out.
  const nextStep = nextStepOf(context, steps, connection.linkDomains);
  const tagging = mode === "live" ? await s.cache.linkTags() : null;
  const tagger = await tagging?.tagger({ kind: "journey", id: journey.id, step: d.nodeId, title: journey.name }, [
    ...[item, readerVersion.item].flatMap((v) => [v.body, v.layout ? JSON.stringify(v.layout) : null]),
    ...steps.map((step) => step.url),
    nextStep?.url,
    whatsNew?.markdown,
  ]);
  // A step's address in the product's catalog is the same for everyone. One only its app sent could
  // be made for this person (a link that signs them in), so it goes out exactly as it came.
  const everyones = new Set(connection.catalog.onboardingSteps.map((step) => step.url));
  const linkTags = tagger ? { html: tagger.html, step: (url: string) => (everyones.has(url) ? tagger.address(url) : url) } : null;
  const renderWith = (
    insight: ProductContext["insights"][number] | null,
    aiLine: string | null,
    subject?: string | null,
    v: EmailVersion<typeof item> = readerVersion,
  ): RenderedEmail =>
    renderLifecycleEmail({
      item: subject ? { ...v.item, subject } : v.item,
      values: buildRenderValues({ user, connection, rc, context, insight, aiLine, footer, whatsNew }),
      shadowFor: mode === "shadow" ? user.email : null,
      style,
      language: v.language,
      links: linkTags,
    });

  const standardInsight = pickInsight(context, usedInsightIds, nextStep?.id ?? null);
  let standard = renderWith(standardInsight, null);
  // A translation that leaves a token without a value, or the subject empty, where the base doesn't:
  // the base goes out instead, so nobody misses the email for it.
  if (readerVersion.language && (standard.missing.length > 0 || !standard.subject)) {
    readerVersion = baseVersion;
    standard = renderWith(standardInsight, null);
  }
  if (standard.missing.length > 0) return { kind: "exclude", reason: `missing ${standard.missing.join(", ")}` };
  if (!standard.subject) return { kind: "exclude", reason: "empty subject" };

  // An AI-line email: render the reviewed line too (if there is one); the send
  // transaction then picks the version from the FRESHEST draft.
  const isAi = item.personalization === "ai_line";
  const aiOn = isLifecycleAiDraftsEnabled();
  const requireApproval = s.enrolment.requireApproval;
  const draftId = isAi ? draftDocId(s.enrolment.id, d.pool.id, item.id) : null;
  let aiEmail: { email: RenderedEmail; draftVersion: number } | null = null;
  // What made the AI line, read with the draft: the email's stamp names it as its root.
  let lineMade: Made | undefined;
  if (draftId) {
    const pre = await forTenant(ctx, deps.db).lifecycleDrafts.getById(draftId);
    lineMade = pre?.made;
    const preVersion = decideSendVersion({ draft: pre, requireApproval, context, aiEnabled: aiOn });
    if (pre && preVersion.version === "ai") {
      // The line's language picks its version: the line was written for the email it goes in.
      const lineVersion = readerVersion.language || pre.language ? await versionIn(versionLanguage(pre.language ?? DEFAULT_LOCALE, base, languages)) : readerVersion;
      const lineInsight = context?.insights.find((i) => i.id === preVersion.insightId) ?? null;
      let email = renderWith(lineInsight, preVersion.aiLine, preVersion.subject, lineVersion);
      // As for the standard email: a translation that can't fill its tokens never costs the email.
      if (lineVersion.language && (email.missing.length > 0 || !email.subject)) email = renderWith(lineInsight, preVersion.aiLine, preVersion.subject, baseVersion);
      if (email.missing.length === 0 && email.subject) aiEmail = { email, draftVersion: pre.draftVersion };
    }
  }

  // Claim: the day's send slot + pendingSend (+ the draft), in one transaction.
  const atMs = clock();
  const counterId = counterDocId(journey.id, atMs);
  const picked: { v: SendVersion | null; prevStatus: AiDraft["status"] | null } = { v: null, prevStatus: null };
  const claim = await claimLifecycleSend(
    ctx,
    {
      enrolmentId: s.enrolment.id,
      leaseId: s.leaseId,
      pendingSend: { nodeId: d.nodeId, poolId: d.pool.id, itemId: item.id, at: iso(atMs) },
      counter: { id: counterId, journeyId: journey.id, day: utcDayKey(atMs), cap: journey.caps.sendsPerDay, ttlAt: new Date(atMs + COUNTER_TTL_MS) },
      updatedAt: iso(atMs),
      ...(draftId
        ? {
            draft: {
              id: draftId,
              decide: (current: Record<string, unknown> | null) => {
                const fresh = current as AiDraft | null;
                let v = decideSendVersion({ draft: fresh, requireApproval, context, aiEnabled: aiOn });
                if (v.version === "ai" && (!aiEmail || fresh?.draftVersion !== aiEmail.draftVersion)) {
                  // Edited between our read and the send, or the AI version didn't render.
                  v = requireApproval
                    ? { version: "skip", reason: "approval_required" }
                    : { version: "fallback", reason: aiEmail ? "changed_during_send" : "render_failed" };
                }
                picked.v = v;
                picked.prevStatus = fresh?.status ?? null;
                return {
                  send: v.version !== "skip",
                  patch: fresh
                    ? {
                        status: "used",
                        usedVersion: v.version,
                        usedAt: iso(atMs),
                        fallbackReason: v.version === "fallback" ? v.reason : (fresh.fallbackReason ?? null),
                        draftVersion: fresh.draftVersion + 1,
                        updatedAt: iso(atMs),
                      }
                    : null,
                };
              },
            },
          }
        : {}),
    },
    deps.db,
  );
  if (claim === "lost_lease") return { kind: "lost_lease" };
  if (claim === "capped") {
    return { kind: "hold", untilMs: nextWindowAt(nextUtcMidnight(atMs), s.tz, s.policy, s.offsetMin), event: "daily_cap" };
  }
  const v = picked.v;
  if (claim === "declined") return { kind: "skipped", reason: v?.version === "skip" ? v.reason : "declined" };

  const useAi = v?.version === "ai" && aiEmail !== null;
  const email = useAi ? aiEmail!.email : standard;
  // Opens and clicks: the journey's live setting, so a change reaches people already part-way
  // through; a journey published before that keeps its version's.
  const recorded = isLifecycleSendTrackingEnabled();
  const tracking = (recorded && journey.tracking) || settings.tracking;
  const version: "standard" | "ai" | "fallback" = !isAi ? "standard" : useAi ? "ai" : "fallback";
  const fallbackNote = v?.version === "fallback" ? v.reason : null;
  const insightId = v?.version === "ai" ? v.insightId : standard.insightUsed ? (standardInsight?.id ?? null) : null;
  // The person as they are now (ONTOLOGY_PERSON_IDS_ENABLED): on the send record and the send row, never in the metadata.
  const personId = personIdForProductUser(ctx.tenantId, user, connection);
  // What made the email (LOOPS_ENABLED, learning loops step 5): YouGrow picked when it went, in
  // the journey's window, and its AI line, when one went out, is its root. Read once per run.
  const made = withRoot(await s.cache.stamps.stamp(ctx, "send_time"), useAi ? rootOf(lineMade) : undefined);
  // The hour it goes, kept with its insight on the enrolment and on its send record (RULE_RESULTS_KEPT_ENABLED).
  const hour = isRuleResultsKeptEnabled() ? localHour(atMs, s.tz) : undefined;
  // The send record and its short {t, s}, for an email that doesn't name its enrolment.
  const sent =
    mode === "shadow" || recorded
      ? null
      : await sendMetadata(
          ctx,
          {
            tenantId: ctx.tenantId,
            journeyId: journey.id,
            nodeId: d.nodeId,
            signupId: user.id,
            variantId: item.id,
            campaignId: "",
            recipientKind: "product_user",
            connectionId: connection.id,
          },
          "lifecycle",
          { db: deps.db, personId, made, ...(hour === undefined ? {} : { chose: { hour, insightId } }) },
        );
  // Named by its enrolment: its opens and clicks belong to this entry, not to an earlier
  // one's same email, and the whole of it fits what the provider keeps (250 bytes; the
  // older form is 240 for a seven-letter brand id, and is dropped whole once it's over).
  const metadata = sent ? sent.metadata : enrolmentSendMetadata({ tenantId: ctx.tenantId, enrolmentId: s.enrolment.id, nodeId: d.nodeId, variantId: item.id });

  const result = await (deps.send ?? sendEmail)({
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
    fromEmail: sender.fromEmail,
    fromName: inboxName(tenant, sender),
    replyTo: sender.replyTo,
    track: { opens: tracking.opens, clicks: tracking.clicks },
    // Shadow mail isn't attributed: opens in the operator's inbox aren't the user's.
    ...(mode === "shadow"
      ? { tags: ["lifecycle-shadow"] }
      : { tags: ["lifecycle"], metadata }),
    ...(links.apiUrl ? { listUnsubscribe: { url: links.apiUrl, oneClick: true } } : {}),
  }).catch(
    // sendEmail doesn't throw; if it ever does, the message may have gone out.
    (err): EmailResult => ({ sent: false, provider: "mandrill", reason: err instanceof Error ? err.message.slice(0, 120) : "error", ambiguous: true }),
  );

  const note = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(" · ") || null;
  // What went out, kept with the send: the template can't say (tokens are filled per person).
  const wentOut = recorded
    ? {
        subject: email.subject,
        ...(useAi && v?.version === "ai" && v.aiLine ? { line: v.aiLine } : {}),
        // Shadow mail goes to the operator's inbox: its opens are never the person's.
        tracked: mode === "shadow" ? { opens: false, clicks: false } : { opens: tracking.opens, clicks: tracking.clicks },
      }
    : {};
  if (result.sent || result.provider === "log") {
    // Counted once per email, in the run's buffer; shadow mail goes to the operator, not a person.
    if (mode !== "shadow") {
      s.cache.counts.made(ctx, "send_time", made, { type: "email_send" });
      // An email that names its enrolment writes no send record, so no record keeps its stamp:
      // counted `records_off` beside made, so coverage shows it (4.2 row 4). Otherwise what its
      // send record didn't keep, if anything.
      if (recorded) await countSendUnrecorded(ctx, made, "send_time", { counts: s.cache.counts });
      else if (sent?.unrecorded) await countSendUnrecorded(ctx, made, "send_time", { counts: s.cache.counts }, sent.unrecorded);
    }
    if (result.sent && mode !== "shadow") {
      await recordEmailEvent(
        ctx,
        {
          campaignId: "",
          recipientKind: "product_user",
          connectionId: connection.id,
          ...(recorded ? { enrolmentId: s.enrolment.id } : {}),
          journeyId: journey.id,
          nodeId: d.nodeId,
          signupId: user.id,
          variantId: item.id,
          type: "send",
          test: mode === "test",
          // Only Mandrill tells of a click, and never whose it was once the metadata is over its limit.
          clicksTracked: tracking.clicks && result.provider === "mandrill" && metadataBytes(metadata) <= METADATA_LIMIT_BYTES,
          ts: iso(atMs),
          mandrillMessageId: result.id ?? null,
          personId,
        },
        deps.db,
      ).catch(() => {});
    }
    return {
      kind: "sent",
      status: "sent",
      reason: note(fallbackNote, result.sent ? null : "log provider (not delivered)"),
      insightId,
      atMs,
      version,
      hour,
      ...wentOut,
    };
  }
  if (result.ambiguous) {
    return { kind: "sent", status: "unknown", reason: note(fallbackNote, result.reason ?? "ambiguous"), insightId, atMs, version, hour, ...wentOut };
  }

  // A definite failure: nothing went out, so give the day's slot back and put
  // the draft back as it was — the retry makes the same choice.
  await forTenant(ctx, deps.db)
    .lifecycleCounters.claim(counterId, (cur) => ({ sends: Math.max(0, cur.sends - 1) }))
    .catch(() => {});
  const prevStatus = picked.prevStatus;
  if (draftId && prevStatus) {
    await forTenant(ctx, deps.db)
      .lifecycleDrafts.claim(draftId, (cur) =>
        cur.status === "used"
          ? { status: prevStatus, usedVersion: null, usedAt: null, draftVersion: cur.draftVersion + 1, updatedAt: iso(clock()) }
          : null,
      )
      .catch(() => {});
  }
  return { kind: "failed", reason: `${result.provider}: ${result.reason ?? "failed"}` };
}

// ---- Tick ----------------------------------------------------------------------------------

export interface TenantRunResult {
  due: number;
  outcomes: Partial<Record<EnrolmentRunOutcome, number>>;
  deferred: number;
  webhooks: WebhookDrainResult;
  drafts: PrepareResult;
}

/** Drain one tenant: its due enrolments (4 at a time), outbound webhooks, then AI-line drafts to prepare. */
export async function drainLifecycleTenant(
  ctx: TenantContext,
  deps: RunnerDeps = {},
  deadlineAt?: number,
): Promise<TenantRunResult> {
  const clock = deps.now ?? Date.now;
  const deadline = deadlineAt ?? clock() + (deps.budgetMs ?? LIFECYCLE_RUN_BUDGET_MS);
  const due = await forTenant(ctx, deps.db).lifecycleEnrolments.find({
    where: [
      ["status", "==", "active"],
      ["nextRunAt", "<=", iso(clock())],
    ],
    orderBy: [["nextRunAt", "asc"]],
    limit: DUE_LIMIT,
  });
  const cache = new RunCache(ctx, deps.db);
  const outcomes: TenantRunResult["outcomes"] = {};
  let deferred = 0;
  let next = 0;
  const worker = async () => {
    while (next < due.length) {
      const e = due[next++]!;
      if (clock() >= deadline) {
        deferred += 1;
        continue;
      }
      const o = await processEnrolment(ctx, e.id, deps, { cache, seed: e }).catch((err) => {
        console.error(`[lifecycle] ${ctx.tenantId}/${e.id}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
        return "failed" as const;
      });
      outcomes[o] = (outcomes[o] ?? 0) + 1;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, due.length) }, worker));
  // The run's counts, in one write for the brand (learning loops step 5).
  try {
    await cache.counts.flush();
  } finally {
    cache.consent.flush();
  }

  const webhooks =
    clock() < deadline
      ? await drainConnectionWebhooks(ctx, { db: deps.db, now: clock, deadlineAt: deadline, send: deps.sendWebhook }).catch(
          (err): WebhookDrainResult => {
            console.error(`[lifecycle] webhooks ${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            return { delivered: 0, failed: 0, expired: 0 };
          },
        )
      : { delivered: 0, failed: 0, expired: 0 };
  const drafts: PrepareResult =
    isLifecycleAiDraftsEnabled() && clock() < deadline
      ? await prepareDueDrafts(ctx, {
          db: deps.db,
          now: clock,
          deadlineAt: deadline,
          fetchContext: deps.fetchContext,
          generate: deps.generate,
        }).catch((err): PrepareResult => {
          console.error(`[lifecycle] drafts ${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
          return { prepared: 0, fallback: 0, superseded: 0 };
        })
      : { prepared: 0, fallback: 0, superseded: 0 };
  return { due: due.length, outcomes, deferred, webhooks, drafts };
}

/**
 * What a stopped brand still owes people (src/lib/brands/stop.ts), in place of its turn: its app is
 * told who unsubscribed, a person's record that couldn't follow an erase or a change does now, and
 * details typed into a suggestion go when its time is up. No journey moves, nobody is enrolled and
 * nothing is written for anyone. Each part runs even when one before it fails.
 */
async function settleStoppedBrand(ctx: TenantContext, deps: RunnerDeps, total: LifecycleTickResult, opts: { product: boolean; deadline: number }): Promise<void> {
  const clock = deps.now ?? Date.now;
  const part = async (what: string, work: () => Promise<void>) => {
    if (clock() >= opts.deadline) return;
    await work().catch((err: unknown) =>
      console.warn(`[lifecycle] stopped brand ${ctx.tenantId} (${ctx.region}) ${what} failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`),
    );
  };
  if (opts.product) {
    await part("webhooks", async () => {
      const w = await drainConnectionWebhooks(ctx, { db: deps.db, now: clock, deadlineAt: opts.deadline, send: deps.sendWebhook });
      total.webhooks.delivered += w.delivered;
      total.webhooks.failed += w.failed;
      total.webhooks.expired += w.expired;
    });
  }
  const { people } = total;
  if (people) {
    await part("person sync", async () => {
      const p = await syncOwedPeople(ctx, { db: deps.db, now: clock, deadlineMs: opts.deadline });
      people.synced += p.synced;
      people.failed += p.failed;
    });
  }
  if (total.expiredActions !== undefined) {
    await part("agent action expiry", async () => {
      total.expiredActions = (total.expiredActions ?? 0) + (await expireDueAgentActions(ctx, { db: deps.db, now: clock, deadlineMs: opts.deadline }));
    });
  }
}

export interface LifecycleTickResult {
  tenants: number;
  deferredTenants: number;
  outcomes: Partial<Record<EnrolmentRunOutcome, number>>;
  webhooks: WebhookDrainResult;
  drafts: PrepareResult;
  /** Waitlist journeys (engine move), when their engine is on. */
  waitlist?: { due: number; outcomes: Partial<Record<EnrolmentRunOutcome, number>>; deferred: number; backfilled: number; retired: number };
  /** Sign-up journeys that swept their window on going live (LIFECYCLE_GO_LIVE_SWEEP). */
  goLive?: { journeys: number; enrolled: number };
  /** Journeys that start when a date passes: today's check of their people (LIFECYCLE_DATE_START). */
  dateStart?: { journeys: number; checked: number; enrolled: number };
  /** Person records rebuilt or checked (AUDIENCE_PERSON_LINKS_ENABLED). */
  people?: { synced: number; checked: number; failed: number };
  /**
   * Agent actions past their expiry, declined (AUDIENCE_PERSON_LINKS_ENABLED, whatever Vizzy's
   * switches say): Vizzy's suggestions, and New person drafts, whose typed details go with them.
   */
  expiredActions?: number;
}

/**
 * The scheduler's tick: every tenant, within the run budget — product journeys
 * (`product`, default on) and waitlist journeys (`waitlist`, default: the
 * WAITLIST_ENGINE_ENABLED switch), each in its own queue. A stopped brand's turn does
 * only what it still owes people (settleStoppedBrand).
 */
export async function runLifecycleTick(
  deps: RunnerDeps = {},
  audiences: { product?: boolean; waitlist?: boolean } = {},
): Promise<LifecycleTickResult> {
  const product = audiences.product ?? true;
  const waitlist = audiences.waitlist ?? isWaitlistEngineEnabled();
  const clock = deps.now ?? Date.now;
  const deadline = clock() + (deps.budgetMs ?? LIFECYCLE_RUN_BUDGET_MS);
  const tenants = await (deps.listTenants ?? listAllTenants)();
  const total: LifecycleTickResult = {
    tenants: 0,
    deferredTenants: 0,
    outcomes: {},
    webhooks: { delivered: 0, failed: 0, expired: 0 },
    drafts: { prepared: 0, fallback: 0, superseded: 0 },
    ...(waitlist ? { waitlist: { due: 0, outcomes: {}, deferred: 0, backfilled: 0, retired: 0 } } : {}),
    ...(product && isLifecycleGoLiveSweepEnabled() ? { goLive: { journeys: 0, enrolled: 0 } } : {}),
    ...(product && isLifecycleDateStartEnabled() ? { dateStart: { journeys: 0, checked: 0, enrolled: 0 } } : {}),
    ...(isPersonLinksEnabled() ? { people: { synced: 0, checked: 0, failed: 0 }, expiredActions: 0 } : {}),
  };
  for (const [index, t] of tenants.entries()) {
    if (clock() >= deadline) {
      total.deferredTenants += 1;
      continue;
    }
    // Each tenant gets its share of what's left, so one slow tenant (a slow
    // context endpoint, a big queue) can't hold up every tenant after it; time a
    // tenant doesn't use passes on to the rest. Deferred work runs next tick.
    const tenantDeadline = Math.min(
      deadline,
      clock() + Math.max(MIN_TENANT_SLICE_MS, Math.floor((deadline - clock()) / (tenants.length - index))),
    );
    const ctx: TenantContext = { tenantId: t.id, region: t.region, source: "system" };
    if (isStoppedBrand(t)) {
      await settleStoppedBrand(ctx, deps, total, { product, deadline: tenantDeadline });
      continue;
    }
    // Going live first, so the people it enrols can go out this tick. It gets at
    // most half the tenant's share; a big window resumes next tick.
    if (total.goLive) {
      try {
        const s = await sweepGoLive(ctx, { db: deps.db, now: clock, deadlineMs: clock() + Math.floor((tenantDeadline - clock()) / 2) });
        total.goLive.journeys += s.journeys;
        total.goLive.enrolled += s.enrolled;
      } catch (err) {
        console.warn(`[lifecycle] tenant ${t.id} (${t.region}) go-live sweep failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
    // The daily check for journeys that start when a date passes — before the drain too, so
    // the people it enrols can go out this tick. At most half of what's left; it resumes next tick.
    if (total.dateStart) {
      try {
        const s = await sweepDateStarts(ctx, { db: deps.db, now: clock, deadlineMs: clock() + Math.floor((tenantDeadline - clock()) / 2) });
        total.dateStart.journeys += s.journeys;
        total.dateStart.checked += s.checked;
        total.dateStart.enrolled += s.enrolled;
      } catch (err) {
        console.warn(`[lifecycle] tenant ${t.id} (${t.region}) date check failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
    if (product) {
      try {
        const r = await drainLifecycleTenant(ctx, deps, tenantDeadline);
        total.tenants += 1;
        for (const [k, v] of Object.entries(r.outcomes)) {
          const key = k as EnrolmentRunOutcome;
          total.outcomes[key] = (total.outcomes[key] ?? 0) + (v ?? 0);
        }
        total.webhooks.delivered += r.webhooks.delivered;
        total.webhooks.failed += r.webhooks.failed;
        total.webhooks.expired += r.webhooks.expired;
        total.drafts.prepared += r.drafts.prepared;
        total.drafts.fallback += r.drafts.fallback;
        total.drafts.superseded += r.drafts.superseded;
      } catch (err) {
        console.warn(`[lifecycle] tenant ${t.id} (${t.region}) drain failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
    // Waitlist journeys: their own queue, after the tenant's product journeys.
    if (waitlist && total.waitlist) {
      try {
        const w = await runWaitlistTick(ctx, deps, tenantDeadline);
        total.waitlist.due += w.due;
        total.waitlist.deferred += w.deferred;
        total.waitlist.backfilled += w.backfilled;
        total.waitlist.retired += w.retired;
        for (const [k, v] of Object.entries(w.outcomes)) {
          const key = k as EnrolmentRunOutcome;
          total.waitlist.outcomes[key] = (total.waitlist.outcomes[key] ?? 0) + (v ?? 0);
        }
        if (!product) total.tenants += 1;
      } catch (err) {
        console.warn(`[lifecycle] tenant ${t.id} (${t.region}) waitlist drain failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
    // Person records, after the sends: what's left of the tenant's share, and never less than a minimum slice.
    if (total.people && clock() < deadline) {
      try {
        const p = await sweepPeople(ctx, { db: deps.db, now: clock, deadlineMs: Math.min(deadline, Math.max(tenantDeadline, clock() + MIN_TENANT_SLICE_MS)) });
        total.people.synced += p.synced;
        total.people.checked += p.checked;
        total.people.failed += p.failed;
        // Person moves whose repoint job was lost go back in the queue (ONTOLOGY_PERSON_IDS_ENABLED).
        await repairPendingMoves(ctx, { db: deps.db, now: clock() });
      } catch (err) {
        console.warn(`[lifecycle] tenant ${t.id} (${t.region}) person sweep failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
    // After the people: agent actions past their expiry, within what's left of the run. A New
    // person draft's typed details are cleared with it, so they never outlive their 7 days.
    if (total.expiredActions !== undefined && clock() < deadline) {
      try {
        total.expiredActions += await expireDueAgentActions(ctx, { db: deps.db, now: clock, deadlineMs: deadline });
      } catch (err) {
        console.warn(`[lifecycle] tenant ${t.id} (${t.region}) agent action expiry failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
  }
  return total;
}

/**
 * "Run next step now" (admin): skip the current wait and send window for ONE
 * enrolment, then process it — the next email goes out now. Only for enrolments that can't reach a real user
 * unexpectedly — test or shadow mode, never live.
 *
 * If the next email has a personalised draft still waiting to be prepared
 * (normally ~12 h before its send), the first press prepares it instead, so it
 * reaches the Approval Queue; the next press sends, using the approved line if
 * staff approved it and the standard version otherwise.
 */
export async function runEnrolmentNow(
  ctx: TenantContext,
  enrolmentId: string,
  deps: RunnerDeps = {},
): Promise<
  | { ok: true; outcome: EnrolmentRunOutcome | "draft_prepared" | "draft_fallback" }
  | { ok: false; error: "not_found" | "not_active" | "live" | "busy" }
> {
  const clock = deps.now ?? Date.now;
  const repo = forTenant(ctx, deps.db);
  const enrolment = await repo.lifecycleEnrolments.getById(enrolmentId);
  if (!enrolment) return { ok: false, error: "not_found" };
  if (enrolment.status !== "active") return { ok: false, error: "not_active" };
  const journey = await repo.lifecycleJourneys.getById(enrolment.journeyId);
  if (!journey) return { ok: false, error: "not_found" };
  if (lowestMode(enrolment.mode, journey.deliveryMode, lifecycleModeCeiling()) === "live") return { ok: false, error: "live" };

  if (isLifecycleAiDraftsEnabled()) {
    const pending = await repo.lifecycleDrafts.find({
      where: [
        ["enrolmentId", "==", enrolmentId],
        ["status", "==", "pending"],
      ],
      limit: 1,
    });
    if (pending[0]) {
      const r = await prepareDraft(ctx, pending[0].id, { db: deps.db, now: deps.now, generate: deps.generate, fetchContext: deps.fetchContext });
      if (r === "busy") return { ok: false, error: "busy" };
      if (r === "prepared") return { ok: true, outcome: "draft_prepared" };
      if (r === "fallback") return { ok: true, outcome: "draft_fallback" };
      // superseded: the prediction changed — carry on and send what's next now.
    }
  }

  const nowMs = clock();
  const version = await repo.lifecycleVersions.getById(enrolment.versionId);
  const primed = await repo.lifecycleEnrolments.claim(enrolmentId, (cur) => {
    if (cur.status !== "active") return null;
    if (cur.leaseUntil && cur.leaseUntil > iso(nowMs)) return null;
    // Parked AT a wait (not yet scheduled past it): skip that wait too.
    const at = cur.cursor?.nodeId;
    const waiting = version && at && version.graph.nodes.find((n) => n.id === at)?.type === "wait";
    return {
      ...(waiting ? { cursor: cursorOf(nextNodeId(version.graph, at)) } : {}),
      nextRunAt: iso(nowMs),
      windowExemptUntil: iso(nowMs + 10 * 60_000),
      log: withLog(cur.log, [{ at: iso(nowMs), event: "run_now", detail: null }]),
      updatedAt: iso(nowMs),
    };
  });
  if (!primed) return { ok: false, error: "busy" };
  return { ok: true, outcome: await processEnrolment(ctx, enrolmentId, deps, { seed: primed }) };
}
