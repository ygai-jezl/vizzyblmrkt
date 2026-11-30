import { NextResponse } from "next/server";
import { z } from "zod";
import {
  resolveTenantForRequest,
  forTenant,
  TenantNotFoundError,
} from "@/lib/tenant";
import { originFromHeaders } from "@/lib/http/origin";
import { tenantParamFromUrl } from "@/lib/http/tenantParam";
import { verifyRecaptcha } from "@/lib/security/recaptcha";
import { isClosed, WAITLIST_CLOSED } from "@/lib/waitlist/closed";
import { computeRanks } from "@/lib/waitlist/rank";
import { EMPTY_CONVERSATION, hasUserWords, VOICE_CHAT_MAX_SECONDS, voiceChatDone } from "@/lib/waitlist/voiceChat";
import { usageMeter } from "@/lib/plans/meter";
import { voiceNoticeFor } from "@/lib/voiceInsights/notice";
import type { AiConversationData } from "@/lib/types/signup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CompleteRequestSchema = z
  .object({
    referralToken: z.string().min(1).max(64),
    transcript: z
      .array(
        z.object({
          role: z.enum(["user", "model"]),
          text: z.string().max(4000),
        }),
      )
      .max(200),
    /** The call's length as the browser measured it; counted at most VOICE_CHAT_MAX_SECONDS. */
    seconds: z.number().int().min(0).optional(),
    recaptchaToken: z.string().optional(),
  })
  .strict();

/**
 * Persist the captured "golden data" from a completed Gemini Live voice
 * conversation onto the signup, and apply the one-time leaderboard boost. Same
 * tenant resolution + reCAPTCHA + proof-of-signup gate as the token route.
 * Idempotent: a re-submitted completion returns `already: true` without
 * re-crediting. A transcript with no words from the person is refused (400
 * `empty_conversation`, see src/lib/waitlist/voiceChat.ts) and changes nothing.
 * An older saved chat with no words from the person does not count as done: a
 * real chat replaces it, and sets (never adds) the bonus, so it is credited once.
 * The body is strict: a `summary` from the browser is refused, since nothing could
 * check it (the transcript is all that is kept).
 *
 * The save is a transaction on the sign-up, so two completions at once save and
 * count once. The call's `seconds` (the browser's own measure; the server never
 * sees the call) go to the usage meter once per sign-up, under voice_seconds and
 * the purpose waitlist_voice, at most VOICE_CHAT_MAX_SECONDS. A body without
 * them counts the chat as lost: its length couldn't be counted. With AI credits
 * on, the same write counts one sign-up voice chat (decision 32): once per
 * sign-up, here and never when a token is minted.
 *
 * Voice chat insights (ADR-0032): a chat whose token kept the notice still in force is saved with
 * `aiConversation.notice` and marked `voiceInsightDue`, for the tick to read. Any other chat is
 * never read by AI.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ campaignId: string }> },
) {
  const { campaignId } = await params;
  const origin = originFromHeaders(req.headers);
  const tenantId = tenantParamFromUrl(req.url);

  let ctx;
  try {
    ctx = await resolveTenantForRequest({ tenantId, origin });
  } catch (err) {
    if (err instanceof TenantNotFoundError) {
      return NextResponse.json({ error: "unknown_tenant" }, { status: 404 });
    }
    throw err;
  }

  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  if (!campaign) {
    return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
  }
  // Closed launch: completion applies a NEW leaderboard boost (mutates ranking),
  // so it stops once the launch is archived.
  if (isClosed(campaign)) {
    return NextResponse.json({ error: WAITLIST_CLOSED }, { status: 409 });
  }
  if (!campaign.aiConversation?.enabled) {
    return NextResponse.json({ error: "feature_disabled" }, { status: 404 });
  }

  const parsed = CompleteRequestSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "invalid_input",
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 },
    );
  }

  const captcha = await verifyRecaptcha(parsed.data.recaptchaToken, "conversation");
  if (!captcha.ok) {
    return NextResponse.json(
      { error: "captcha_failed", reason: captcha.reason },
      { status: 400 },
    );
  }

  // Proof-of-signup gate (equality-only query; tenant predicate injected).
  const [owner] = await forTenant(ctx).signups.find({
    where: [
      ["campaignId", "==", campaignId],
      ["referralToken", "==", parsed.data.referralToken],
    ],
    limit: 1,
  });
  if (!owner || owner.status === "deleted" || owner.status === "offboarded") {
    return NextResponse.json({ error: "no_signup" }, { status: 403 });
  }

  // Idempotent: a completed conversation is terminal, so don't overwrite or re-credit.
  // An older saved one in which the person said nothing is not (voiceChatDone).
  if (voiceChatDone(owner.aiConversation)) {
    return NextResponse.json({ ok: true, already: true });
  }

  // A chat in which the person said nothing (the call dropped, or nobody spoke) is
  // not a conversation: nothing is written and no bonus applies, so they can try again.
  if (!hasUserWords(parsed.data.transcript)) {
    return NextResponse.json({ error: EMPTY_CONVERSATION }, { status: 400 });
  }

  const bonus = campaign.aiConversation.leaderboardBonus ?? 0;
  const aiConversation: AiConversationData = {
    completed: true,
    transcript: parsed.data.transcript,
    capturedAt: new Date().toISOString(),
    bonusApplied: bonus > 0,
  };
  // Voice chat insights (ADR-0032): the notice still in force on this launch (the switch, the
  // brand's grant and the launch's box), or null. Read only when the token kept one.
  const inForce = owner.voiceTokens?.notice ? await voiceNoticeFor(ctx, campaign) : null;

  // Saved in a transaction that reads the sign-up afresh: a completion that lands
  // after another one saved the chat changes nothing and counts nothing.
  let already = false;
  const saved = await forTenant(ctx).signups.claim(owner.id, (current) => {
    // Run again on each try of the transaction, so only the last one decides.
    already = voiceChatDone(current.aiConversation);
    if (already) return null;
    // A chat is held under the notice only when its token kept the version still in force; only
    // then does it wait for AI's reading. Without it, AI never reads the chat (decision 40).
    const notice = inForce && current.voiceTokens?.notice === inForce ? inForce : null;
    return notice
      ? { aiConversation: { ...aiConversation, notice }, engagementBonus: bonus, voiceInsightDue: true }
      : { aiConversation, engagementBonus: bonus };
  });
  if (already) return NextResponse.json({ ok: true, already: true });
  if (!saved) return NextResponse.json({ error: "no_signup" }, { status: 403 });

  // Once per sign-up: only the completion that saved the chat gets here.
  const seconds = parsed.data.seconds;
  await usageMeter(ctx, "voice_seconds", "waitlist_voice").record(
    seconds === undefined ? 0 : Math.min(seconds, VOICE_CHAT_MAX_SECONDS),
    { lost: seconds === undefined, actions: { waitlist_voice: 1 } },
  );

  // Best-effort new queue position to show the user ("Spot boosted!"). Only
  // verified signups are ranked; never let a rank read fail the completion.
  let rank: number | undefined;
  if (bonus > 0 && owner.status === "verified_active") {
    try {
      rank = (await computeRanks(ctx, campaignId)).get(owner.id);
    } catch (err) {
      console.warn(`[live] rank recompute failed for ${campaignId}:`, err);
    }
  }

  return NextResponse.json({ ok: true, bonus, ...(rank != null ? { rank } : {}) });
}
