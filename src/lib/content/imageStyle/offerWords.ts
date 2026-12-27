import { LOOP_RULES } from "@/lib/loops/registry";
import type { ImageStyleChannel } from "@/lib/types/imageStyle";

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
