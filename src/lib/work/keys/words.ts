import { dayWords } from "@/lib/connectors/period";

/**
 * The words Work keys say (K's Work slice): the refusals the keys routes and a key's calls answer
 * with, and the keys page's lines. Fixed sentences are literals here, so the help page can quote
 * them and src/lib/help/help.test.ts finds them in src/. House style: src/lib/content/writingRules.ts.
 *
 * Pure: plain data and pure helpers, so screens can use it in the browser.
 */

/** What each refusal says: what happened, and what to do next. */
export const WORK_KEY_MESSAGES = {
  invalid_input: "Something in that isn't one Work can keep. Check the fields and try again.",
  sign_in_again: "To make a key, sign in again. A key can last a year, so Work asks for a fresh sign in.",
  keys_full_person: "You have 5 live Work keys in this organisation, the most one person can have. Revoke one you don't use first.",
  keys_full_organisation: "This organisation has 50 live Work keys, the most Work allows. Revoke keys nobody uses first.",
  key_missing: "There's no Work key with that id that you can see.",
  // A key's own calls (the Work MCP server and REST reads).
  key_invalid: "That Work key isn't one Work knows. Make a new one on Work keys, then connect it again in your own terminal.",
  key_expired: "This Work key has expired. Make a new one on Work keys.",
  key_revoked: "This Work key was revoked. Make a new one on Work keys.",
  account_disabled: "The account this Work key belongs to is turned off, so the key has stopped.",
  not_on_team: "This Work key's person isn't on its brand's team now, so the key has stopped.",
  brand_unavailable: "The brand this Work key was made in isn't available now, so the key has stopped.",
} as const;

export type WorkKeyRefusal = Exclude<keyof typeof WORK_KEY_MESSAGES, "invalid_input">;

/** The keys page's fixed lines (plan section 9, screen 1). */
export const WORK_KEY_LINES = {
  intro: "Let Claude Code, Cursor or a script read your tasks and write back. It only suggests and records: people still add, approve and close.",
  introReadOnly: "Let Claude Code, Cursor or a script read your tasks. People still add, approve and close.",
  seesWhatYouSee: "It sees what you see in Work.",
  readOnlyPlan: "Free plans connect read only. Writing back to Work comes with Pro.",
  readOnlyPage: "Reads only on Free. Writing back to Work comes with Pro.",
  leavers: "When someone leaves, revoke their keys here.",
  shownOnce: "Work keeps only a fingerprint: if you lose this key, make a new one.",
  keepItOut: "Keep it out of your repo and out of chats: never in a project's .mcp.json or .cursor/mcp.json.",
  revokeSoon: "It stops working within a minute.",
} as const;

/** What a key sees, as the make dialog and the keys page say it. */
export function keySeesLine(view: { organisation: boolean; name: string; brandNames: readonly string[] }): string {
  if (!view.organisation) return `Your keys see ${view.name} tasks only, as you do.`;
  if (view.brandNames.length < 2) return `This key sees every task in ${view.name}, as you do.`;
  return `This key sees every task in ${view.name}, across ${listWords(view.brandNames)}, as you do.`;
}

/** Where a key's suggestions and drafted decisions wait. */
export function keyWaitsLine(brandName: string): string {
  return `Its suggestions and drafted decisions wait in Review when you're in ${brandName}.`;
}

/** For a brand's admin in a multi brand organisation: whose the other brands' keys are. */
export function otherBrandsKeysLine(otherBrands: readonly string[], organisationName: string): string {
  return `Keys made in ${listWords(otherBrands)} are for ${otherBrands.length === 1 ? "its" : "their"} admins and for ${organisationName}'s owners.`;
}

/**
 * The one line every answer carries when 7 days or fewer are left (plan decision 4), so the agent
 * tells its person. `day` is the expiry's day in the brand's time zone.
 */
export function keyExpiresNotice(day: string): string {
  return `This key expires on ${dayWords(day)}: make a new one on Work keys.`;
}

/** A key whose person is no longer on its brand's team. */
export function keyStoppedLine(brandName: string): string {
  return `Stopped: its person isn't on ${brandName}'s team now.`;
}

/** "A", "A and B", "A, B and C". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
