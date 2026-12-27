import { NextResponse } from "next/server";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { getTenantById } from "@/lib/tenant";
import { guardEbookRoute } from "@/lib/content/create/ebookRoute";
import { mutateContentPlanEbookDraft } from "@/lib/tenant/workspaceContent";
import { generateEbookSlotImage } from "@/lib/agents/creative";
import { assembleBrandContext, resolveBrandVoiceText } from "@/lib/content/create/brandContext";
import { applyGeneratedImage, draftHasImageRef } from "@/lib/content/create/ebookOps";
import { DEFAULT_EBOOK_IMAGE_STYLE, EBOOK_IMAGE_STYLE_IDS } from "@/lib/content/create/ebook";
import { styleForImage } from "@/lib/content/imageStyle/forImage";
import { keepStylePick, type StyleUsed } from "@/lib/content/imageStyle/picks";
import { canonicalStyleId } from "@/lib/content/imageStyle/catalogue";
import { learnedDirectiveFor } from "@/lib/content/imageStyle/learning";
import { IMAGE_MODEL_SLUGS } from "@/lib/content/create/imageModels";
import { resolveImageModel } from "@/lib/agents/modelConfig";
import { imageScopeOf, learnedFor, notLearningStamp } from "@/lib/loops/read";
import { countLostStamp, countMade } from "@/lib/loops/count";
import { readRemake, recordRemake, remakeUsage } from "@/lib/loops/remake";

import { deleteImageAsset, newImageAssetId } from "@/lib/admin/brandKit";
import { EbookAspect } from "@/lib/types/contentPlan";
import { htmlToText } from "@/lib/email/emailRender";
import { imageStyleById } from "@/lib/content/imageStyle/catalogue";
import { renderStyleImage } from "@/lib/content/imageStyle/render/styleImage";
import { deleteWorkspaceAsset, storeWorkspaceImage } from "@/lib/workspace/assetStore";
import { recordImageAsset } from "@/lib/admin/brandKit";
import { FormatInputsSchema, ImageFormatIdSchema } from "@/lib/types/imageStyle";
import { IMAGE_LIMIT_MESSAGE } from "@/lib/plans/resources";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ workspaceId: string; planId: string }> };

const TargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("slot"), chapterId: z.string().min(1).max(64), slotId: z.string().min(1).max(64) }),
  z.object({ kind: z.literal("new"), chapterId: z.string().min(1).max(64) }),
  z.object({ kind: z.literal("cover") }),
]);

const BodySchema = z.object({
  target: TargetSchema,
  brief: z.string().max(1000).default(""),
  aspect: EbookAspect,
  /** An old preset (the pre-image-style menu). */
  style: z.enum(EBOOK_IMAGE_STYLE_IDS).optional(),
  /** This image's own style: a style id, an old preset id, or "brand". */
  styleId: z.string().min(1).max(40).optional(),
  /** A person picked that style in the menu for this image, rather than it opening there. */
  stylePicked: z.boolean().optional(),
  mode: z.enum(["create", "edit"]).default("create"),
  instruction: z.string().max(1000).optional(),
  /** Brand-style loop override (default true = apply learned style + references). */
  useBrandStyle: z.boolean().optional(),
  /** Operator-selected image model slug (lite | full). Omit to use the surface default (full). */
  model: z.enum(IMAGE_MODEL_SLUGS).optional(),
  /** The cover as a report cover, drawn with no image model. */
  format: ImageFormatIdSchema.optional(),
  formatInputs: FormatInputsSchema.optional(),
});

const IMAGE_ERRORS: Record<string, string> = {
  image_limit: IMAGE_LIMIT_MESSAGE,
  image_model_unavailable: "The image model isn't available right now.",
  no_asset_bucket: "Image storage isn't configured.",
  store_failed: "Couldn't save the image — try again.",
  bad_type: "The model returned an unsupported image type.",
  too_large: "The generated image was too large.",
  prior_too_large: "The image to edit is too large (max 7 MB).",
  prior_unreadable: "Couldn't load the image to edit — try again.",
};

/**
 * Generate OR iteratively edit an on-brand eBook image and persist it onto the draft. Target
 * is a `slot` (existing placeholder / regenerate), `new` (append a fresh slot to a chapter),
 * or `cover`. mode:"edit" feeds the current image back with `instruction`. Persists via the
 * transactional draft mutator. Flag-gated via guardEbookRoute. Returns the updated draft.
 */
export async function POST(req: Request, { params }: RouteParams) {
  const { workspaceId, planId } = await params;
  const guard = await guardEbookRoute(req, workspaceId, planId);
  if (guard.error) return guard.error;
  const { ctx, ws, plan } = guard.ok;

  const ebook = plan.ebookDraft;
  if (!ebook) return NextResponse.json({ error: "ebook_not_authored" }, { status: 400 });

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const { target, brief, aspect, style, mode, instruction } = parsed.data;

  // Resolve target context (validate ids up front) + the prior image/aspect for an edit.
  let priorImageRef: string | null = null;
  let priorAspect: z.infer<typeof EbookAspect> | null = null;
  let copyExcerpt = "";
  if (target.kind === "slot" || target.kind === "new") {
    const chapter = ebook.chapters.find((c) => c.id === target.chapterId);
    if (!chapter) return NextResponse.json({ error: "chapter_not_found" }, { status: 404 });
    copyExcerpt = htmlToText(chapter.bodyHtml || "");
    if (target.kind === "slot") {
      const slot = chapter.images.find((s) => s.id === target.slotId);
      if (!slot) return NextResponse.json({ error: "slot_not_found" }, { status: 404 });
      priorImageRef = slot.imageAssetRef ?? null;
      priorAspect = slot.aspect;
    }
  } else {
    priorImageRef = ebook.coverImage?.imageAssetRef ?? null;
    priorAspect = ebook.coverImage?.aspect ?? null;
    copyExcerpt = ebook.subtitle || ebook.chapters[0]?.summary || "";
  }

  if (mode === "edit") {
    if (!instruction?.trim()) return NextResponse.json({ error: "missing_instruction" }, { status: 400 });
    if (!priorImageRef) return NextResponse.json({ error: "no_prior_image" }, { status: 400 });
  }

  // An EDIT must keep the existing image's aspect (the client can't change it via a colour
  // tweak) — server-authoritative so a 1:4 slot/cover isn't silently squashed to 1:1.
  const effectiveAspect: z.infer<typeof EbookAspect> = mode === "edit" && priorAspect ? priorAspect : aspect;

  const tenant = await getTenantById(ctx.tenantId);
  const useBrandStyle = parsed.data.useBrandStyle !== false;
  // Learning loops step 4: a new image in a slot or the cover that already holds one is a remake
  // (decision 12), read before it is made; it picks the meter, as the first remake of a held back
  // image is loop_learn's. With image style versions off: ebook_image, as before.
  const remake = await readRemake(ctx, "ebook_image", priorImageRef);
  const usage = remakeUsage(ctx, remake, { tenant });
  // The new image's id, minted before learnedFor runs so the holdback's hash and its row agree.
  const assetId = newImageAssetId();
  // This image's own pick, else the brand's eBook style, else its default (a template style
  // becomes its model twin here).
  const choice = styleForImage({
    surface: "ebook",
    tenant,
    override: parsed.data.styleId ?? style ?? null,
  });

  // A report cover: drawn, not painted, at 4:5, in the brand's style (this cover's own pick,
  // else the brand's eBook style, else its default).
  if (target.kind === "cover" && mode === "create" && parsed.data.format === "report_cover") {
    const own = (parsed.data.styleId && imageStyleById(parsed.data.styleId)?.id) || null;
    const ofChannel = tenant?.imageStyle?.channels?.ebook;
    const offered = ofChannel ?? tenant?.imageStyle?.defaultStyleId ?? "headline_card";
    const skin = own ?? offered;
    // What is kept (Work task 54) names the style the cover is drawn in. `choice` names a painted
    // one in place of a drawn one, as every other eBook picture is painted.
    const drawnIn: StyleUsed = {
      resolved: { engine: "template", id: skin },
      chosen: { by: own ? "person" : ofChannel ? "channel" : tenant?.imageStyle?.defaultStyleId ? "default" : "fallback", offered },
    };
    const fi = parsed.data.formatInputs ?? {};
    const inputs = { ...fi, title: fi.title || ebook.title, subtitle: fi.subtitle || ebook.subtitle || "" };
    const drawn = await renderStyleImage({ ctx, tenant, template: "report_cover", size: "portrait", headline: inputs.title, formatInputs: inputs, skin, eyebrow: "eBook" });
    if (!drawn) return NextResponse.json({ error: "render_failed", message: "Couldn't draw the cover. Try again." }, { status: 502 });
    const stored = await storeWorkspaceImage(ctx.tenantId, workspaceId, drawn.png, "image/png");
    if (!stored.ok) return NextResponse.json({ error: stored.reason, message: IMAGE_ERRORS[stored.reason] ?? "Couldn't save the cover." }, { status: 502 });
    // A drawn cover never learns: arm none, in the style it was drawn in (decision 10).
    const made = notLearningStamp("ebook_image", { scope: imageScopeOf(skin) });
    const asset = await recordImageAsset(
      { tenantId: ctx.tenantId, region: ctx.region },
      {
        id: assetId,
        made,
        workspaceId,
        filename: stored.filename,
        mimeType: "image/png",
        kind: "ebook",
        prompt: `Report cover: ${inputs.title}`.slice(0, 1000),
        brief: inputs.title.slice(0, 1000),
        aspect: "4:5",
        style: `report_cover:${skin}`,
        source: { planId, nodeId: null },
        styleChosen: drawnIn.chosen,
        parentAssetId: null,
        byteSize: drawn.png.length,
      },
    ).catch(async () => {
      // The cover goes in the eBook anyway, so its stamp is lost with the row (4.1).
      await countLostStamp(ctx, made);
      return null;
    });
    const coverRef = stored.filename;
    const savedCover = await mutateContentPlanEbookDraft(ctx, workspaceId, planId, (draft) =>
      applyGeneratedImage(draft, target, {
        imageAssetRef: coverRef,
        imagePrompt: null,
        aspect: "4:5",
        ...(own ? { imageStyleId: own } : {}),
        format: "report_cover",
        formatInputs: inputs,
      }),
    );
    if (!savedCover || !draftHasImageRef(savedCover, target, coverRef)) {
      await deleteWorkspaceAsset(ctx.tenantId, workspaceId, coverRef).catch(() => {});
      if (asset?.id) await deleteImageAsset(ctx, asset.id).catch(() => {});
      return NextResponse.json({ error: "not_applied", message: "Couldn't attach the cover. Try again." }, { status: 409 });
    }
    await countMade(ctx, "ebook_image", made, { type: "image_asset" });
    await recordRemake(ctx, remake, assetId);
    await keepStylePick(ctx, { surface: "ebook", piece: [planId, "cover"], picked: parsed.data.stylePicked === true }, drawnIn);
    return NextResponse.json({ ebook: savedCover, imageAssetRef: coverRef });
  }

  const learnBucket = choice.enabled ? canonicalStyleId(choice.model.styleId) : null;
  // What was learned for this image's style (learning loops step 4, learnedFor): with image style
  // versions off, today's look from the brand record, exactly as before. An edit feeds the earlier
  // image back with a short instruction, so no look reaches it and it is never held back.
  const edit = mode === "edit";
  const learned = await learnedFor(ctx, "ebook_image", {
    scope: imageScopeOf(learnBucket),
    ...(edit ? {} : { outputId: assetId }),
    useBrandStyle,
    legacy: useBrandStyle ? (choice.enabled ? learnedDirectiveFor(tenant?.imageStyle, learnBucket) : undefined) : null,
    promptId: "content.ebook_image_brief",
  });
  const result = await generateEbookSlotImage({
    tenantId: ctx.tenantId,
    workspaceId,
    brief: mode === "edit" ? instruction!.trim() : brief,
    aspect: effectiveAspect,
    style: choice.model.styleId ?? DEFAULT_EBOOK_IMAGE_STYLE,
    direction: choice.model.direction,
    ...(choice.enabled ? { learningStyleId: learnBucket } : {}),
    copyExcerpt,
    priorImageRef: mode === "edit" ? priorImageRef : null,
    // Register the generated image in the Brand Kit library (best-effort).
    region: ctx.region,
    planId,
    chapterId: target.kind === "cover" ? undefined : target.chapterId,
    // An edit keeps the image's look: nobody chose a style for it.
    ...(edit ? {} : { styleChosen: choice.chosen }),
    useBrandStyle,
    imageModel: parsed.data.model ? resolveImageModel(parsed.data.model) : undefined,
    // Best-of-N is reserved for the hero surface (cover) to bound cost on long eBooks.
    heroSurface: target.kind === "cover",
    usage,
    assetId,
    learning: {
      made: learned.stamp,
      lookUsed: typeof learned.block.look === "string" && learned.block.look.trim().length > 0,
      holdback: learned.block.holdback,
      notLearning: edit,
    },
    brandContext: assembleBrandContext({
      brandVoice: resolveBrandVoiceText({
        tenantBrandVoice: tenant?.brandVoice,
        workspaceBrandVoice: ws.brandVoice,
      }),
      audience: ws.audience ?? null,
      brandKit: tenant?.brandKit ?? null,
      typography: tenant?.brandTypography ?? null,
      // Learning per style (image style on): what was learned for this image's style.
      learnedImageStyle: learned.block.look,
    }),
  });

  if (!result.imageAssetRef) {
    const status = result.reason === "image_limit" ? 429 : result.reason === "prior_too_large" ? 400 : 502;
    return NextResponse.json(
      { error: result.reason, message: IMAGE_ERRORS[result.reason ?? ""] ?? "Image generation failed." },
      { status },
    );
  }
  const ref = result.imageAssetRef;

  const saved = await mutateContentPlanEbookDraft(ctx, workspaceId, planId, (draft) =>
    applyGeneratedImage(
      draft,
      target,
      {
        imageAssetRef: ref,
        imagePrompt: result.imagePrompt,
        aspect: effectiveAspect,
        contextPrompt: mode === "edit" ? undefined : brief,
        // Saved with the slot, so a regenerate keeps this image's own style (an edit keeps it as it is).
        ...(choice.enabled && mode !== "edit" ? { imageStyleId: choice.ownPick } : {}),
      },
      () => `img_${randomUUID()}`,
    ),
  );
  if (!saved) return NextResponse.json({ error: "save_failed" }, { status: 500 });
  // If the mutate no-op'd (target full / removed concurrently), the just-stored asset is an
  // orphan — clean it up and tell the operator rather than reporting a false success.
  if (!draftHasImageRef(saved, target, ref)) {
    await deleteWorkspaceAsset(ctx.tenantId, workspaceId, ref).catch(() => {});
    // The best-effort Brand Kit registry row (if one was written) now points at deleted
    // bytes — remove it so the gallery doesn't show a permanent broken tile.
    if (result.imageAssetId) await deleteImageAsset(ctx, result.imageAssetId).catch(() => {});
    return NextResponse.json(
      { error: "not_applied", message: "Couldn't attach the image — the chapter may be full or was changed. Try again." },
      { status: 409 },
    );
  }
  await countMade(ctx, "ebook_image", result.made ?? learned.stamp, { type: "image_asset" });
  await recordRemake(ctx, remake, assetId);
  // The style it was made in beside the brand's own, by its slot (PICKS_KEPT_ENABLED; soft). An edit chose none.
  if (!edit) {
    const slot = target.kind === "cover" ? "cover" : target.kind === "slot" ? target.slotId : (saved.chapters.flatMap((c) => c.images).find((i) => i.imageAssetRef === ref)?.id ?? ref);
    await keepStylePick(ctx, { surface: "ebook", piece: [planId, slot], picked: parsed.data.stylePicked === true }, choice);
  }
  return NextResponse.json({ ebook: saved, imageAssetRef: ref });
}
