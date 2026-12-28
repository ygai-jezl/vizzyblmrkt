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

/** How they'll know, as the Strategy tab shows it: the number and where it comes from, null with nothing picked, undefined with the switch off. */
export function goalNumber(brand: Brand): { name: string; source: string } | null | undefined {
  if (!isBrandResultEnabled()) return undefined;
  const pick = pickOf(brand);
  return pick ? { name: pick.name, source: sourceInWords(pick.source) } : null;
}
