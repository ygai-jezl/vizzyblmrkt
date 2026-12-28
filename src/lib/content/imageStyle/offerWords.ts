import { listOf } from "@/lib/loops/learnedWords";
import { LOOP_RULES } from "@/lib/loops/registry";
import { IMAGE_STYLE_CHANNELS, type ImageStyleChannel, type ImageStyleId, type StoredImageStyle } from "@/lib/types/imageStyle";
import { imageStyleById } from "./catalogue";
import { brandStyleFor } from "./resolve";

/**
 * The words Image style uses to offer a style the team keeps picking for a channel
 * (IMAGE_PICKS_LEARNING_ENABLED, Work task 54), quoted by the help page too. Plain words, no dashes
 * (writingRules). Pure and client safe.
 */

/** A channel inside a sentence. A launch's email is a waitlist email while launches are called ideas. */
const CHANNEL_IN_WORDS: Record<ImageStyleChannel, string> = {
  blogHero: "blog heroes",
  linkedin: "LinkedIn",
  x: "X",
  instagram: "Instagram",
  newsletter: "newsletter images",
  ebook: "eBook images",
  launchEmail: "launch email heroes",
};
export const channelInWords = (channel: ImageStyleChannel, ideas: boolean): string => (ideas && channel === "launchEmail" ? "waitlist email heroes" : CHANNEL_IN_WORDS[channel]);

/**
 * What Vizzy suggests for channels alone, or null when it suggests a new default. A suggestion always
 * names a default, so where that is the style the brand has, saying "Vizzy suggests Line art" would
 * hide what it would change: "Soft 3D for LinkedIn and X, Natural photo for newsletter images".
 */
export function channelsSuggested(s: { defaultStyleId: ImageStyleId; channels?: Partial<Record<ImageStyleChannel, ImageStyleId>> }, brand: StoredImageStyle | null | undefined, ideas: boolean): string | null {
  if (brandStyleFor(brand, "default") !== s.defaultStyleId) return null;
  const by = new Map<ImageStyleId, string[]>();
  for (const channel of IMAGE_STYLE_CHANNELS) {
    const id = s.channels?.[channel];
    if (id && brandStyleFor(brand, channel) !== id) by.set(id, [...(by.get(id) ?? []), channelInWords(channel, ideas)]);
  }
  return [...by].map(([id, channels]) => `${imageStyleById(id)?.label ?? id} for ${listOf(channels)}`).join(", ") || null;
}

export const STYLE_OFFER_WORDS = {
  title: (style: string, channel: string) => `Use ${style} for ${channel}?`,
  /** Says when a style was chosen, never "the last images": most images are made in the brand's own style, and that isn't a choice. */
  why: (o: { times: number; of: number }, channel: string) => `Your team picked it ${o.times} of the last ${o.of} times it chose a style for ${channel}.`,
  take: (style: string) => `Use ${style}`,
  /** `now` is the style those images start from today, or null while they start from today's presets. */
  keep: (now: string | null) => (now ? `Keep ${now}` : "Keep today's presets"),
  used: (style: string, channel: string) => `Saved. New images for ${channel} start from ${style}. Any image can still switch when it's made.`,
  kept: (channel: string) => `Kept as it is. YouGrow won't ask about ${channel} again for ${LOOP_RULES.quietDays} days.`,
  /** Under the logo and headline boxes, ticked for whoever saves the page first, while all a brand has came from an offer. */
  bareArt: "Images made by the image model carry neither until this page is saved.",
  /** Keep couldn't be saved. */
  keepFailed: "Couldn't keep that. Try again.",
} as const;
