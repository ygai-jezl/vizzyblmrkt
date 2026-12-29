import { NextResponse } from "next/server";
import { z } from "zod";
import {
  resolveTenantForRequest,
  forTenant,
  getTenantById,
  isRateLimited,
  TenantNotFoundError,
} from "@/lib/tenant";
import { originFromHeaders } from "@/lib/http/origin";
import { tenantParamFromUrl } from "@/lib/http/tenantParam";
import { verifyRecaptcha } from "@/lib/security/recaptcha";
import { isClosed, WAITLIST_CLOSED } from "@/lib/waitlist/closed";
import { getLiveTokenClient } from "@/lib/agents/gemini";
import { LIVE_MODEL, buildLiveConnectConfig } from "@/lib/agents/liveConversation";
import { activeBrandVoiceText } from "@/lib/content/create/activeBrandVoice";
import { ideaAudience } from "@/lib/ideas/audience";
import { isLiveSupportedLocale, resolveCampaignLocale } from "@/lib/i18n/locale";
import { VOICE_TOKEN_WINDOW_MS, VOICE_TOKENS_PER_SIGNUP, voiceChatDone } from "@/lib/waitlist/voiceChat";
import { brandCanUseCostly } from "@/lib/plans/brandAccess";
import { voiceNoticeFor } from "@/lib/voiceInsights/notice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Per brand, as the brand map routes keep one: no one sign-up's link can mint call after call on the brand's key. */
const VOICE_TOKEN_LIMIT = { prefix: "waitlist_voice_token", burstLimit: 20, hourlyLimit: 200 };

/** Browser proof-of-signup + bot token. The referralToken is only ever handed to
 * a successful signup, so it doubles as a lightweight ownership credential. */
const TokenRequestSchema = z
  .object({
    referralToken: z.string().min(1).max(64),
    recaptchaToken: z.string().optional(),
    /** The notice version the widget showed (ADR-0032): kept only when it is the one in force. */
    notice: z.string().max(10).optional(),
  })
  .strict();

/**
 * Mint a short-lived, single-use Gemini Live ephemeral token for the post-signup
 * voice conversation. Public-callable (no admin session) but abuse-resistant:
 * the caller must prove a real signup, pass reCAPTCHA, and the model + per-launch
 * system instruction are LOCKED into the token server-side (never sent to the
 * browser). The token is `uses: 1`, can start a session for 1 minute and send
 * for 5, and is scoped to this campaign's context.
 *
 * With voice chat insights (ADR-0032), the notice version the widget showed is kept on the sign-up's
 * `voiceTokens.notice` only while it is the one in force; a mint without it clears it.
 *
 * Bounded before any call to Google: a sign-up gets at most
 * VOICE_TOKENS_PER_SIGNUP tokens, counted on the sign-up in a transaction (a
 * mint Google refuses gives its try back), and the brand at most
 * VOICE_TOKEN_LIMIT. Either refusal is 429, which the widget shows as
 * unavailable.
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
  // A link only list (an investor updates list) answers as if it weren't there: no lookup of who
  // is on it, no rank or referral link, no leaderboard and no voice chat.
  if (!campaign || campaign.linkOnly) {
    return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
  }
  // Closed launch: minting a token is new participation (and grants a leaderboard
  // boost), so it stops once the launch is archived.
  if (isClosed(campaign)) {
    return NextResponse.json({ error: WAITLIST_CLOSED }, { status: 409 });
  }
  // Feature gate: the whole conversation surface is off unless the launch enabled it.
  if (!campaign.aiConversation?.enabled) {
    return NextResponse.json({ error: "feature_disabled" }, { status: 404 });
  }
  // Per brand (AI_CREDITS_ENABLED only, decision 34): a brand whose plan leaves the sign-up voice
  // chat out gets no token, before anything is counted or sent to Google. Off: every brand keeps it.
  if (!(await brandCanUseCostly(ctx, "waitlist_voice", (id) => getTenantById(id)))) {
    return NextResponse.json({ error: "not_included" }, { status: 403 });
  }

  // Graceful degradation when no Developer-API key is provisioned.
  const live = getLiveTokenClient();
  if (!live) {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }

  const parsed = TokenRequestSchema.safeParse(await req.json().catch(() => null));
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

  // Bot defense (feature-flagged; passes through when disabled).
  const captcha = await verifyRecaptcha(parsed.data.recaptchaToken, "conversation");
  if (!captcha.ok) {
    return NextResponse.json(
      { error: "captcha_failed", reason: captcha.reason },
      { status: 400 },
    );
  }

  // Abuse gate: the caller must own a real signup in THIS campaign. Equality-only
  // query (tenant predicate is injected) — no composite index required.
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
  // One conversation per signup. A saved chat in which the person said nothing
  // (a call that dropped) does not count, so they can try again.
  if (voiceChatDone(owner.aiConversation)) {
    return NextResponse.json({ error: "already_completed" }, { status: 409 });
  }
  // A sign-up that has had its tokens is refused before it can use up the brand's limit.
  if ((owner.voiceTokens?.minted ?? 0) >= VOICE_TOKENS_PER_SIGNUP) {
    return NextResponse.json({ error: "too_many_tokens" }, { status: 429 });
  }
  if (await isRateLimited(`tenant:${ctx.tenantId}`, VOICE_TOKEN_LIMIT)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  // The notice the widget showed, kept only while it is the one in force on this launch (the
  // switch, the brand's grant and the launch's box): the chat this token starts was held under it.
  const inForce = parsed.data.notice ? await voiceNoticeFor(ctx, campaign) : null;
  const notice = inForce && parsed.data.notice === inForce ? inForce : null;
  // Counted in a transaction that reads the sign-up afresh, so two mints at once
  // count two and never pass the cap together.
  const signups = forTenant(ctx).signups;
  let capped = false;
  const counted = await signups.claim(owner.id, (current) => {
    const minted = current.voiceTokens?.minted ?? 0;
    capped = minted >= VOICE_TOKENS_PER_SIGNUP;
    return capped ? null : { voiceTokens: { minted: minted + 1, lastAt: new Date().toISOString(), ...(notice ? { notice } : {}) } };
  });
  if (!counted) {
    return capped
      ? NextResponse.json({ error: "too_many_tokens" }, { status: 429 })
      : NextResponse.json({ error: "no_signup" }, { status: 403 });
  }
  /** Google gave no token: this try doesn't count against the sign-up. */
  const giveBack = async () => {
    try {
      await signups.claim(owner.id, (current) => {
        const minted = current.voiceTokens?.minted ?? 0;
        const kept = current.voiceTokens?.notice;
        return minted > 0 ? { voiceTokens: { minted: minted - 1, lastAt: current.voiceTokens?.lastAt ?? new Date().toISOString(), ...(kept ? { notice: kept } : {}) } } : null;
      });
    } catch (err) {
      console.warn(`[live] couldn't give a voice token back for ${campaignId}:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    }
  };

  // The native-audio Live model only speaks the languages in the Live voice set.
  // If the launch's content language is text-only (e.g. zh), fall back to an
  // English voice chat rather than asking the model to speak a language it can't.
  const contentLocale = resolveCampaignLocale(campaign);
  const voiceLocale = isLiveSupportedLocale(contentLocale) ? contentLocale : "en";

  // Who the launch is for, and the tenant-global authored brand voice the assistant embodies (null leaves either out).
  const [brandVoice, audience] = await Promise.all([activeBrandVoiceText(ctx.tenantId), ideaAudience(ctx, campaign)]);

  try {
    const token = await live.authTokens.create({
      config: {
        uses: 1,
        // 5 min to send messages over the connection (the widget ends a call at 3); 1 min to START a session.
        expireTime: new Date(Date.now() + VOICE_TOKEN_WINDOW_MS).toISOString(),
        newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
        // Lock the model + per-launch prompt/modality server-side.
        liveConnectConstraints: {
          model: LIVE_MODEL,
          config: buildLiveConnectConfig(campaign, { audience, brandVoice, locale: voiceLocale }),
        },
        httpOptions: { apiVersion: "v1alpha" },
      },
    });
    if (!token.name) {
      await giveBack();
      return NextResponse.json({ error: "unavailable" }, { status: 503 });
    }
    return NextResponse.json({ token: token.name, model: LIVE_MODEL });
  } catch (err) {
    console.warn(`[live] ephemeral token mint failed for ${campaignId}:`, err);
    await giveBack();
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
