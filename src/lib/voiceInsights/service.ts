import { forTenant, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { countAction } from "@/lib/plans/meter";
import type { EventActor } from "@/lib/ontology/events";
import type { Signup, VoiceInsight } from "@/lib/types/signup";
import type { Tenant } from "@/lib/types/tenant";
import { voiceChatDone } from "@/lib/waitlist/voiceChat";
export { canSumUp, doneInsight, PASSED_OVER_MS } from "./view";
import { isSearchKindVoiceChatEnabled, isVoiceInsightsEnabled, isVoiceInsightsThemesEnabled } from "./flags";
import { launchReadsWithAi, voiceNoticeFor } from "./notice";
import { readVoiceChat, VOICE_INSIGHT_TRIES, type ReadDeps, type ReadOutcome } from "./read";
import { insightFieldsFor, suggestFromChat } from "./fields";
import { noteSummaryForThemes } from "./themeRecords";

/**
 * Sum up one sign-up voice chat (VOICE_INSIGHTS_ENABLED, ADR-0032): the tick's lane does it for
 * each chat marked due, and an admin's Sum up this chat for one the lane passed over or gave up on.
 *
 * Only a chat saved under the notice is read (decision 40), and only while the launch still reads
 * its chats with AI and the brand may use voice_insights. The summary is written on the sign-up in
 * a transaction that checks the chat is the one read. A failed read counts a try; after
 * VOICE_INSIGHT_TRIES the lane gives up. Whatever happens, the due marker goes once there is
 * nothing more for the lane to do.
 */

export type SummarizeError =
  | "disabled"
  | "not_found"
  | "not_under_notice"
  | "not_waiting"
  | "not_reading"
  | "not_included"
  | "nothing_found"
  | "capped"
  | "failed";

export type SummarizeResult =
  | { ok: true; insight: VoiceInsight; fields: Extract<ReadOutcome, { ok: true }>["fields"]; /** How many field values went to Vizzy's suggestions. */ suggested: number }
  | { ok: false; error: SummarizeError };

export interface SummarizeDeps extends ReadDeps {
  /** The brand record, when the caller has it. */
  tenant?: Tenant | null;
  nowMs?: number;
  /** Just before the model is asked: false holds the chat back (the lane's daily cap), with its marker kept. */
  beforeRead?: () => Promise<boolean>;
}

/** Take the due marker off, best effort: the lane has nothing more to do with this chat. */
async function clearDue(ctx: TenantContext, signup: Pick<Signup, "id" | "voiceInsightDue">, db?: FirestoreLike): Promise<void> {
  if (!signup.voiceInsightDue) return;
  await forTenant(ctx, db)
    .signups.update(signup.id, { voiceInsightDue: false })
    .catch(() => undefined);
}

/**
 * Read one chat and keep what AI found. `manual`: an admin's Sum up this chat, which may read a chat
 * the lane gave up on. `by`: who asked, for the field suggestions it makes (group 2).
 */
export async function summarizeChat(
  ctx: TenantContext,
  signupId: string,
  opts: { manual?: boolean; by?: EventActor } = {},
  deps: SummarizeDeps = {},
): Promise<SummarizeResult> {
  if (!isVoiceInsightsEnabled()) return { ok: false, error: "disabled" };
  const repo = forTenant(ctx, deps.db);
  const signup = await repo.signups.getById(signupId);
  const chat = signup?.aiConversation;
  if (!signup || !chat || !voiceChatDone(chat)) {
    if (signup) await clearDue(ctx, signup, deps.db);
    return { ok: false, error: "not_found" };
  }
  if (!chat.notice) {
    await clearDue(ctx, signup, deps.db);
    return { ok: false, error: "not_under_notice" };
  }
  if (chat.insight?.state === "done" || (!opts.manual && chat.insight?.state === "failed")) {
    await clearDue(ctx, signup, deps.db);
    return { ok: false, error: "not_waiting" };
  }
  const tenant = deps.tenant !== undefined ? deps.tenant : await getTenantById(ctx.tenantId).catch(() => null);
  const load = async () => tenant;
  const campaign = await repo.campaigns.getById(signup.campaignId).catch(() => null);
  if (!(await voiceNoticeFor(ctx, campaign, load))) {
    await clearDue(ctx, signup, deps.db);
    return { ok: false, error: launchReadsWithAi(campaign) && !(await brandCanUse(ctx, "voice_insights", load)) ? "not_included" : "not_reading" };
  }

  if (deps.beforeRead && !(await deps.beforeRead())) return { ok: false, error: "capped" };
  // The fields Vizzy may read, while its field suggestions are on (group 2): values the person stated become suggestions.
  const fields = await insightFieldsFor(ctx, deps.db).catch(() => ({ offered: [], items: [] }));
  const read = await readVoiceChat(
    ctx,
    {
      brandName: tenant?.tenantName || campaign?.productName || campaign?.waitlistName || "the brand",
      goal: campaign?.aiConversation?.conversationGoal ?? null,
      probeTopics: campaign?.aiConversation?.probeTopics ?? [],
      turns: chat.transcript,
      person: { name: [signup.firstName, signup.lastName].filter(Boolean).join(" ") || null, email: signup.email ?? null },
      fields: fields.offered,
    },
    deps,
  );

  const nowMs = deps.nowMs ?? Date.now();
  const at = new Date(nowMs).toISOString();
  const tries = (chat.insight?.tries ?? 0) + 1;
  const insight: VoiceInsight = read.ok
    ? { ...read.insight, at, state: "done", tries }
    : { summary: "", topics: [], model: chat.insight?.model ?? "", promptVersion: chat.insight?.promptVersion ?? 0, at, state: tries >= VOICE_INSIGHT_TRIES ? "failed" : "pending", tries };
  // Kept only on the chat that was read: a chat replaced meanwhile is left alone.
  const saved = await repo.signups
    .claim(signup.id, (current) => {
      const now = current.aiConversation;
      if (!now || now.capturedAt !== chat.capturedAt || now.notice !== chat.notice || now.insight?.state === "done") return null;
      return { aiConversation: { ...now, insight }, voiceInsightDue: insight.state === "pending" && !opts.manual };
    })
    .catch(() => null);
  if (!saved) return { ok: false, error: "failed" };
  if (!read.ok) return { ok: false, error: read.reason === "nothing_grounded" ? "nothing_found" : "failed" };
  // AI credits (ADR-0033): one chat summed up, counted once its summary is saved. Themes are part of its price.
  await countAction(ctx, "voice_insight", 1, { db: deps.db });
  // Into brand search for admins now (group 4), rather than at the next check. Best effort.
  if (isSearchKindVoiceChatEnabled() && insight.summary) {
    const { indexVoiceChat } = await import("./searchKind");
    await indexVoiceChat(ctx, { ...signup, aiConversation: { ...chat, insight } }, campaign?.waitlistName ?? null, { db: deps.db }).catch(() => undefined);
  }
  // One more summary toward the launch's next themes (group 3). Best effort.
  if (isVoiceInsightsThemesEnabled() && insight.summary) {
    await noteSummaryForThemes(ctx, signup.campaignId, { db: deps.db, nowMs }).catch((err: unknown) => {
      console.warn(`[voice-insights] counting toward themes failed for ${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    });
  }
  // Each value the person stated, as Vizzy's suggestion that someone confirms: the system asked
  // for the tick, the admin for Sum up this chat. Best effort: the summary is kept either way.
  let suggested = 0;
  if (read.fields.length) {
    const made = await suggestFromChat(ctx, { signup, candidates: read.fields, items: fields.items, by: opts.by ?? { type: "system", id: null } }, { db: deps.db, nowMs }).catch((err: unknown) => {
      console.warn(`[voice-insights] suggesting fields failed for ${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      return null;
    });
    if (made?.ok) suggested = made.fields;
    // Why nothing was suggested, by its code only: never a value or a field's name.
    else if (made && made.error !== "no_change" && made.error !== "already_decided") console.warn(`[voice-insights] no field suggestion for ${ctx.tenantId}: ${made.error}`);
  }
  return { ok: true, insight, fields: read.fields, suggested };
}
