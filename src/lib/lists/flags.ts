import { isFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isWorkKeysEnabled } from "@/lib/work/flags";

/**
 * Lists and boards (piece E). Server switches, RUNTIME only: flipping one needs no rebuild. Each is
 * off unless exactly "true".
 */

/**
 * Lists (LISTS_ENABLED): the lists, their entries, boards and tables, List settings, In lists on a
 * person or company, Add to list, the plan's lists allowance, the History kind, the search kind
 * and Vizzy's get_lists. Needs fields (AUDIENCE_FIELDS_ENABLED, which needs the one People list and
 * ONTOLOGY_PERSON_IDS_ENABLED, decision 25); the screens also need nav phase 3. Off: the routes
 * answer 404, the tab, the person section and Add to list are gone, get_lists says lists are off,
 * the sweep removes lists from search and History hides Lists. Stored lists and entries stay, and
 * erase, export and the person repoint job reach entries whatever this says.
 */
export function isListsEnabled(): boolean {
  return isFieldsEnabled() && process.env.LISTS_ENABLED === "true";
}

/**
 * Vizzy's drafts and proposals for lists (LISTS_VIZZY_ENABLED, needs LISTS_ENABLED): draft_list
 * fills in New list or List settings, and propose_list_entries makes one Review card or a move
 * suggestion. Off: the tools say this is off, and open drafts and cards expire as usual.
 */
export function isListsVizzyEnabled(): boolean {
  return isListsEnabled() && process.env.LISTS_VIZZY_ENABLED === "true";
}

/**
 * Lists over API v2 and MCP (LISTS_API_ENABLED, needs LISTS_ENABLED and WORK_KEYS_ENABLED): a
 * person's Work key reads lists, stage counts and entries by id, never a name or an address. Off:
 * the routes answer 404 and the tools aren't listed.
 */
export function isListsApiEnabled(): boolean {
  return isListsEnabled() && isWorkKeysEnabled() && process.env.LISTS_API_ENABLED === "true";
}
