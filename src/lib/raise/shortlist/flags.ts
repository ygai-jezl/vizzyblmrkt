import { isVizzyCompanyFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isListsVizzyEnabled } from "@/lib/lists/flags";
import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { isRaisePipelineEnabled } from "@/lib/raise/pipeline/flags";

/**
 * Investors that fit (RAISE_SHORTLIST_ENABLED, S2d PR 3): Vizzy reads the firms of the people on the
 * Investors (or Funding) board with their fields, with the brand's category and its decks' round,
 * shortlists the firms that fit with why, and proposes a list of the people at those firms as one
 * card an admin adds. Vizzy names firms only, never a person.
 *
 * Needs the board (RAISE_PIPELINE_ENABLED), Vizzy on decks (VIZZY_RAISE_ENABLED, which needs the
 * Raise kit), Vizzy reading company fields (VIZZY_COMPANY_FIELDS_ENABLED) and Vizzy's list
 * proposals (LISTS_VIZZY_ENABLED). Every call also needs the brand's Raise kit grant. Server only.
 *
 * Off: the agent route answers 503 `unavailable`, Vizzy's tools say so, a list proposal from firms is
 * refused, a list draft keeps no firms, the help page is gone. Open cards from firms expire as usual.
 */
export function isRaiseShortlistEnabled(): boolean {
  return isRaisePipelineEnabled() && isVizzyRaiseEnabled() && isVizzyCompanyFieldsEnabled() && isListsVizzyEnabled() && process.env.RAISE_SHORTLIST_ENABLED === "true";
}
