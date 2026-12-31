import { quoteKey } from "@/lib/agents/grounding";
import type { IdeaOffer } from "@/lib/types/campaign";
import { claimsSaid } from "./claimWords";

/**
 * Which words an idea says, to tell whether anyone has looked for claims in them (IDEA_OFFER_ENABLED,
 * Work task 87). Kept as the words themselves and not as a yes: a page opened before a colleague's
 * change, or a new name in Settings, can then never pass for looked at. Pure and client safe.
 */

type Said = Partial<Record<"what" | "audience" | "price", string | null>>;

/** The words a claim can hide in, the idea's name included, however they are spaced or punctuated. */
export function wordsKey(said: Said, name: string): string {
  return [name, said.what, said.audience, said.price].map((s) => quoteKey(s ?? "")).join("|");
}

/** Whether any line says something, so there is something to look at. */
export function saysAnything(said: Said): boolean {
  return [said.what, said.audience, said.price].some((l) => l?.trim());
}

/** Whether a claim is still in the lines or the name. One that isn't can be taken off the list. */
export function stillSaid(word: string, said: Said, name: string): boolean {
  return [name, said.what, said.audience, said.price].some((s) => s && claimsSaid(s, [word]).length > 0);
}

/** Its lines say something nobody has looked at, whatever they said before. */
export function isUnchecked(offer: IdeaOffer | null | undefined, name: string): boolean {
  return !!offer && saysAnything(offer) && offer.looked !== wordsKey(offer, name);
}
