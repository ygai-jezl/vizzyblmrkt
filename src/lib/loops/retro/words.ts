import { REGION_CONFIGS } from "@/lib/tenant/region";
import type { Region } from "@/lib/types/tenant";
import { LOOP_RULES } from "../registry";
import { RETRO_LIMITS } from "./types";

/**
 * The weekly retro's words (learning loops step 6): no model call, so every line is a template
 * filled from rows already kept, tested against NO_DASHES and AI_TELLS
 * (src/lib/content/writingRules.ts). This part holds the pieces the readers' lines are built from
 * (group 2 of the plan); the card, task and Read line words come with the pick (group 3).
 *
 * The one floor: a count of organisations across brands under LOOP_RULES.cellOrgs reads "fewer
 * than 10", here, once, so nothing the retro stores or shows holds a smaller count. The home
 * organisation's own counts (its Work, its delivery line, its repo) stay numbers.
 *
 * Pure, with no server imports, so screens can use it.
 */

export const FEWER_THAN_10 = "fewer than 10";

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A count of organisations across brands, floored: "14 organisations", or "fewer than 10 organisations". */
export function orgsWords(n: number): string {
  return n >= LOOP_RULES.cellOrgs ? plural(n, "organisation", "organisations") : `${FEWER_THAN_10} organisations`;
}

/** A count of organisations across brands as a bare number, floored: "14", or "fewer than 10". */
export function orgsCount(n: number): string {
  return n >= LOOP_RULES.cellOrgs ? String(n) : FEWER_THAN_10;
}

/** "a", "a and b", "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Task or pull request numbers: "#512, #517 and #520". */
export const refsWords = (refs: readonly number[]): string => listWords(refs.map((r) => `#${r}`));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "6 May", from an instant or a YYYY-MM-DD day, in UTC; "" for neither. */
export function dayWords(at: string): string {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T00:00:00.000Z` : at);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** A region as people read it: "Europe". */
export const regionWords = (region: Region): string => REGION_CONFIGS[region].displayName;

/** A name from outside (a check's), quoted, since it is data. */
export const quoted = (name: string): string => `"${name}"`;

/** A share as a whole percent, rounded down so "under 95%" is never shown as 95%. */
export const percentWords = (share: number): string => `${Math.floor(Math.max(0, Math.min(1, share)) * 100)}%`;

/**
 * A line's words within RETRO_LIMITS.words, one line: a longer one is cut at the last space that
 * leaves room for "…". Templates are built to fit; this only guards the data they quote.
 */
export function fitLine(words: string, max: number = RETRO_LIMITS.words): string {
  const one = words.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
  if (one.length <= max) return one;
  // Whole characters only, so an emoji is never split.
  let room = "";
  for (const ch of one) {
    if (room.length + ch.length > max - 1) break;
    room += ch;
  }
  const space = room.lastIndexOf(" ");
  return `${(space > max / 2 ? room.slice(0, space) : room).trimEnd()}…`;
}
