import type { ResultPick } from "@/lib/types/brandResult";
import { isBrandResultEnabled } from "./flags";
import { sourceInWords } from "./say";

type Brand = { resultPick?: ResultPick } | null | undefined;

/** The brand's one number, while the switch is on. */
const pickOf = (brand: Brand): ResultPick | null => (isBrandResultEnabled() ? (brand?.resultPick ?? null) : null);

/**
 * The quarter's goal with the brand's one number as how they'll know (BRAND_RESULT_ENABLED), for
 * everything that reads the strategy: there is one number, never two. What somebody typed before
 * stays on the record, and is what this gives while nothing is picked.
 */
export function goalBy<G extends { measure: string; measureKey: string | null }>(goal: G | null, brand: Brand): G | null {
  const pick = pickOf(brand);
  return goal && pick ? { ...goal, measure: pick.name, measureKey: null } : goal;
}

/** The payments connection the brand's one number is counted from, for the screen that says who can read it. */
export function countedFromConnection(brand: Brand): string | null {
  const number = pickOf(brand)?.number;
  return number?.kind === "payments" ? number.connectionId : null;
}

/** How they'll know: the number and where it comes from, none while nobody has picked one, or that it couldn't be looked up. */
export type GoalNumber = { picked: { name: string; source: string } | null } | { unread: true };

/**
 * How they'll know, for the Strategy tab and for Vizzy. `brand` is null when its record couldn't be read:
 * that is never "none picked", or a brand would be asked for a number it has. Undefined with the switch
 * off, when the goal says what somebody typed.
 */
export function goalNumber(brand: Brand): GoalNumber | undefined {
  if (!isBrandResultEnabled()) return undefined;
  if (!brand) return { unread: true };
  const pick = pickOf(brand);
  return { picked: pick && { name: pick.name, source: sourceInWords(pick.source) } };
}
