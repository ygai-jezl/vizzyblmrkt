import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import { countMade } from "@/lib/loops/count";
import { keptMade } from "@/lib/loops/made";
import { learnedFor } from "@/lib/loops/read";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { AiDraft, FallbackReason } from "@/lib/types/lifecycle";
import type { ProductContext } from "@/lib/connect/protocol";
import { fetchProductContext } from "@/lib/connect/contextClient";
import { generateTextWithDeadline, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { ActionTally, aiUsage, countAction } from "@/lib/plans/meter";
import { brandCanUseCostly } from "@/lib/plans/brandAccess";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { brandVoiceSection, fencedContext } from "@/lib/agents/prompts/compose";
import { resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import { resolveFooterBrand } from "@/lib/email/sender";
import { resolveJourneyEmailStyle } from "@/lib/email/resolveEmailStyle";
import { decideNext } from "./planner";
import { renderLifecycleEmail, usesWhatsNewBlock } from "./render";
import { isWhatsNewBlockEnabled } from "./flags";
import { approvedSectionFor } from "@/lib/whatsNew/newsletter";
import { buildRecipientContext, buildRenderValues, nextStepOf, pickInsight, safeChecklist } from "./recipientContext";
import { recipientClock, walkEnvFor, walkStateOf } from "./walk";
import { AI_LINE_MARKER, allowedTermsFor, draftDocId, scheduleDraft } from "./drafts";
import { validateAiLine, validateAiSubject } from "./insightValidator";
import { lifecycleSender } from "./policy";
import { COUNTER_TTL_MS, utcDayKey } from "./enrol";
import { isEntitiesEnabled } from "@/lib/connect/v2/flags";
import { JOURNEY_ABOUT_DEFAULT } from "@/lib/types/lifecycle";
import { entityViewFor, viewedUser } from "./entities";
import { isPersonPlansEnabled } from "@/lib/audience/flags";
import { personScrubber } from "@/lib/audience/identityScrubber";
import { approvedPlanFor, planGuidance } from "@/lib/audience/personPlans";
import { isNotEnglish, withWritingLanguage, writingLanguageOf } from "@/lib/i18n/writingLanguage";
import { emailVersionFor, versionLanguage } from "@/lib/i18n/emailVersion";
import { brandLanguages } from "@/lib/i18n/languageReaders";
import { DEFAULT_LOCALE, normalizeLocale } from "@/lib/i18n/locale";
import { translationIdOf } from "@/lib/types/translation";

/**
 * Prepare AI-line drafts that are due (≈12 h before their send): re-predict the
 * email with fresh context, pick the insight, write ONE line with Gemini
 * (20 s, one attempt, no personal data in the prompt), validate it and put it in
 * the Approvals queue. Anything that fails lands on the standard version with a
 * reason — the send never waits on the model.
 */

export const GENERATION_TIMEOUT_MS = 20_000;
/** Beta cap per tenant per UTC day (until billing exists). */
export const AI_DRAFTS_PER_DAY = 100;
const PREPARE_LEASE_MS = 3 * 60_000;

export interface PrepareDeps {
  db?: FirestoreLike;
  now?: () => number;
  generate?: (prompt: string, opts: { timeoutMs: number; json?: boolean; usage: AiUsage }) => Promise<string | null>;
  fetchContext?: typeof fetchProductContext;
  deadlineAt?: number;
  limit?: number;
  draftsPerDay?: number;
  /**
   * AI credits: the run's AI lines, written once per brand as prepareDueDrafts ends. Without it, a
   * single prepare counts its own line.
   */
  tally?: ActionTally;
}

export type PrepareOutcome = "prepared" | "fallback" | "superseded" | "busy";

export interface PrepareResult {
  prepared: number;
  fallback: number;
  superseded: number;
}

export async function prepareDueDrafts(ctx: TenantContext, deps: PrepareDeps = {}): Promise<PrepareResult> {
  const clock = deps.now ?? Date.now;
  const due = await forTenant(ctx, deps.db).lifecycleDrafts.find({
    where: [
      ["status", "==", "pending"],
      ["prepareAt", "<=", new Date(clock()).toISOString()],
    ],
    orderBy: [["prepareAt", "asc"]],
    limit: deps.limit ?? 10,
  });
  const out: PrepareResult = { prepared: 0, fallback: 0, superseded: 0 };
  // Each AI line that passes its checks, written once for the brand when this run ends.
  const tally = deps.tally ?? new ActionTally();
  for (const d of due) {
    if (deps.deadlineAt !== undefined && clock() >= deps.deadlineAt) break;
    const o = await prepareDraft(ctx, d.id, { ...deps, tally }).catch((err) => {
      console.error(`[lifecycle] prepare ${ctx.tenantId}/${d.id}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      return "busy" as const;
    });
    if (o === "prepared") out.prepared += 1;
    else if (o === "fallback") out.fallback += 1;
    else if (o === "superseded") out.superseded += 1;
  }
  if (!deps.tally) await tally.flush(ctx, { db: deps.db });
  return out;
}

export function aiDraftCounterId(tenantId: string, ms: number): string {
  return `aidrafts_${tenantId}_${utcDayKey(ms)}`;
}

function factLine(f: ProductContext["facts"][number]): string {
  const shown = f.display ?? `${f.value}${f.unit ?? ""}`;
  return `- ${f.label}: ${shown}`;
}

export async function prepareDraft(ctx: TenantContext, draftId: string, deps: PrepareDeps = {}): Promise<PrepareOutcome> {
  const clock = deps.now ?? Date.now;
  const nowMs = clock();
  const iso = (ms: number) => new Date(ms).toISOString();
  const repo = forTenant(ctx, deps.db);

  const leased = await repo.lifecycleDrafts.claim(draftId, (cur) =>
    cur.status === "pending" && !(cur.prepareLeaseUntil && cur.prepareLeaseUntil > iso(nowMs))
      ? { prepareLeaseUntil: iso(nowMs + PREPARE_LEASE_MS) }
      : null,
  );
  if (!leased) return "busy";

  /** Write the draft's outcome while it is still pending; false when it moved on meanwhile (nothing written). */
  const finish = async (patch: Partial<Omit<AiDraft, "id" | "tenantId">>): Promise<boolean> => {
    const wrote = await repo.lifecycleDrafts.claim(draftId, (cur) =>
      cur.status === "pending"
        ? { ...patch, prepareLeaseUntil: null, draftVersion: cur.draftVersion + 1, updatedAt: iso(clock()) }
        : null,
    );
    return wrote !== null;
  };
  const supersede = async (): Promise<PrepareOutcome> => {
    await finish({ status: "superseded", fallbackReason: "superseded" });
    return "superseded";
  };
  const fallBack = async (reason: FallbackReason, extra: Partial<Omit<AiDraft, "id" | "tenantId">> = {}): Promise<PrepareOutcome> => {
    await finish({ status: "use_fallback", fallbackReason: reason, ...extra });
    return "fallback";
  };

  const enrolment = await repo.lifecycleEnrolments.getById(leased.enrolmentId);
  if (!enrolment || enrolment.status !== "active") return supersede();
  const [version, journey, connection, stored, tenant] = await Promise.all([
    repo.lifecycleVersions.getById(leased.versionId),
    repo.lifecycleJourneys.getById(leased.journeyId),
    repo.productConnections.getById(leased.connectionId),
    repo.productUsers.getById(leased.productUserId),
    getTenantById(ctx.tenantId, deps.db).catch(() => null),
  ]);
  if (!version || !journey || !connection || connection.status === "revoked" || !stored || stored.status !== "active") {
    return supersede();
  }
  // The same entity the runner will write about (API v2 entities).
  const about = isEntitiesEnabled() ? (version.settings.about ?? JOURNEY_ABOUT_DEFAULT) : null;
  const entities = about
    ? entityViewFor(stored, about, connection.catalog, { pinned: enrolment.entityId ?? null, triggerId: enrolment.entityId ?? null })
    : undefined;
  const user = entities ? viewedUser(stored, entities, connection.catalog) : stored;

  const res = await (deps.fetchContext ?? fetchProductContext)(
    connection,
    {
      userId: user.externalUserId,
      purpose: "prepare",
      journeyId: journey.id,
      nodeId: leased.nodeId,
      ...(entities?.entity ? { entity: { id: entities.entity.id, kind: entities.entity.entity.kind } } : {}),
    },
    { db: deps.db, nowMs },
  );
  const context = res.ok ? res.context : null;
  if (context?.exit) return supersede();

  // Re-predict with fresh context: is this still the email they'll get?
  const sendAtMs = Date.parse(leased.sendAt);
  const { tz, offsetMin } = recipientClock(user, connection, version);
  const state = walkStateOf(enrolment, sendAtMs);
  const walk = decideNext(
    state,
    walkEnvFor({
      version,
      user,
      connection,
      context,
      tz,
      offsetMin,
      anchorMs: state.anchorMs,
      emailsSent: () => state.sent.filter((s) => s.status !== "skipped").length,
      entities,
    }),
  );
  const d = walk.decision;
  if (d.kind !== "send" || d.pool.id !== leased.poolId || d.item.id !== leased.itemId) {
    if (d.kind === "send" && d.item.personalization === "ai_line" && draftDocId(enrolment.id, d.pool.id, d.item.id) !== draftId) {
      await scheduleDraft(ctx, { enrolment, version, nodeId: d.nodeId, poolId: d.pool.id, item: d.item, sendAtMs }, { db: deps.db, nowMs });
    }
    return supersede();
  }

  if (!context) return fallBack("no_insight");
  const rc = buildRecipientContext({
    user,
    connection,
    context,
    emailsSent: state.sent.filter((x) => x.status !== "skipped").length,
    enrolledAtMs: state.anchorMs,
    nowMs: sendAtMs,
    entities,
  });
  const steps = safeChecklist(rc, connection.linkDomains);
  const next = nextStepOf(context, steps, connection.linkDomains);
  const insight = pickInsight(context, enrolment.usedInsightIds, next?.id ?? null);
  if (!insight) return fallBack("no_insight");

  // AI lines in emails, per brand (AI_CREDITS_ENABLED only, decision 34): a brand whose plan leaves
  // them out gets the standard line, as with AI off, before any cap or model call.
  if (!(await brandCanUseCostly(ctx, "lifecycle_ai_lines", async () => tenant))) return fallBack("ai_off");

  // Per-tenant daily cap on model calls. (Counter ids are unique across every
  // tenant in a region, so the tenant id is part of it.)
  const cap = deps.draftsPerDay ?? AI_DRAFTS_PER_DAY;
  let overCap = cap <= 0;
  if (!overCap) {
    await repo.lifecycleCounters.upsert(
      aiDraftCounterId(ctx.tenantId, nowMs),
      () => ({ journeyId: "_ai_drafts", day: utcDayKey(nowMs), sends: 1, enrolments: 0, ttlAt: new Date(nowMs + COUNTER_TTL_MS) }),
      (cur) => {
        if (cur.sends >= cap) {
          overCap = true;
          return null;
        }
        return { sends: cur.sends + 1 };
      },
    );
  }
  if (overCap) return fallBack("draft_cap");

  const sender = lifecycleSender(tenant, version.settings.sender);
  const brand = sender.fromName || resolveFooterBrand(tenant, null);
  const facts = insight.factIds.length
    ? context.facts.filter((f) => insight.factIds.includes(f.id))
    : context.facts.slice(0, 10);
  const glossary = connection.catalog.glossary.map((g) => `- ${g.term}: ${g.definition}`).join("\n");
  // Their plan, when staff have approved one: how to put things to this person. It goes into the
  // prompt through their scrubber (no name, address or product id), and the line is still checked
  // and reviewed as before.
  const plan = isPersonPlansEnabled() ? await approvedPlanFor(ctx, stored.id, deps.db).catch(() => null) : null;
  const prompt = renderPrompt("lifecycle.insight_line", {
    product_name: connection.name,
    insight: insight.sentence,
    facts: facts.map(factLine).join("\n") || "(none)",
    email_purpose: `${leased.itemLabel} — "${leased.standardSubject ?? ""}"`,
    next_step: next ? fencedContext("Their next onboarding step", "next_step", next.label) : "",
    glossary: fencedContext("Product glossary (terms you may use)", "glossary", glossary),
    brand_voice: brandVoiceSection(resolveBrandVoiceText({ tenantBrandVoice: tenant?.brandVoice })),
    // On its own line after the brand voice, and nothing at all without a plan: the prompt is then
    // exactly what it was. The block says for itself that it is untrusted (fencedContext).
    plan: plan ? `\n${fencedContext("What your team wants for this person, and how to put it (follow it where the rules below allow)", "plan", planGuidance(plan, personScrubber(stored)))}` : "",
  });

  // The email this person gets (ASSET_TRANSLATIONS_ENABLED): its approved translation in their own
  // language, else the brand's. The line is written in the same language, and the send reads that
  // language back to pick the version it goes in.
  const item = version.pools.find((p) => p.id === leased.poolId)?.items.find((i) => i.id === leased.itemId);
  const baseLanguage = normalizeLocale(tenant?.defaultLocale) ?? DEFAULT_LOCALE;
  const emailVersion = item
    ? await emailVersionFor({
        item,
        base: baseLanguage,
        lang: versionLanguage(stored.locale, baseLanguage, brandLanguages(tenant)),
        load: (l) => repo.translations.getById(translationIdOf(journey.id, leased.poolId, leased.itemId, l)),
      })
    : null;
  const language = emailVersion?.language ? emailVersion.language.lang : writingLanguageOf(tenant);
  const raw = await (deps.generate ?? generateTextWithDeadline)(withWritingLanguage(prompt, language), {
    timeoutMs: GENERATION_TIMEOUT_MS,
    json: true,
    usage: aiUsage(ctx, "lifecycle_lines", { db: deps.db, tenant }),
  });
  const parsed = raw ? (parseFirstJson(raw) as { line?: unknown; subject?: unknown } | null) : null;
  const line = typeof parsed?.line === "string" ? parsed.line.trim().slice(0, 400) : "";
  const subject = typeof parsed?.subject === "string" ? parsed.subject.trim().slice(0, 120) : "";
  if (!line) return fallBack("generation_failed", { insightId: insight.id, insightSentence: insight.sentence });

  const allowed = allowedTermsFor({ connection, brand, context, insightSentence: insight.sentence });
  const snapshot = facts.slice(0, 20).map((f) => ({
    id: f.id.slice(0, 64),
    label: f.label.slice(0, 120),
    display: String(f.display ?? `${f.value}${f.unit ?? ""}`).slice(0, 200),
  }));
  const lineCheck = validateAiLine(line, allowed, { language });
  const base = {
    insightId: insight.id,
    insightSentence: insight.sentence,
    aiLine: line,
    ...(isNotEnglish(language) ? { language } : {}),
    factsSnapshot: snapshot,
    allowedTerms: allowed,
    ...(plan ? { planAt: plan.at } : {}),
  };
  if (!lineCheck.ok) return fallBack("validation_failed", { ...base, validationIssues: lineCheck.issues.slice(0, 20) });
  const subjectVariant = subject && validateAiSubject(subject, allowed, { language }).ok ? subject : null;

  // A preview of exactly this person's email, with the line as a placeholder so
  // a staff edit re-renders without another model call. Links are inert here.
  let previewHtml: string | null = null;
  if (emailVersion) {
    // The What's new block (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED) shows the section the send will use.
    const section =
      isWhatsNewBlockEnabled() && usesWhatsNewBlock(emailVersion.item)
        ? await approvedSectionFor(ctx, connection.id, { db: deps.db, now: () => new Date(sendAtMs) })
        : null;
    const rendered = renderLifecycleEmail({
      item: { ...emailVersion.item, subject: subjectVariant ?? emailVersion.item.subject },
      values: buildRenderValues({
        user,
        connection,
        rc,
        context,
        insight,
        aiLine: AI_LINE_MARKER,
        footer: {
          brand,
          unsubscribeUrl: "#",
          managePreferencesUrl: "#",
          privacyUrl: "#",
          postalAddress: tenant?.emailSenderConfig?.postalAddress ?? null,
        },
        whatsNew: section ? { markdown: section.markdown } : null,
      }),
      style: resolveJourneyEmailStyle(tenant, journey.emailStyle), // as the send will
      language: emailVersion.language,
    });
    previewHtml = rendered.html;
  }

  // What made the line (LOOPS_ENABLED, learning loops step 5), kept with it and counted once saved:
  // a draft that moved on during the call (another path taken, or sent with the standard copy)
  // keeps no line, so nothing is counted made.
  const { stamp } = await learnedFor(ctx, "lifecycle_lines", { promptId: "lifecycle.insight_line" });
  const made = keptMade(stamp);
  const saved = await finish({ ...base, status: "awaiting_approval", subjectVariant, validationIssues: [], previewHtml, ...(made ? { made } : {}) });
  if (saved) await countMade(ctx, "lifecycle_lines", stamp, { type: "ai_line", db: deps.db });
  // AI credits: a line that passed its checks and was saved. One that failed, fell back or moved on costs nothing.
  if (saved && deps.tally) deps.tally.add("ai_line");
  else if (saved) await countAction(ctx, "ai_line", 1, { db: deps.db });
  return "prepared";
}
