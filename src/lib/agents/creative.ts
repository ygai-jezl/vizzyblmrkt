import { resolveProductName, type Campaign } from "@/lib/types/campaign";
import { MERGE_VARS } from "@/lib/email/mergeVars";
import { platformOrigin } from "@/lib/platform/origin";
import { languageDirective, resolveCampaignLocale } from "@/lib/i18n/locale";
import { writingLanguage } from "@/lib/i18n/writingLanguage";
import { getMessage } from "@/lib/i18n/messages";
import { renderPrompt } from "./prompts/registry";
import { ideaPictureSection, ideaSection } from "./prompts/compose";
import type { IdeaAudience } from "@/lib/ideas/audience";
import { offerToTell } from "@/lib/ideas/offer";
import { generateText, generateImage, generateBlockImage, generateEbookImage, isUsageLimited, type AiUsage, type UsageLimited } from "./gemini";
import { BLOCK_IMAGE_MODEL } from "./modelConfig";
import { storeEmailImage } from "./imageStore";
import { storeWorkspaceImage, readWorkspaceAsset, deleteWorkspaceAsset } from "@/lib/workspace/assetStore";
import { SOCIAL_ASPECT_TO_GEMINI, socialImageStyle, type SocialAspect } from "@/lib/content/create/socialImage";
import { briefWithDirection, type ArtDirection } from "@/lib/content/imageStyle/direction";
import {
  EBOOK_ASPECT_TO_GEMINI,
  EBOOK_IMAGE_INLINE_MAX_BYTES,
  ebookImageStyle,
} from "@/lib/content/create/ebook";
import type { EbookAspect } from "@/lib/types/contentPlan";
import { recordImageAsset } from "@/lib/admin/brandKit";
import { retrieveExemplarImages, STYLE_REF_DIRECTIVE } from "@/lib/content/create/exemplarImages";
import {
  retrieveBrandAssetRefs,
  BRAND_ASSET_REF_DIRECTIVE,
} from "@/lib/content/create/brandAssetRefs";
import { isBestOfNEnabled, bestOfNCount } from "@/lib/content/create/brandStyleLoop";
import { generateBestOfN } from "@/lib/content/create/bestOfN";
import type { GeneratedImage } from "./gemini";
import type { ImageAsset, StyleChosen } from "@/lib/types/imageAsset";
import type { Made } from "@/lib/types/loopStamp";
import type { Region } from "@/lib/types/tenant";
import { settleStamp } from "@/lib/loops/stamp";
import { countLostStamp } from "@/lib/loops/count";
import type { TenantContext } from "@/lib/tenant/types";

/**
 * Agent 3 — Creative Director & Copywriter. Drafts performance-informed copy
 * variants and generates hero images, constrained by the campaign's strategy
 * (brand tone / audience / goal). Every prompt comes from the registry; if the
 * model is unconfigured or errors, it degrades to deterministic templated copy
 * so the composer always returns something usable.
 */
export interface CopyVariant {
  subject: string;
  body: string;
}

export interface DraftCopyInput {
  campaign: Campaign;
  brief: string;
  variantCount?: number;
  /** Human-readable prior-send performance summary, fed to the model. */
  performance?: string;
  /**
   * Content language (base code, e.g. "fr") to write the copy in. Defaults to the
   * launch's resolved locale (`campaign.strategy.defaultLocale` → "en"). An
   * explicit value lets a caller override per request (e.g. a per-recipient send).
   */
  locale?: string;
  /**
   * RAG grounding block (retrieved knowledge-base chunks) injected verbatim into
   * the prompt. Optional and best-effort: absent ⇒ the prompt's [[knowledge_context]]
   * renders empty and Agent 3 writes ungrounded, exactly as before.
   */
  knowledgeContext?: string;
  /** Who the launch is for, from `ideaAudience`. Null leaves it out. Never optional, so no caller forgets to ask. */
  audience: IdeaAudience | null;
  /**
   * The tenant-global authored brand voice (already resolved to plaintext by
   * `resolveBrandVoiceText`). Fenced as untrusted before it enters the prompt. Optional:
   * absent ⇒ copy grounds on the tone a person picked for the launch, if they did.
   */
  brandVoice?: string | null;
  /** The brand's own skills this email follows, ready for the prompt (BRAND_SKILLS_WRITERS_ENABLED). None: the prompt as it was. */
  brandSkills?: string;
  /** The brand's usage: the call's tokens are counted. */
  usage: AiUsage;
}

export interface DraftCopyResult {
  variants: CopyVariant[];
  source: "agent3" | "fallback";
}

export async function draftCopy(input: DraftCopyInput): Promise<DraftCopyResult> {
  const count = Math.min(Math.max(input.variantCount ?? 3, 1), 5);
  // A launch with no language of its own is written in the brand's (CONTENT_LANGUAGE_ENABLED;
  // English, as before, when the switch is off or the brand has none).
  const locale = input.locale ?? resolveCampaignLocale(input.campaign, { defaultLocale: await writingLanguage(input.usage) });
  const prompt = renderPrompt("creative.draft_copy", {
    idea: ideaSection({ strategy: input.campaign.strategy, audience: input.audience, offer: offerToTell(input.campaign), brandVoice: input.brandVoice }),
    response_language_directive: languageDirective(locale),
    performance: input.performance ?? "No prior sends yet.",
    knowledge_context: input.knowledgeContext?.trim()
      ? input.knowledgeContext
      : "None available. Write from the brief and what you are told above only.",
    merge_vars: MERGE_VARS.map((v) => `{{${v}}}`).join(", "),
    brief: input.brief,
    brand_skills: input.brandSkills ? `\n\n${input.brandSkills}` : "",
    variant_count: count,
  });

  const raw = await generateText(prompt, { usage: input.usage });
  const parsed = raw ? parseVariants(raw) : null;
  if (parsed && parsed.length > 0) {
    return { variants: parsed.slice(0, count), source: "agent3" };
  }
  return { variants: fallbackVariants(input, count, locale), source: "fallback" };
}

/**
 * What learnedFor gave an image path (learning loops step 4, 3.3 of the plan for steps 4 and 5),
 * so the image is made with it and its stamp is settled here, where the image is made.
 */
export interface ImageLearning {
  /** The stamp learnedFor gave, or why there is none. */
  made: Made;
  /** The look's words reached the brand context the caller built for this image. */
  lookUsed: boolean;
  /**
   * Held back (decision 3): the style references picked from votes stay out. The brand's own icons
   * and graphics, the model path those references would take, and best of N all stay, so the two
   * arms differ only by what was learned. The caller left the look out of the brand context.
   */
  holdback?: boolean;
  /** The painted twin of a drawn style whose render failed. */
  fallbackDrawn?: boolean;
  /** Made on a path that never learns: a drawn style's painted half, or an edit of an earlier image. */
  notLearning?: boolean;
}

/** A look's words added to a brief, as the image style's direction is: untrusted data like the brief. */
function briefWithLook(brief: string, look: string | null | undefined): string {
  const words = look?.trim();
  return words ? `${brief}\n\nLearned brand image style (from images the team liked): ${words}` : brief;
}

export interface GenerateHeroImageInput {
  campaign: Campaign;
  brief: string;
  tenantId: string;
  /**
   * Absolute base URL (scheme + host) the email-asset proxy link is built from.
   * Falls back to NEXT_PUBLIC_PLATFORM_ORIGIN, then a relative path. Recipients
   * load images via `<base>/api/email-asset/<path>` (see imageStore.ts).
   */
  baseUrl?: string;
  /** Who the launch is for, from `ideaAudience`. Null leaves it out. Never optional, so no caller forgets to ask. */
  audience: IdeaAudience | null;
  /** Resolved tenant-global brand voice (fenced as untrusted); absent ⇒ the tone a person picked, if they did. */
  brandVoice?: string | null;
  /**
   * The image style: written into the brief, and the image is made
   * with the brand image model (Nano Banana lite) instead of the hero model. Absent = exactly as before.
   */
  direction?: ArtDirection | null;
  /**
   * What was learned for the hero's style (learning loops step 4, from learnedFor), added to the
   * brief. Absent or null = no look, exactly as before: the email hero never read one until then.
   */
  learnedImageStyle?: string | null;
  /** The brand's usage: the brief and the image are counted, and the image cap is checked first. */
  usage: AiUsage;
}

/** Why an image couldn't be produced — surfaced verbatim to the operator. */
export type HeroImageFailure =
  | "image_model_unavailable" // image model unconfigured or errored
  | "image_limit" // the brand has used its images for the month
  | "no_asset_bucket" // EMAIL_ASSET_BUCKET not set
  | "store_failed"; // upload to the bucket threw

export interface GenerateHeroImageResult {
  imageUrl: string | null;
  source: "agent3" | "unavailable";
  reason?: HeroImageFailure;
}

export async function generateHeroImage(
  input: GenerateHeroImageInput,
): Promise<GenerateHeroImageResult> {
  // At the image cap nothing is spent, the brief included.
  if (await input.usage.check("images")) return { imageUrl: null, source: "unavailable", reason: "image_limit" };
  const expandPrompt = renderPrompt("creative.image_brief", {
    idea: ideaPictureSection({ strategy: input.campaign.strategy, audience: input.audience, offer: offerToTell(input.campaign), brandVoice: input.brandVoice }),
    brief: briefWithLook(briefWithDirection(input.brief, input.direction ?? null), input.learnedImageStyle),
  });
  // Expand the brief into a richer image prompt; fall back to the raw brief.
  const imagePrompt = (await generateText(expandPrompt, { usage: input.usage })) ?? input.brief;
  const img = input.direction
    ? await generateBlockImage(imagePrompt, "1:1", BLOCK_IMAGE_MODEL, { usage: input.usage })
    : await generateImage(imagePrompt, { usage: input.usage });
  if (isUsageLimited(img)) {
    return { imageUrl: null, source: "unavailable", reason: "image_limit" };
  }
  if (!img) {
    return { imageUrl: null, source: "unavailable", reason: "image_model_unavailable" };
  }
  const stored = await storeEmailImage(input.tenantId, input.campaign.id, img);
  if (!stored.ok) {
    return { imageUrl: null, source: "unavailable", reason: stored.reason };
  }
  const base = (input.baseUrl || platformOrigin()).replace(/\/+$/, "");
  return { imageUrl: `${base}/api/email-asset/${stored.path}`, source: "agent3" };
}

export interface GenerateBlockImageInput {
  tenantId: string;
  /** The storage path segment (workspaceId) — served publicly via /api/email-asset. */
  ownerId: string;
  brief: string;
  subject?: string;
  copyExcerpt?: string;
  /** Pre-assembled on-brand context (see brandContext.ts). */
  brandContext: string;
  knowledgeContext?: string;
  baseUrl?: string;
  /** Operator-selected image model id (resolveImageModel). Omit to use the default lite model. */
  imageModel?: string;
  /** The image style, written into the brief. Absent = as before. */
  direction?: ArtDirection | null;
  /** The brand's usage: the brief and the image are counted, and the image cap is checked first. */
  usage: AiUsage;
}

export interface GenerateBlockImageResult {
  imageUrl: string | null;
  source: "agent3" | "unavailable";
  reason?: HeroImageFailure;
}

/**
 * On-brand image for an email LAYOUT block (Nano Banana). Two-stage: compose a brand-
 * grounded image prompt, then render + store it under the workspace's private path and
 * return the public proxy URL. Workspace-scoped (no Campaign) — the brand context is
 * assembled by the caller from the workspace + tenant Brand Kit + the layout palette.
 */
export async function generateEmailBlockImage(
  input: GenerateBlockImageInput,
): Promise<GenerateBlockImageResult> {
  if (await input.usage.check("images")) return { imageUrl: null, source: "unavailable", reason: "image_limit" };
  const expandPrompt = renderPrompt("content.email_image_brief", {
    brief: briefWithDirection(input.brief, input.direction ?? null),
    subject: input.subject || "(none)",
    copy_excerpt: input.copyExcerpt?.slice(0, 800) || "(none)",
    brand_context: input.brandContext,
    knowledge_context: input.knowledgeContext ?? "",
  });
  const imagePrompt = (await generateText(expandPrompt, { usage: input.usage })) ?? input.brief;
  // 1:1 as before; input.imageModel overrides the model per gen.
  const img = await generateBlockImage(imagePrompt, "1:1", input.imageModel ?? BLOCK_IMAGE_MODEL, { usage: input.usage });
  if (isUsageLimited(img)) return { imageUrl: null, source: "unavailable", reason: "image_limit" };
  if (!img) return { imageUrl: null, source: "unavailable", reason: "image_model_unavailable" };
  const stored = await storeEmailImage(input.tenantId, input.ownerId, img);
  if (!stored.ok) return { imageUrl: null, source: "unavailable", reason: stored.reason };
  const base = (input.baseUrl || platformOrigin()).replace(/\/+$/, "");
  return { imageUrl: `${base}/api/email-asset/${stored.path}`, source: "agent3" };
}

export interface GenerateSocialImageInput {
  tenantId: string;
  workspaceId: string;
  /** Destination channel (linkedin/x/instagram) — shapes composition + aspect. */
  channel: string;
  brief: string;
  /** The post copy (plain text) so the image supports the message. */
  copyExcerpt?: string;
  aspect: SocialAspect;
  /** What the image is recorded as: an old preset id, or a style id when `direction` is given. */
  style: string;
  /** A style's art direction; absent = the preset named by `style`. */
  direction?: ArtDirection | null;
  /** Learning per style: reference images only from this style (null = any; absent = as before). */
  learningStyleId?: string | null;
  /** Pre-assembled on-brand context (see brandContext.ts). */
  brandContext: string;
  knowledgeContext?: string;
  /**
   * Data-residency region. When present, the generated image is registered in the
   * Brand Kit image library (best-effort — never blocks the generation). Absent ⇒
   * no registry write (keeps existing callers/tests unaffected).
   */
  region?: Region;
  /** Optional source linkage for the Brand Kit registry (best-effort). */
  planId?: string;
  nodeId?: string;
  /** Who chose its style and what would have been used, for its library row (Work task 54). */
  styleChosen?: StyleChosen | null;
  /**
   * Brand-style loop override (default true = automatic apply). When false, skip the
   * learned style reference images for THIS generation (the "Use learned brand style"
   * toggle off). The learned text directive is suppressed separately by the caller,
   * which passes `learnedImageStyle: null` to assembleBrandContext.
   */
  useBrandStyle?: boolean;
  /**
   * Operator-selected image model id (resolveImageModel). When set it overrides BOTH the lite
   * default AND the automatic lite→full upgrade below; omit to keep the existing behaviour
   * (lite, or full when brand-style references are attached).
   */
  imageModel?: string;
  /**
   * Brand image style: a last step on the finished picture before it's stored (the brand's
   * headline and logo laid over the art). Returns the image to store; on failure, the art as is.
   */
  finish?: (img: GeneratedImage) => Promise<GeneratedImage>;
  /** The brand's usage: the brief, the image(s) and any best-of-N judging are counted, and the image cap is checked first. */
  usage: AiUsage;
  /** What learnedFor gave this image, settled into its stamp here (learning loops step 4). */
  learning: ImageLearning;
  /** The id minted before learnedFor ran, so the holdback's hash and the library row name the same image. */
  assetId?: string;
}

export interface GenerateSocialImageResult {
  /** Workspace-asset FILENAME (served via the authenticated workspace-asset proxy). */
  imageAssetRef: string | null;
  /** The expanded prompt actually rendered (capped for the node schema). */
  imagePrompt: string | null;
  source: "agent3" | "unavailable";
  reason?: HeroImageFailure | "bad_type" | "too_large";
  /** The image's settled stamp, once it is stored, for the route to count. */
  made?: Made;
}

/**
 * On-brand image for a SOCIAL POST node (Nano Banana). Two-stage: compose a brand-
 * grounded image prompt, then render it at the channel's aspect ratio and store it under
 * the workspace's PRIVATE asset path (served by the authenticated workspace-asset proxy —
 * the image isn't published yet). Degrades to a null ref (never throws) exactly like the
 * email/carousel paths.
 */
export async function generateSocialPostImage(
  input: GenerateSocialImageInput,
): Promise<GenerateSocialImageResult> {
  if (await input.usage.check("images")) return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: "image_limit" };
  const style = input.direction ?? socialImageStyle(input.style);
  const expandPrompt = renderPrompt("content.social_image_brief", {
    brief: input.brief,
    channel: input.channel,
    aspect: input.aspect,
    style_label: style.label,
    style_keywords: style.keywords,
    copy_excerpt: input.copyExcerpt?.slice(0, 800) || "(none)",
    brand_context: input.brandContext,
    knowledge_context: input.knowledgeContext ?? "",
  });
  const imagePrompt = (await generateText(expandPrompt, { usage: input.usage })) ?? input.brief;

  // Brand-style loop (L2): fetch on-brand style references. When present, HYBRID-switch
  // this generation from the lite/text-only model to the FULL model so it can SEE the
  // brand look; otherwise stay on the lite path (bounds the added cost to the cases that
  // actually benefit). Gated by the flag + region + the per-generation override.
  const learning = input.learning;
  const fetchedStyleRefs =
    input.region && input.useBrandStyle !== false
      ? await retrieveExemplarImages({
          ctx: tenantCtx(input.tenantId, input.region),
          kind: "social",
          channel: input.channel,
          ...(input.learningStyleId !== undefined ? { styleId: input.learningStyleId } : {}),
        })
      : [];
  // Brand-asset refs (Brand Kit → Icons/Graphics): the brand's OWN visual assets, attached
  // alongside the learned exemplars. Both share the model's image budget (≤3 each). Same gates.
  const assetRefs =
    input.region && input.useBrandStyle !== false
      ? await retrieveBrandAssetRefs({ ctx: tenantCtx(input.tenantId, input.region) })
      : [];
  // Held back: the style references from votes stay out, and the model path they'd take stays.
  const styleRefs = learning.holdback ? [] : fetchedStyleRefs;
  const refPath = fetchedStyleRefs.length + assetRefs.length > 0;
  const refs = [...styleRefs, ...assetRefs];
  const refDirective = refDirectiveFor(styleRefs.length, assetRefs.length);
  const produceImage = (): Promise<GeneratedImage | UsageLimited | null> =>
    refPath
      ? generateEbookImage({
          prompt: refDirective ? `${imagePrompt}\n\n${refDirective}` : imagePrompt,
          aspectRatio: SOCIAL_ASPECT_TO_GEMINI[input.aspect],
          styleRefImages: refs,
          // Operator override wins; else undefined keeps the ref path's full-model default.
          model: input.imageModel,
          usage: input.usage,
        })
      : generateBlockImage(imagePrompt, SOCIAL_ASPECT_TO_GEMINI[input.aspect], input.imageModel ?? BLOCK_IMAGE_MODEL, {
          usage: input.usage,
        });
  // Best-of-N (L3): when enabled, generate several and auto-pick the most on-brand.
  const bestOf = input.useBrandStyle !== false && isBestOfNEnabled() ? bestOfNCount() : 1;
  const made =
    bestOf > 1
      ? await generateBestOfN({
          n: bestOf,
          generate: produceImage,
          styleReference: input.brandContext,
          brief: input.brief,
          usage: input.usage,
        })
      : await produceImage();
  if (isUsageLimited(made)) {
    return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: "image_limit" };
  }
  let img = made;
  if (!img) {
    return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: "image_model_unavailable" };
  }
  if (input.finish) {
    const art = img;
    img = await input.finish(art).catch(() => art);
  }
  const stored = await storeWorkspaceImage(input.tenantId, input.workspaceId, img.bytes, img.mimeType);
  if (!stored.ok) return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: stored.reason };
  const cappedPrompt = imagePrompt.slice(0, 1000);
  const stamp = settleStamp(learning.made, {
    lookUsed: learning.lookUsed,
    refs: styleRefs.length,
    bestOf,
    fallbackDrawn: learning.fallbackDrawn,
    notLearning: learning.notLearning,
  });
  // Register in the Brand Kit image library (best-effort — a Firestore blip must
  // never fail an already-stored image). Only when the caller supplies its region.
  if (input.region) {
    await recordImageAsset(
      { tenantId: input.tenantId, region: input.region },
      {
        ...(input.assetId ? { id: input.assetId } : {}),
        made: stamp,
        workspaceId: input.workspaceId,
        filename: stored.filename,
        mimeType: img.mimeType,
        kind: "social",
        prompt: cappedPrompt,
        brief: input.brief.slice(0, 1000),
        aspect: input.aspect,
        style: input.style,
        channel: input.channel,
        source: { planId: input.planId ?? null, nodeId: input.nodeId ?? null },
        ...(input.styleChosen ? { styleChosen: input.styleChosen } : {}),
        parentAssetId: null,
        byteSize: img.bytes.length,
      },
    ).catch(async (e) => {
      console.warn("[brandKit] record social image failed:", e);
      // The image goes on the post anyway, so its stamp is lost with the row (4.1).
      await countLostStamp(tenantCtx(input.tenantId, input.region!), stamp);
    });
  }
  // Cap the stored prompt to the ContentNode.imagePrompt schema limit (1000).
  return { imageAssetRef: stored.filename, imagePrompt: cappedPrompt, source: "agent3", made: stamp };
}

export interface GenerateEbookImageInput {
  tenantId: string;
  workspaceId: string;
  /** For CREATE: the art brief. For EDIT: the change instruction ("make the background navy"). */
  brief: string;
  aspect: EbookAspect;
  /** Style preset id (see EBOOK_IMAGE_STYLES), or a style id when `direction` is given. */
  style: string;
  /** A style's art direction; absent = the preset named by `style`. */
  direction?: ArtDirection | null;
  /** Learning per style: reference images only from this style (null = any; absent = as before). */
  learningStyleId?: string | null;
  /** Pre-assembled on-brand context (see brandContext.ts). */
  brandContext: string;
  knowledgeContext?: string;
  /** Chapter text so a fresh illustration supports the page. */
  copyExcerpt?: string;
  /** ITERATIVE EDIT: the existing image asset filename to feed back in (image-in→image-out). */
  priorImageRef?: string | null;
  /**
   * Data-residency region. When present, the generated image is registered in the
   * Brand Kit image library (best-effort). Absent ⇒ no registry write.
   */
  region?: Region;
  /** Optional source linkage for the Brand Kit registry (best-effort). */
  planId?: string;
  chapterId?: string;
  /** Who chose its style and what would have been used, for its library row (Work task 54). */
  styleChosen?: StyleChosen | null;
  /** Brand-style loop override (default true). When false, skip style references. */
  useBrandStyle?: boolean;
  /**
   * Best-of-N (L3) is expensive (N× gen + N× judge), so it runs on HERO surfaces only.
   * The route sets this true for the eBook COVER; chapter/slot illustrations stay single-shot
   * even when the best-of-N flag is on, so a long eBook doesn't multiply its whole build cost.
   */
  heroSurface?: boolean;
  /** Operator-selected image model id (resolveImageModel). Omit to use the default full model. */
  imageModel?: string;
  /** The brand's usage: the brief, the image(s) and any best-of-N judging are counted, and the image cap is checked first. */
  usage: AiUsage;
  /** What learnedFor gave this image, settled into its stamp here (learning loops step 4). */
  learning: ImageLearning;
  /** The id minted before learnedFor ran, so the holdback's hash and the library row name the same image. */
  assetId?: string;
}

export interface GenerateEbookImageResult {
  imageAssetRef: string | null;
  imagePrompt: string | null;
  source: "gemini" | "unavailable";
  /** The Brand Kit registry row id created for this image (when input.region is set),
   *  so a caller that later discards the image can delete the dangling row. */
  imageAssetId?: string | null;
  /** The image's settled stamp, once it is stored, for the route to count. */
  made?: Made;
  reason?:
    | "image_model_unavailable"
    | "image_limit"
    | "bad_type"
    | "too_large"
    | "no_asset_bucket"
    | "store_failed"
    | "prior_too_large"
    | "prior_unreadable";
}

/**
 * On-brand image for an eBook slot/cover using the edit-capable gemini-3.1-flash-image.
 * CREATE (no priorImageRef): expand the brief into a brand-grounded art-director prompt, then
 * render at the chosen aspect. EDIT (priorImageRef set): read the existing image (clamped to the
 * 7 MB inline limit), feed it back with the change instruction (kept concise so the model edits
 * rather than regenerates). Stores to the workspace's PRIVATE asset path; degrades to a null ref
 * (never throws).
 */
export async function generateEbookSlotImage(
  input: GenerateEbookImageInput,
): Promise<GenerateEbookImageResult> {
  if (await input.usage.check("images")) return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: "image_limit" };
  const style = input.direction ?? ebookImageStyle(input.style);

  // Iterative edit: load the prior image (clamped) as the model input. If it can't be read,
  // FAIL — never silently regenerate from the terse instruction (that would overwrite the
  // operator's existing image with an unrelated one on a transient read blip).
  let inputImages: { base64: string; mimeType: string }[] = [];
  if (input.priorImageRef) {
    const prior = await readWorkspaceAsset(input.tenantId, input.workspaceId, input.priorImageRef).catch(
      () => null,
    );
    if (!prior) {
      return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: "prior_unreadable" };
    }
    if (prior.bytes.length > EBOOK_IMAGE_INLINE_MAX_BYTES) {
      return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: "prior_too_large" };
    }
    inputImages = [{ base64: prior.bytes.toString("base64"), mimeType: prior.contentType }];
  }
  const isEdit = inputImages.length > 0;

  // EDIT: pass the concise instruction so the model edits the input. CREATE: expand a full
  // brand-grounded art-director prompt.
  const imagePrompt = isEdit
    ? input.brief
    : (await generateText(
        renderPrompt("content.ebook_image_brief", {
          brief: input.brief,
          aspect: input.aspect,
          style_label: style.label,
          style_keywords: style.keywords,
          copy_excerpt: input.copyExcerpt?.slice(0, 800) || "(none)",
          brand_context: input.brandContext,
          knowledge_context: input.knowledgeContext ?? "",
        }),
        { usage: input.usage },
      )) ?? input.brief;

  // Brand-style loop (L2): on CREATE only (never during an edit — that would confuse the
  // model with the prior image), attach on-brand style references so a fresh illustration
  // matches the learned look. Gated by flag + region + the per-generation override.
  // Held back (learning loops step 4): the references from votes stay out, everything else stays.
  const learning = input.learning;
  const fetchedStyleRefs =
    !isEdit && input.region && input.useBrandStyle !== false
      ? await retrieveExemplarImages({
          ctx: tenantCtx(input.tenantId, input.region),
          kind: "ebook",
          ...(input.learningStyleId !== undefined ? { styleId: input.learningStyleId } : {}),
        })
      : [];
  // Brand-asset refs (Brand Kit → Icons/Graphics), on CREATE only — never on an edit (the prior
  // image would confuse the model). Attached alongside the learned exemplars; both ≤3.
  const assetRefs =
    !isEdit && input.region && input.useBrandStyle !== false
      ? await retrieveBrandAssetRefs({ ctx: tenantCtx(input.tenantId, input.region) })
      : [];
  const styleRefs = learning.holdback ? [] : fetchedStyleRefs;
  const refs = [...styleRefs, ...assetRefs];
  const refDirective = refDirectiveFor(styleRefs.length, assetRefs.length);

  const produceImage = (): Promise<GeneratedImage | UsageLimited | null> =>
    generateEbookImage({
      prompt: refs.length > 0 ? `${imagePrompt}\n\n${refDirective}` : imagePrompt,
      aspectRatio: EBOOK_ASPECT_TO_GEMINI[input.aspect],
      inputImages,
      styleRefImages: refs,
      model: input.imageModel,
      usage: input.usage,
    });
  // Best-of-N (L3) on CREATE + HERO surface only (the eBook cover) — never on an edit, and
  // never on every chapter illustration (that would multiply a long eBook's build cost).
  const bestOf = !isEdit && input.heroSurface === true && input.useBrandStyle !== false && isBestOfNEnabled() ? bestOfNCount() : 1;
  const img =
    bestOf > 1
      ? await generateBestOfN({
          n: bestOf,
          generate: produceImage,
          styleReference: input.brandContext,
          brief: input.brief,
          usage: input.usage,
        })
      : await produceImage();
  if (isUsageLimited(img)) {
    return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: "image_limit" };
  }
  if (!img) {
    return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: "image_model_unavailable" };
  }
  const stored = await storeWorkspaceImage(input.tenantId, input.workspaceId, img.bytes, img.mimeType);
  if (!stored.ok) return { imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: stored.reason };
  const cappedPrompt = imagePrompt.slice(0, 1000);
  // Register in the Brand Kit image library (best-effort). eBook-internal edits key
  // by filename (not assetId), so lineage (parentAssetId) is only resolvable in the
  // Brand Kit Customise flow — left null here. Return the created row id so the route
  // can delete it if the image is later discarded (not applied to the draft).
  const stamp = settleStamp(learning.made, {
    lookUsed: learning.lookUsed && !isEdit,
    refs: styleRefs.length,
    bestOf,
    fallbackDrawn: learning.fallbackDrawn,
    // An edit feeds the earlier image back with a short instruction: no look reaches it.
    notLearning: learning.notLearning || isEdit,
  });
  let recordedAssetId: string | null = null;
  if (input.region) {
    recordedAssetId = await recordImageAsset(
      { tenantId: input.tenantId, region: input.region },
      {
        ...(input.assetId ? { id: input.assetId } : {}),
        made: stamp,
        workspaceId: input.workspaceId,
        filename: stored.filename,
        mimeType: img.mimeType,
        kind: "ebook",
        prompt: cappedPrompt,
        brief: input.brief.slice(0, 1000),
        aspect: input.aspect,
        style: input.style,
        source: { planId: input.planId ?? null, chapterId: input.chapterId ?? null },
        ...(input.styleChosen ? { styleChosen: input.styleChosen } : {}),
        parentAssetId: null,
        byteSize: img.bytes.length,
      },
    )
      .then((a) => a.id)
      .catch(async (e) => {
        console.warn("[brandKit] record ebook image failed:", e);
        // The image goes in the chapter anyway, so its stamp is lost with the row (4.1).
        await countLostStamp(tenantCtx(input.tenantId, input.region!), stamp);
        return null;
      });
  }
  return {
    imageAssetRef: stored.filename,
    imagePrompt: cappedPrompt,
    source: "gemini",
    imageAssetId: recordedAssetId,
    made: stamp,
  };
}

/** Why a Customise (image-to-image edit) couldn't be produced — surfaced to the operator. */
export type CustomizeImageFailure =
  | "image_model_unavailable"
  | "image_limit"
  | "bad_type"
  | "too_large"
  | "no_asset_bucket"
  | "store_failed"
  | "prior_too_large"
  | "prior_unreadable"
  | "record_failed";

export interface CustomizeImageInput {
  tenantId: string;
  region: Region;
  /** The source asset to iterate on (its bytes are read from ITS workspace). */
  source: ImageAsset;
  /** The concise change instruction ("make the background navy"). */
  instruction: string;
  /** Operator-selected image model id (resolveImageModel). Omit to use the default full model. */
  imageModel?: string;
  /** The brand's usage: the image is counted, and the image cap is checked first. */
  usage: AiUsage;
  /** Its stamp (learning loops step 4): Customise never learns, so arm none, or why there is none. */
  made: Made;
}

export interface CustomizeImageResult {
  asset: ImageAsset | null;
  reason?: CustomizeImageFailure;
}

/**
 * Brand Kit "Customise": generate a NEW image from an existing one via the edit-capable
 * Nano Banana 2 FULL model (image-in→image-out). Non-destructive — the source asset is
 * never mutated; the result is stored as a fresh workspace asset under the SAME workspace
 * and recorded as a new ImageAsset with `parentAssetId` = the source. Reuses the same
 * inline-size clamp discipline as generateEbookSlotImage: a source that can't be read (or
 * is too large to inline) FAILS rather than silently regenerating from the instruction.
 */
export async function customizeImageAsset(
  input: CustomizeImageInput,
): Promise<CustomizeImageResult> {
  const { tenantId, region, source, instruction } = input;

  // 1. Load the source bytes from ITS workspace (clamped to the inline edit limit).
  const prior = await readWorkspaceAsset(tenantId, source.workspaceId, source.filename).catch(
    () => null,
  );
  if (!prior) return { asset: null, reason: "prior_unreadable" };
  if (prior.bytes.length > EBOOK_IMAGE_INLINE_MAX_BYTES) {
    return { asset: null, reason: "prior_too_large" };
  }

  // 2. Best-effort aspect mapping (the FULL model preserves the input image's aspect
  //    anyway; this only nudges the target when the source aspect is known).
  const aspectRatio =
    (source.aspect && (EBOOK_ASPECT_TO_GEMINI as Record<string, string>)[source.aspect]) ??
    (source.aspect && (SOCIAL_ASPECT_TO_GEMINI as Record<string, string>)[source.aspect]) ??
    "1:1";

  // 3. Edit: image-in → image-out. Operator model override wins; else the full-model default
  //    (Customise is an edit, which needs the edit-capable model).
  const img = await generateEbookImage({
    prompt: instruction,
    aspectRatio,
    inputImages: [{ base64: prior.bytes.toString("base64"), mimeType: prior.contentType }],
    model: input.imageModel,
    usage: input.usage,
  });
  if (isUsageLimited(img)) return { asset: null, reason: "image_limit" };
  if (!img) return { asset: null, reason: "image_model_unavailable" };

  // 4. Store as a NEW asset under the SAME workspaceId (auth proxy works; non-destructive).
  const stored = await storeWorkspaceImage(tenantId, source.workspaceId, img.bytes, img.mimeType);
  if (!stored.ok) return { asset: null, reason: stored.reason };

  // 5. Record with lineage. If the registry write fails, delete the just-stored orphan
  //    bytes and surface a mapped reason — never leak an object or throw a raw 500.
  try {
    const asset = await recordImageAsset(
      { tenantId, region },
      {
        made: input.made,
        workspaceId: source.workspaceId,
        filename: stored.filename,
        mimeType: img.mimeType,
        kind: "customized",
        prompt: instruction.slice(0, 1000),
        brief: instruction.slice(0, 1000),
        aspect: source.aspect ?? null,
        style: source.style ?? null,
        channel: source.channel ?? null,
        source: source.source ?? null,
        parentAssetId: source.id,
        byteSize: img.bytes.length,
      },
    );
    return { asset };
  } catch (err) {
    console.warn("[brandKit] customize record failed; cleaning orphan:", err);
    await deleteWorkspaceAsset(tenantId, source.workspaceId, stored.filename).catch(() => {});
    return { asset: null, reason: "record_failed" };
  }
}

// ---- internals ------------------------------------------------------------

/** Minimal system-scoped tenant context for best-effort registry reads/writes. */
/**
 * Build the reference-image directive. When BOTH style exemplars AND brand-asset refs are attached,
 * a single positional directive tells the model which trailing subset is which (refs are ordered
 * [...styleRefs, ...assetRefs]) — avoiding two overlapping "the final images are…" claims.
 */
function refDirectiveFor(styleCount: number, assetCount: number): string {
  if (styleCount && assetCount) {
    return (
      `The ${styleCount + assetCount} attached reference image(s) are from this brand — the first ` +
      `${styleCount} are STYLE exemplars (match their palette, lighting, mood, and medium); the ` +
      `remaining ${assetCount} are the brand's OWN icons/graphics (echo their shapes, colour, and ` +
      `motifs). Do NOT copy any of their subjects, composition, text, logos, or watermarks — only ` +
      `the overall visual style.`
    );
  }
  if (styleCount) return STYLE_REF_DIRECTIVE;
  if (assetCount) return BRAND_ASSET_REF_DIRECTIVE;
  return "";
}

function tenantCtx(tenantId: string, region: Region): TenantContext {
  return { tenantId, region, source: "system" };
}

function parseVariants(raw: string): CopyVariant[] | null {
  // Extract the first {...} block (models sometimes wrap JSON in fences/prose).
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const obj = JSON.parse(match[0]) as {
      variants?: Array<{ subject?: unknown; body?: unknown }>;
    };
    const out = (obj.variants ?? [])
      .filter((v) => typeof v.subject === "string" && typeof v.body === "string")
      .map((v) => ({ subject: String(v.subject), body: String(v.body) }));
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

/**
 * Deterministic copy used when the model is unavailable. Strings come from the
 * locale message catalog (English base; localizes per-locale as translations are
 * added) so a non-English launch isn't silently shipped English connective copy.
 * The operator's own `brief` is passed through verbatim (already in their language)
 * and `{{merge_tokens}}` survive untouched for the send pipeline.
 */
function fallbackVariants(input: DraftCopyInput, count: number, locale: string): CopyVariant[] {
  // Name the product in copy, not the (possibly CTA-style) <h1> headline. The
  // model path uses the {{waitlist_name}} token, which already resolves the same.
  const name = resolveProductName(input.campaign);
  const briefHtml = escapeHtml(
    input.brief.trim() || getMessage(locale, "email.fallback.body.newsFrom", { name }),
  );
  const subjects = [
    getMessage(locale, "email.fallback.subject.update", {
      name,
      brief: truncate(input.brief, 48) || getMessage(locale, "email.fallback.subject.default"),
    }),
    getMessage(locale, "email.fallback.subject.climbing"),
    getMessage(locale, "email.fallback.subject.quickUpdate", { name }),
    getMessage(locale, "email.fallback.subject.dontMiss"),
    getMessage(locale, "email.fallback.subject.whatsNext", { name }),
  ];
  const greeting = getMessage(locale, "email.fallback.body.greeting");
  const rankLine = getMessage(locale, "email.fallback.body.rankLine", { name: escapeHtml(name) });
  return Array.from({ length: count }, (_, i) => ({
    subject: subjects[i % subjects.length]!,
    body: `<p>${greeting}</p><p>${briefHtml}</p><p>${rankLine}</p>`,
  }));
}

function truncate(s: string, n: number): string {
  const t = s.trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
