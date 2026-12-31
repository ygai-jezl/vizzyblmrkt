import { isIdeaOfferEnabled } from "@/lib/ideas/flags";

/**
 * How an editorial article may name the brand: "each time as … what is being discussed". It said
 * "the tool that measures or does" for everyone, which is wrong for a bakery or a groomer, so with
 * ideas saying what they are (IDEA_OFFER_ENABLED, Work task 87) it fits whoever makes the thing.
 * The switch is the server's: a browser reads it as off, and shows the words as they were.
 */
export function brandRole(): string {
  return isIdeaOfferEnabled() ? "the one that makes, does or measures" : "the tool that measures or does";
}
