import { readKept, sayNo, type Kept, type PickDeps } from "@/lib/loops/picks/keep";
import { habitOf, staysAway } from "@/lib/loops/picks/rule";
import type { TenantContext } from "@/lib/tenant/types";
import { IMAGE_STYLE_CHANNELS, type ImageStyleChannel, type ImageStyleId, type StoredImageStyle } from "@/lib/types/imageStyle";
import type { PickEntry } from "@/lib/types/loopPicks";
import { isImagePicksLearningOn } from "./flags";
import { styleForImage } from "./forImage";
import { usableStyle, type ImageSurface } from "./resolve";

/**
 * A style the team keeps picking for a channel, offered as that channel's own on Brand › Image style
 * (IMAGE_PICKS_LEARNING_ENABLED, Work task 54): counted each time the page opens from the choices
 * ./picks.ts keeps. An offer changes nothing. An admin uses it, which changes that channel and
 * nothing else, or keeps what the channel has, and it stays away LOOP_RULES.quietDays. Vizzy reads
 * the same offers, and what an admin said no to, before it suggests a style (./agentApi.ts). Server
 * only.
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

const readChannels = (ctx: TenantContext, deps: PickDeps) => readKept(ctx, "image_style_pick", IMAGE_STYLE_CHANNELS, deps.db);
const offersOf = (kept: ReadonlyArray<Kept<"image_style_pick">>, style: StoredImageStyle | null, today: Date): StyleOffer[] => IMAGE_STYLE_CHANNELS.flatMap((channel, i) => offerFor(channel, kept[i]!, style, today) ?? []);

/** What to offer for the brand's channels, in the page's order. None while it is off. */
export async function styleOffers(ctx: TenantContext, style: StoredImageStyle | null, deps: PickDeps = {}): Promise<StyleOffer[]> {
  if (!isImagePicksLearningOn()) return [];
  return offersOf(await readChannels(ctx, deps), style, deps.now ?? new Date());
}

/** A style and what it was for: the brand's default, or one channel. */
export interface StyleFor {
  for: "default" | ImageStyleChannel;
  styleId: ImageStyleId;
}

/**
 * The styles an admin dismissed when Vizzy suggested them, newest first. A suggestion is dismissed
 * whole, so each style it named counts, by what it was for, unless that is what the brand uses there
 * now. The newest answer for a style decides: one dismissed and later saved from another suggestion
 * isn't here. A suggestion saved with a style changed says nothing, as which one isn't kept. Pure.
 */
export function dismissedStyles(answers: ReadonlyArray<PickEntry<"image_style_suggestion">>, style: StoredImageStyle | null): StyleFor[] {
  const inUse = (at: StyleFor["for"]) => (at === "default" ? undefined : style?.channels?.[at]) ?? style?.defaultStyleId;
  const answered = new Set<string>();
  return [...answers].reverse().flatMap(({ offered, picked }) => {
    if (picked === "changed") return [];
    const named: StyleFor[] = [
      ...(offered.default ? [{ for: "default" as const, styleId: offered.default }] : []),
      ...IMAGE_STYLE_CHANNELS.flatMap((channel) => (offered.channels[channel] ? [{ for: channel, styleId: offered.channels[channel] }] : [])),
    ];
    return named.filter((s) => {
      const key = `${s.for}:${s.styleId}`;
      const first = !answered.has(key);
      answered.add(key);
      return first && picked === "dismissed" && inUse(s.for) !== s.styleId;
    });
  });
}

/** What the team's choices say before Vizzy suggests a style. */
export interface StyleChoices {
  offers: StyleOffer[];
  dismissed: StyleFor[];
  /** The channels an admin kept as they are, or put back as they were, in the last LOOP_RULES.quietDays. */
  keptAsIs: ImageStyleChannel[];
}

/** The offers the page shows, the styles an admin dismissed and the channels one kept as they are; null while it is off. Throws when they can't be read. */
export async function styleChoices(ctx: TenantContext, style: StoredImageStyle | null, deps: PickDeps = {}): Promise<StyleChoices | null> {
  if (!isImagePicksLearningOn()) return null;
  const [kept, [suggested]] = await Promise.all([readChannels(ctx, deps), readKept(ctx, "image_style_suggestion", ["brand"], deps.db)]);
  const now = deps.now ?? new Date();
  const offers = offersOf(kept, style, now);
  return {
    offers,
    // The team uses these there, whatever an admin once said to a suggestion of one, so Vizzy isn't told both.
    dismissed: dismissedStyles(suggested!.picks, style).filter((d) => !offers.some((o) => o.channel === d.for && o.styleId === d.styleId)),
    keptAsIs: IMAGE_STYLE_CHANNELS.filter((_, i) => staysAway(kept[i]!.saidNo, now)),
  };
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
