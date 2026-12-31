import { isIdeaOfferEnabled } from "@/lib/ideas/flags";
import { SituationSide } from "@/lib/types/brandMapRecords";

/**
 * Whose stake a buying situation turns on. Two sides suit a brand that sells to organisations: the
 * business's own goals, and the person's own stake at work. Someone buying a cake, a jumper or a
 * dog walk has neither, so with IDEA_OFFER_ENABLED (Work task 87) there is a third: personal. Off:
 * nobody can set it, and research is asked for the two, word for word as before. One set while it
 * was on is still read and shown as it is.
 */

/** A side someone sends: personal only while the switch is on (read at each request). */
export const SideIn = SituationSide.refine((side) => side !== "personal" || isIdeaOfferEnabled());

/** The side in one of research's answers. Personal is read only when research was asked for it. */
export function sideOf(raw: string, personal = isIdeaOfferEnabled()): SituationSide {
  if (/prof/i.test(raw)) return "professional";
  return personal && /personal/i.test(raw) ? "personal" : "business";
}

/** Whose stake, as the question research reads it. */
export const STAKE_WORDS: Record<SituationSide, string> = {
  business: "the business's",
  professional: "their own (professional)",
  personal: "their own, buying for themselves or their home (personal)",
};

/** What `brand.map_situations` says about the sides. Off, the prompt reads as it always has. */
export function sidePromptVars(personal = isIdeaOfferEnabled()): { sides: string; side_values: string; home_example: string; home_side: string } {
  if (!personal) return { sides: "two", side_values: "business|professional", home_example: "", home_side: "" };
  return {
    sides: "three",
    side_values: "business|professional|personal",
    home_example: `, or "It's my sister's birthday on Saturday and I have no idea what to get"`,
    home_side:
      " The personal side is someone buying for themselves, their home, their family or their pets: what they need, enjoy, worry about or are fed up with. When the brand sells to people rather than to organisations, most of its situations are personal, and the other two sides may give none.",
  };
}
