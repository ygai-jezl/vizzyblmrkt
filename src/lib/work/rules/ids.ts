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

export function workRuleId(tenantId: string, words: string): string {
  const digest = createHash("sha256").update(`rule:${tenantId}:${sameWords(words)}`).digest();
  let out = "wr_";
  for (let i = 0; i < 20; i++) out += BASE32[digest[i]! & 31];
  return out;
}

export const isWorkRuleId = (v: unknown): v is string => typeof v === "string" && WORK_RULE_ID.test(v);
