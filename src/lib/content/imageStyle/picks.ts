import { keepPick, pickHash, type PickDeps } from "@/lib/loops/picks/keep";
import type { TenantContext } from "@/lib/tenant/types";
import type { ImageStyleChannel, ImageStyleInput, ImageStyleSuggestion } from "@/lib/types/imageStyle";
import type { ImageStyleChoice } from "./forImage";
import { channelKeyFor, type ImageSurface } from "./resolve";

/**
 * What a person picked for an image's style, beside the style YouGrow would have used
 * (PICKS_KEPT_ENABLED, Work task 54). Kept once the image is saved, by where the image goes, and
 * once for the place it goes in: five tries at one image are one choice, the last.
 *
 * Only a style a person picked counts: never Autopilot's image or Vizzy's, and never a look from
 * before image styles, which isn't a style the brand could pick. An image made in the brand's own
 * style says nothing, as the menu opens on it and they may never have looked. It only takes the
 * place of another style they had picked for the same image, since then they went back to it.
 * `asked` is for a caller that knows they picked the brand's own. Never throws. Server only.
 */
export async function keepStylePick(
  ctx: TenantContext,
  at: { surface: ImageSurface; channel?: string | null; piece: readonly string[]; asked?: boolean },
  choice: Pick<ImageStyleChoice, "resolved" | "chosen">,
  deps: PickDeps = {},
): Promise<boolean> {
  const situation = channelKeyFor(at.surface, at.channel);
  const { chosen, resolved } = choice;
  if (ctx.source !== "idtoken" || !situation || !chosen || chosen.by === "vizzy" || resolved.engine === "legacy") return false;
  const theirs = chosen.by === "person" || at.asked === true;
  return keepPick(ctx, "image_style_pick", situation, { offered: chosen.offered, picked: resolved.id, piece: pickHash(...at.piece) }, deps, { onlyReplaces: !theirs });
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
