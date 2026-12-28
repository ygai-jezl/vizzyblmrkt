import { z } from "zod";
import { getTenantById, isRateLimited } from "@/lib/tenant";
import { setTenantImageStyleSuggestion } from "@/lib/tenant/control";
import type { FirestoreLike } from "@/lib/tenant/types";
import { IMAGE_STYLE_CHANNELS, IMAGE_STYLE_SUGGESTION_LIMITS, ImageStyleIdSchema, ImageStyleSuggestionSchema } from "@/lib/types/imageStyle";
import { BRAND_KIT_IMAGE_STYLE_ROUTE } from "@/lib/content/brandKit";
import { imageStyleById, isStyleAvailable } from "@/lib/content/imageStyle/catalogue";
import { channelsSuggested } from "@/lib/content/imageStyle/offerWords";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { recordDraft, styleKeyPart } from "@/lib/agentRecord/record";
import { imageStylePrint } from "@/lib/agentRecord/fingerprints";
import type { CanvasAuthorArgs, CanvasAuthorOutcome, CanvasKind } from "../types";

/**
 * The `image_style` canvas kind: Vizzy suggests the brand's image style (a default, and any
 * channel's own) from chat. It writes ONLY `tenant.imageStyleSuggestion`: no image reads it,
 * and nothing changes until an admin Reviews and Saves it on Brand › Image style. Brand-wide
 * (the tenant comes from the signed token); admins only. Only styles that are built can be
 * suggested.
 */

const ImageStyleInput = z.object({
  defaultStyleId: ImageStyleIdSchema,
  /** A channel's own style, where it should differ from the default. */
  channels: z.partialRecord(z.enum(IMAGE_STYLE_CHANNELS), ImageStyleIdSchema).optional(),
  /** Why, in a sentence: shown on the page beside the suggestion. */
  reason: z.string().trim().min(1).max(IMAGE_STYLE_SUGGESTION_LIMITS.reason),
});

const AUTHOR_LIMIT = { prefix: "image_style_author", burstLimit: 5, hourlyLimit: 20 };
const NOTE = "Suggestion: nothing changes until an admin applies it.";

const issuesOf = (error: z.ZodError) => error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
const labelOf = (id: string) => imageStyleById(id)?.label ?? id;

export async function authorImageStyleSuggestion(
  { ctx, input, made }: CanvasAuthorArgs,
  deps: { db?: FirestoreLike } = {},
): Promise<CanvasAuthorOutcome> {
  // Saving is admin-only, so suggesting is too. A token without a role fails closed.
  if (ctx.role !== "admin") return { ok: false, status: 403, error: "forbidden" };
  const req = ImageStyleInput.safeParse(input);
  if (!req.success) return { ok: false, status: 400, error: "invalid_input", issues: issuesOf(req.error) };
  const { defaultStyleId, reason } = req.data;
  const channels = Object.fromEntries(Object.entries(req.data.channels ?? {}).filter(([, v]) => v));
  const unbuilt = [["default", defaultStyleId], ...Object.entries(channels)]
    .filter(([, id]) => !isStyleAvailable(imageStyleById(id as string), true))
    .map(([where, id]) => `${where}: ${labelOf(id as string)} isn't available yet`);
  if (unbuilt.length) return { ok: false, status: 400, error: "style_not_built", issues: unbuilt };
  if (await isRateLimited(`tenant:${ctx.tenantId}`, AUTHOR_LIMIT, { db: deps.db })) {
    return { ok: false, status: 429, error: "rate_limited" };
  }

  const checked = ImageStyleSuggestionSchema.safeParse({
    defaultStyleId,
    ...(Object.keys(channels).length ? { channels } : {}),
    reason,
    suggestedBy: ctx.userId || "agent",
    suggestedAt: new Date().toISOString(),
  });
  if (!checked.success) return { ok: false, status: 400, error: "invalid_input", issues: issuesOf(checked.error) };
  // Only the suggestion: `imageStyle` (what images use) is never touched here.
  const s = await setTenantImageStyleSuggestion(ctx.tenantId, checked.data, deps.db);
  // The agent record: the brand's image style is one draft, so a newer suggestion supersedes the
  // last; its key is its suggestedAt, so Save and Dismiss find it (soft, never fails the save).
  await recordDraft(
    ctx,
    {
      action: "image_style.suggest",
      draft: { kind: "image_style", ref: ctx.tenantId },
      keyPart: styleKeyPart(s.suggestedAt),
      href: BRAND_KIT_IMAGE_STYLE_ROUTE,
      fingerprint: imageStylePrint(s),
      // Vizzy's stamp: applied or dismissed counts once, where the record closes (learning loops step 5).
      made,
    },
    { db: deps.db },
  );
  const perChannel = Object.entries(s.channels ?? {}).filter(([, v]) => v);
  const url = BRAND_KIT_IMAGE_STYLE_ROUTE;
  // Where the default is the one the brand has, only its channels change, so the card and the reply name those.
  const brand = await getTenantById(ctx.tenantId, deps.db).then((t) => t?.imageStyle, () => null);
  const channelsOnly = channelsSuggested(s, brand, isIdeaWordsEnabled());
  return {
    ok: true,
    // A new suggestion, in place of any waiting.
    saved: "created",
    id: "image_style",
    status: "suggested",
    url,
    summary:
      (channelsOnly
        ? `Suggested ${channelsOnly}. ${labelOf(s.defaultStyleId)} stays the brand's image style`
        : `Suggested ${labelOf(s.defaultStyleId)} as the brand's image style` + (perChannel.length ? `, with ${perChannel.map(([c, id]) => `${labelOf(id!)} for ${c}`).join(", ")}` : "")) +
      ". It's only a suggestion: nothing changes until an admin reviews and saves it in Brand › Image style.",
    warnings: [],
    card: {
      kind: "image_style",
      // One suggestion per brand: a newer one replaces this card.
      id: "image_style",
      title: "Image style suggestion",
      url,
      stats: channelsOnly ? [{ label: "", value: channelsOnly }] : [{ label: "default", value: labelOf(s.defaultStyleId) }, ...(perChannel.length ? [{ label: perChannel.length === 1 ? "channel" : "channels", value: perChannel.length }] : [])],
      warnings: 0,
      note: NOTE,
      cta: "Review and apply",
    },
  };
}

export const imageStyleCanvasKind: CanvasKind<"image_style"> = {
  kind: "image_style",
  label: "image style suggestion",
  authorDraft: (args) => authorImageStyleSuggestion(args),
};
