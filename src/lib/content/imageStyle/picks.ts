import { keepPick, pickHash, type PickDeps } from "@/lib/loops/picks/keep";
import type { TenantContext } from "@/lib/tenant/types";
import type { ImageStyleSuggestion } from "@/lib/types/imageStyle";
import type { ImageStyleChoice } from "./forImage";
import { channelKeyFor, type ImageSurface } from "./resolve";

/**
 * What a person picked for an image's style, beside the style YouGrow would have used
 * (PICKS_KEPT_ENABLED, Work task 54). Kept once the image is saved, by where the image goes, and
 * once for the place it goes in: five tries at one image are one choice, the last.
 *
 * Only a person's own request counts: never Autopilot's image or Vizzy's, and never a look from
 * before image styles, which isn't a style the brand could pick. A person who made an image in the
 * brand's own style is kept too, as offered and picked alike, so it weighs against a change.
 * Never throws. Server only.
 */
export async function keepStylePick(
  ctx: TenantContext,
  at: { surface: ImageSurface; channel?: string | null; piece: readonly string[] },
  choice: Pick<ImageStyleChoice, "resolved" | "chosen">,
  deps: PickDeps = {},
): Promise<boolean> {
  const situation = channelKeyFor(at.surface, at.channel);
  if (ctx.source !== "idtoken" || !situation || !choice.chosen || choice.chosen.by === "vizzy" || choice.resolved.engine === "legacy") return false;
  return keepPick(ctx, "image_style_pick", situation, { offered: choice.chosen.offered, picked: choice.resolved.id, piece: pickHash(...at.piece) }, deps);
}

/** The styles Vizzy suggested for the brand, and whether an admin saved from them or dismissed them. Never why, or by whom. */
export async function keepStyleSuggestion(ctx: TenantContext, s: ImageStyleSuggestion, picked: "taken" | "dismissed", deps: PickDeps = {}): Promise<boolean> {
  const channels = Object.fromEntries(Object.entries(s.channels ?? {}).filter(([, v]) => v));
  return keepPick(ctx, "image_style_suggestion", "brand", { offered: { default: s.defaultStyleId, channels }, picked }, deps);
}
