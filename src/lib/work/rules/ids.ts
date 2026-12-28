import { createHash } from "node:crypto";
import { WORK_RULE_ID } from "./types";

/**
 * A rule's id, worked out from its brand and its words, so the same rule offered twice is one rule
 * and a dropped one stays dropped. It is made from the words the rule was offered in and never
 * changes, so a rule a person edited is still found by the words an agent would offer again.
 * Server only (node:crypto); the screens read ids as they are.
 */

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** The words as two rules are compared: capitals, spacing, quotes around them and a closing stop don't make another rule. */
export function sameWords(words: string): string {
  return words
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .replace(/^[\s"'`]+|[\s"'`.,;:!]+$/g, "");
}

/** Words that turn a rule round. */
const NOT = /^(?:not|no|never|without|avoid|stop|cannot|(?:do|does|must|should|need)n['’]?t|can['’]?t|instead|unless|except)$/u;
/** Words whose sides can't be swapped: "tabs, not spaces", "plan before you build". */
const SIDES = /^(?:not|before|after|until|then|than|over|instead|without|unless|from|into)$/u;
/** Words that say nothing on their own. */
const SMALL = new Set(["a", "an", "the", "this", "that", "your", "our"]);
/** The share of the longer rule's words the shorter one holds, to be the same rule. */
const CLOSE = 0.75;

/**
 * Whether two rules are the same but for their order and a few words added: a rule a person dropped
 * is not suggested again that way. One word changed for another makes another rule ("before you
 * push", "before you merge"), and so does one that turns it round ("never"). Rules that mean the
 * same in other words are the model's to tell. Where the order says what comes first, or which of
 * two to use, it has to be the same.
 */
export function closeWords(a: string, b: string): boolean {
  const read = (t: string) => new Set((sameWords(t).match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu) ?? []).filter((w) => !SMALL.has(w)));
  const [short, long] = [read(a), read(b)].sort((x, y) => x.size - y.size) as [Set<string>, Set<string>];
  if (!short.size || short.size / long.size < CLOSE || [...short].some((w) => !long.has(w))) return false;
  if ([...long].some((w) => !short.has(w) && NOT.test(w))) return false;
  if (![...short].some((w) => SIDES.test(w))) return true;
  const inLong = [...long].filter((w) => short.has(w));
  return [...short].every((w, i) => w === inLong[i]);
}

export function workRuleId(tenantId: string, words: string): string {
  const digest = createHash("sha256").update(`rule:${tenantId}:${sameWords(words)}`).digest();
  let out = "wr_";
  for (let i = 0; i < 20; i++) out += BASE32[digest[i]! & 31];
  return out;
}

export const isWorkRuleId = (v: unknown): v is string => typeof v === "string" && WORK_RULE_ID.test(v);
