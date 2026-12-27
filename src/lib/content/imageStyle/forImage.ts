/**
 * The style one image is made in, for a route: resolved from the image's own pick, the
 * brand's channel style and its default (resolve.ts).
 */
import type { Tenant } from "@/lib/types/tenant";
import type { StyleChosen } from "@/lib/types/imageAsset";
import { resolveImageStyle, type ImageSurface, type ResolvedImageStyle } from "./resolve";
import { modelDirectionFor, type ModelDirection } from "./direction";

export interface ImageStyleChoice {
  enabled: boolean;
  resolved: ResolvedImageStyle;
  /** For the image model: what to record the image as, and the art direction (null = an old preset). */
  model: ModelDirection;
  /** The image's own pick to save with it (null = the brand's). Only meaningful when enabled. */
  ownPick: string | null;
  /** Who chose the style and what would have been used without them (Work task 54); null when who isn't known. */
  chosen: StyleChosen | null;
}

/** Who chose the style this image is made in, beside the brand's own. Pure. */
function chosenFor(resolved: ResolvedImageStyle, brands: ResolvedImageStyle, pickedBy: "person" | "vizzy" | null): StyleChosen | null {
  const offered = brands.engine === "legacy" ? null : brands.id;
  if (resolved.source === "override") return pickedBy ? { by: pickedBy, offered } : null;
  return { by: resolved.source === "channel" || resolved.source === "default" ? resolved.source : "fallback", offered };
}

export function styleForImage(input: {
  surface: ImageSurface;
  channel?: string | null;
  tenant?: Pick<Tenant, "imageStyle"> | null;
  /** The pick sent with the request: a style id, an old preset id, "brand", or nothing. */
  override?: string | null;
  /** Who made that pick: a person unless said, Vizzy, or null when the image doesn't say. */
  pickedBy?: "person" | "vizzy" | null;
}): ImageStyleChoice {
  const enabled = true;
  const ownPick = input.override && input.override !== "brand" ? input.override : null;
  const styled = (override: string | null) => resolveImageStyle({ enabled, surface: input.surface, channel: input.channel, brand: input.tenant?.imageStyle ?? null, override, more: true });
  const resolved = styled(ownPick);
  const chosen = chosenFor(resolved, ownPick ? styled(null) : resolved, input.pickedBy === undefined ? "person" : input.pickedBy);
  return { enabled, resolved, model: modelDirectionFor(resolved), ownPick, chosen };
}
