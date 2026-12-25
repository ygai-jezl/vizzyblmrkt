import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant, getTenantById } from "@/lib/tenant";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import { generateEmailBlockImage } from "@/lib/agents/creative";
import { IMAGE_MODEL_SLUGS } from "@/lib/content/create/imageModels";
import { resolveImageModel } from "@/lib/agents/modelConfig";
import { aiUsage } from "@/lib/plans/meter";
import { assembleBrandContext, resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import { htmlToText } from "@/lib/email/emailRender";
import { findCopyBlockIndex } from "@/lib/types/emailLayout";
import { platformOrigin } from "@/lib/platform/origin";
import { originFromHeaders } from "@/lib/http/origin";
import { styleForImage } from "@/lib/content/imageStyle/forImage";
import { keepStylePick } from "@/lib/content/imageStyle/picks";
import { canonicalStyleId } from "@/lib/content/imageStyle/catalogue";
import { learnedDirectiveFor } from "@/lib/content/imageStyle/learning";
import { IMAGE_LIMIT_MESSAGE } from "@/lib/plans/resources";
import { newImageAssetId } from "@/lib/admin/brandKit";
import { imageScopeOf, learnedFor } from "@/lib/loops/read";
import { settleStamp } from "@/lib/loops/stamp";
import { handBack, withStampToken } from "@/lib/loops/handBack";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ workspaceId: string; planId: string; nodeId: string }> };

const BodySchema = z.object({
  brief: z.string().min(1).max(1000),
  blockId: z.string().max(64).optional(),
  /** Operator-selected image model slug (lite | full). Omit to use the surface default. */
  model: z.enum(IMAGE_MODEL_SLUGS).optional(),
  /** This image's own style: a style id or "brand". */
  styleId: z.string().min(1).max(40).optional(),
  /** A person picked that style in the menu for this image, rather than it opening there. */
  stylePicked: z.boolean().optional(),
});

const IMAGE_ERRORS: Record<string, string> = {
  image_limit: IMAGE_LIMIT_MESSAGE,
  image_model_unavailable: "The image model isn't available right now.",
  no_asset_bucket: "Image storage isn't configured.",
  store_failed: "Couldn't save the image — try again.",
};

/** Generate an ON-BRAND image for an email layout block; returns its public URL. */
export async function POST(req: Request, { params }: RouteParams) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { workspaceId, planId, nodeId } = await params;

  const ws = await forTenant(ctx).workspaces.getById(workspaceId);
  if (!ws) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const plan = await getContentPlan(ctx, workspaceId, planId);
  if (!plan) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const node = plan.graph.nodes.find((n) => n.id === nodeId);
  if (!node) return NextResponse.json({ error: "node_not_found" }, { status: 404 });

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const tenant = await getTenantById(ctx.tenantId);
  // Copy excerpt for image context: the layout's copy block (else the node body).
  const copyIdx = node.layout ? findCopyBlockIndex(node.layout) : -1;
  const copyBlock = copyIdx >= 0 ? node.layout!.blocks[copyIdx] : undefined;
  const copyHtml = copyBlock && copyBlock.kind === "text" ? copyBlock.html : node.body;

  // The block's own pick, else the brand's newsletter style, else its default. Off, or before the
  // brand picks: today's prompt, exactly as before.
  const choice = styleForImage({ surface: "email", tenant, override: parsed.data.styleId ?? null });
  // What was learned for this image's style (learning loops step 4, learnedFor): with image style
  // versions off, today's look from the brand record, exactly as before. An email image keeps no
  // library row, so its id serves only the holdback's hash.
  const learned = await learnedFor(ctx, "email_block_image", {
    scope: imageScopeOf(choice.enabled ? canonicalStyleId(choice.model.styleId) : null),
    outputId: newImageAssetId(),
    legacy: choice.enabled ? learnedDirectiveFor(tenant?.imageStyle, canonicalStyleId(choice.model.styleId)) : undefined,
    promptId: "content.email_image_brief",
  });
  const result = await generateEmailBlockImage({
    tenantId: ctx.tenantId,
    ownerId: workspaceId,
    direction: choice.model.direction,
    brief: parsed.data.brief,
    subject: node.subject ?? "",
    copyExcerpt: htmlToText(copyHtml || ""),
    imageModel: parsed.data.model ? resolveImageModel(parsed.data.model) : undefined,
    brandContext: assembleBrandContext({
      brandVoice: resolveBrandVoiceText({
        tenantBrandVoice: tenant?.brandVoice,
        workspaceBrandVoice: ws.brandVoice,
      }),
      audience: ws.audience ?? null,
      brandKit: tenant?.brandKit ?? null,
      typography: tenant?.brandTypography ?? null,
      layout: node.layout ?? null,
      // Learning per style (image style on): what was learned for this image's style.
      learnedImageStyle: learned.block.look,
    }),
    baseUrl: platformOrigin() || originFromHeaders(req.headers),
    usage: aiUsage(ctx, "email_block_image", { tenant }),
  });

  if (!result.imageUrl) {
    return NextResponse.json(
      { error: result.reason, message: IMAGE_ERRORS[result.reason ?? ""] ?? "Image generation failed." },
      { status: result.reason === "image_limit" ? 429 : 502 },
    );
  }
  // Counted once handed back (decision 20; a token only for a save that checks one, and the
  // layout's save checks none yet); email images never count a remake (decision 12).
  const stampToken = await handBack(
    ctx,
    "email_block_image",
    settleStamp(learned.stamp, { lookUsed: typeof learned.block.look === "string" && learned.block.look.trim().length > 0 }),
  );
  // The style it was made in beside the brand's own (PICKS_KEPT_ENABLED; soft): an email image keeps no library row to say it.
  await keepStylePick(ctx, { surface: "email", piece: [planId, nodeId, parsed.data.blockId ?? ""], picked: parsed.data.stylePicked === true }, choice);
  return NextResponse.json(
    withStampToken({ imageUrl: result.imageUrl, ...(choice.enabled ? { imageStyleId: choice.ownPick, styleId: choice.model.styleId } : {}) }, stampToken),
  );
}
