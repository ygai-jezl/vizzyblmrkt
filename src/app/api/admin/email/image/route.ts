import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { forTenant } from "@/lib/tenant";
import { generateHeroImage } from "@/lib/agents";
import { aiUsage } from "@/lib/plans/meter";
import { activeBrandVoiceText } from "@/lib/content/create/activeBrandVoice";
import { ideaAudience } from "@/lib/ideas/audience";
import { getTenantById } from "@/lib/tenant";
import { styleForImage } from "@/lib/content/imageStyle/forImage";
import { keepStylePick } from "@/lib/content/imageStyle/picks";
import { IMAGE_LIMIT_MESSAGE } from "@/lib/plans/resources";
import { canonicalStyleId } from "@/lib/content/imageStyle/catalogue";
import { newImageAssetId } from "@/lib/admin/brandKit";
import { imageScopeOf, learnedFor } from "@/lib/loops/read";
import { settleStamp } from "@/lib/loops/stamp";
import { handBack, withStampToken } from "@/lib/loops/handBack";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ImageSchema = z.object({
  campaignId: z.string().min(1),
  /** Which of the launch's emails it is for (a broadcast, a journey step or an A/B variant). One that doesn't fit is left out, and never stops the picture. */
  emailId: z.string().min(1).max(100).optional().catch(undefined),
  brief: z.string().min(1).max(2000),
  /** This image's own style: a style id or "brand". */
  styleId: z.string().min(1).max(40).optional(),
  /** A person picked that style in the menu for this image, rather than it opening there. */
  stylePicked: z.boolean().optional(),
});

/**
 * Agent 3: generate a hero image (Gemini Nano Banana) and store it for the email. With image style
 * versions on (learning loops step 4) it reads what was learned for the hero's style and counts the
 * image made once stored; no save of the email checks a stamp token yet, so none is handed back
 * (TOKEN_SAVES in src/lib/loops/handBack.ts). With them off the image and the response are
 * exactly as before.
 */
export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = ImageSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const campaign = await forTenant(ctx).campaigns.getById(parsed.data.campaignId);
  if (!campaign) {
    return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
  }

  // Prefer the canonical platform origin (so links survive host changes); fall
  // back to this request's origin so deployed dev — where the env var is unset —
  // still emits absolute, loadable image URLs.
  const baseUrl = platformOrigin() || originFromHeaders(req.headers);

  // The hero's own pick, else the brand's launch email style, else its default. Before the brand
  // picks: the hero model and today's prompt.
  const choice = styleForImage({
    surface: "launchEmail",
    tenant: await getTenantById(ctx.tenantId),
    override: parsed.data.styleId ?? null,
  });
  // What was learned for the hero's style (learnedFor). Off, and before the brand is seeded, the
  // email hero reads no look, as before. It keeps no library row, so its id serves only the
  // holdback's hash.
  const learned = await learnedFor(ctx, "email_hero", {
    scope: imageScopeOf(choice.enabled ? canonicalStyleId(choice.model.styleId) : null),
    outputId: newImageAssetId(),
    promptId: "creative.image_brief",
  });
  const result = await generateHeroImage({
    campaign,
    brief: parsed.data.brief,
    tenantId: ctx.tenantId,
    baseUrl,
    audience: await ideaAudience(ctx, campaign),
    brandVoice: await activeBrandVoiceText(ctx.tenantId),
    direction: choice.model.direction,
    learnedImageStyle: learned.block.look,
    usage: aiUsage(ctx, "email_hero"),
  });
  if (result.reason === "image_limit") return NextResponse.json({ ...result, error: "image_limit", message: IMAGE_LIMIT_MESSAGE }, { status: 429 });
  // Counted once handed back (decision 20; a token only for a save that checks one); email heroes
  // never count a remake (decision 12).
  const stampToken = result.imageUrl
    ? await handBack(ctx, "email_hero", settleStamp(learned.stamp, { lookUsed: typeof learned.block.look === "string" && learned.block.look.trim().length > 0 }))
    : null;
  // The style it was made in beside the brand's own (PICKS_KEPT_ENABLED; soft): an email image keeps no library row to say it.
  if (result.imageUrl) await keepStylePick(ctx, { surface: "launchEmail", piece: [campaign.id, parsed.data.emailId ?? ""], picked: parsed.data.stylePicked === true }, choice);
  const body = choice.enabled ? { ...result, imageStyleId: choice.ownPick, styleId: choice.model.styleId } : result;
  return NextResponse.json(withStampToken(body, stampToken));
}
