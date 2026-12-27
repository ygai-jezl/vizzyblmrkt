import { readKept, sayNo, type Kept, type PickDeps } from "@/lib/loops/picks/keep";
import { habitOf, staysAway } from "@/lib/loops/picks/rule";
import type { TenantContext } from "@/lib/tenant/types";
import { IMAGE_STYLE_CHANNELS, type ImageStyleChannel, type ImageStyleId, type StoredImageStyle } from "@/lib/types/imageStyle";
import { isImagePicksLearningOn } from "./flags";
import { styleForImage } from "./forImage";
import { usableStyle, type ImageSurface } from "./resolve";

/**
 * A style the team keeps picking for a channel, offered as that channel's own on Brand › Image style
 * (IMAGE_PICKS_LEARNING_ENABLED, Work task 54): counted each time the page opens from the choices
 * ./picks.ts keeps. An offer changes nothing. An admin uses it, which changes that channel and
 * nothing else, or keeps what the channel has, and it stays away LOOP_RULES.quietDays. Server only.
 */

/** Where each channel's images are made: what ./resolve.ts's channelKeyFor reads back. */
export const MADE_AT: Record<ImageStyleChannel, { surface: ImageSurface; channel?: string }> = {
  blogHero: { surface: "blogHero" },
  linkedin: { surface: "social", channel: "linkedin" },
  x: { surface: "social", channel: "x" },
  instagram: { surface: "social", channel: "instagram" },
  newsletter: { surface: "email" },
  ebook: { surface: "ebook" },
  launchEmail: { surface: "launchEmail" },
};

export interface StyleOffer {
  channel: ImageStyleChannel;
  styleId: ImageStyleId;
  /** The style the channel's images start from now, or null for today's presets. */
  now: ImageStyleId | null;
  /** How many of the team's last `of` choices for the channel were it. */
  times: number;
  of: number;
}

/** The style a channel's images start from, or null while they start from today's presets. Pure. */
const startsFrom = (channel: ImageStyleChannel, style: StoredImageStyle | null): ImageStyleId | null => styleForImage({ ...MADE_AT[channel], tenant: { imageStyle: style ?? undefined } }).chosen?.offered ?? null;

/**
 * What to offer for one channel, or null: a style that can be made there, that the channel doesn't
 * already use, and that the team picked over the one it does. A choice made while the channel had
 * another style counts as one of the last, never as one for this: after a person sets a new style,
 * what was picked over the old one says nothing about it. Pure.
 */
export function offerFor(channel: ImageStyleChannel, kept: Kept<"image_style_pick">, style: StoredImageStyle | null, today: Date): StyleOffer | null {
  if (staysAway(kept.saidNo, today)) return null;
  const now = startsFrom(channel, style);
  const habit = habitOf(kept.picks.map((p) => ({ on: p.on, picked: p.offered === now ? p.picked : null })));
  if (!habit || habit.picked === now || usableStyle(habit.picked, MADE_AT[channel].surface, true)?.id !== habit.picked) return null;
  return { channel, styleId: habit.picked, now, times: habit.times, of: habit.of };
}

/** What to offer for the brand's channels, in the page's order. None while it is off. */
export async function styleOffers(ctx: TenantContext, style: StoredImageStyle | null, deps: PickDeps = {}): Promise<StyleOffer[]> {
  if (!isImagePicksLearningOn()) return [];
  const kept = await readKept(ctx, "image_style_pick", IMAGE_STYLE_CHANNELS, deps.db);
  const now = deps.now ?? new Date();
  return IMAGE_STYLE_CHANNELS.flatMap((channel, i) => offerFor(channel, kept[i]!, style, now) ?? []);
}

/** An admin kept what the channel has: no offer for it for a while. Throws when it can't be saved. */
export async function keepChannelStyle(ctx: TenantContext, channel: ImageStyleChannel, deps: PickDeps = {}): Promise<void> {
  await sayNo(ctx, "image_style_pick", channel, deps);
}

/**
 * An admin saved the brand's style or reset it. Where that takes out the very style the page would
 * offer again at once, as when one is used and then undone, they have just said no to it, so it stays
 * away as if they had pressed Keep. An offer of any other style is still unanswered, and stays. Never
 * throws, as what they pressed is saved.
 */
export async function keepUndone(ctx: TenantContext, was: StoredImageStyle | null, style: StoredImageStyle | null, deps: PickDeps = {}): Promise<void> {
  try {
    const back = (await styleOffers(ctx, style, deps)).filter((o) => startsFrom(o.channel, was) === o.styleId);
    await Promise.all(back.map((o) => keepChannelStyle(ctx, o.channel, deps)));
  } catch (err) {
    console.warn("[image style] keeping an undone offer away failed:", err instanceof Error ? err.name : "error");
  }
}
