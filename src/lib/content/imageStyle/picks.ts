import { keepPick, pickHash, type PickDeps } from "@/lib/loops/picks/keep";
import type { TenantContext } from "@/lib/tenant/types";
import type { StyleChosen } from "@/lib/types/imageAsset";
import type { ImageStyleChannel, ImageStyleId, ImageStyleInput, ImageStyleSuggestion } from "@/lib/types/imageStyle";
import { channelKeyFor, type ImageSurface } from "./resolve";

/** The style an image was made in, and who chose it: styleForImage's answer, or a report cover's own. */
export interface StyleUsed {
  resolved: { engine: "legacy" } | { engine: "model" | "template"; id: ImageStyleId };
  chosen: StyleChosen | null;
}

/**
 * What a person picked for an image's style, beside the style YouGrow would have used
 * (PICKS_KEPT_ENABLED, Work task 54). Kept once the image is saved, by where the image goes, and
 * once for the place it goes in: five tries at one image are one choice, the last.
 *
 * Only a style a person picked for this image counts (`picked`: they changed its menu, the brand's
 * own style included): never Autopilot's image or Vizzy's, and never a look from before image
 * styles, which isn't a style the brand could pick. A style the menu opened on, the brand's own or
 * one a template brought, says nothing, as they may never have looked. It only takes the place of
 * another style they had picked for the same image, since that is no longer how they have it. Never
 * throws. Server only.
 */
export async function keepStylePick(
  ctx: TenantContext,
  at: { surface: ImageSurface; channel?: string | null; piece: readonly string[]; picked: boolean },
  choice: StyleUsed,
  deps: PickDeps = {},
): Promise<boolean> {
  const situation = channelKeyFor(at.surface, at.channel);
  const { chosen, resolved } = choice;
  if (ctx.source !== "idtoken" || !situation || !chosen || chosen.by === "vizzy" || resolved.engine === "legacy") return false;
  return keepPick(ctx, "image_style_pick", situation, { offered: chosen.offered, picked: resolved.id, piece: pickHash(...at.piece) }, deps, { onlyReplaces: !at.picked });
}

/**
 * The styles Vizzy suggested for the brand, and what an admin made of them: saved as suggested,
 * saved with another style in place of one of them, or dismissed (`saved` is null). Never why, or
 * by whom.
 */
export async function keepStyleSuggestion(ctx: TenantContext, s: ImageStyleSuggestion, saved: Pick<ImageStyleInput, "defaultStyleId" | "channels"> | null, deps: PickDeps = {}): Promise<boolean> {
  const channels = Object.fromEntries(Object.entries(s.channels ?? {}).filter(([, v]) => v));
  const asSuggested = saved?.defaultStyleId === s.defaultStyleId && Object.entries(channels).every(([k, v]) => saved.channels[k as ImageStyleChannel] === v);
  return keepPick(ctx, "image_style_suggestion", "brand", { offered: { default: s.defaultStyleId, channels }, picked: !saved ? "dismissed" : asSuggested ? "taken" : "changed" }, deps);
}
