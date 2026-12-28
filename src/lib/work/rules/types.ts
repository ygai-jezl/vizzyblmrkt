import { z } from "zod";
import { WORK_SESSION_ID } from "../sessions/types";
import { WORK_KEY_ID } from "../types";

/**
 * Rules for your coding agents (Work task 68, WORK_RULES_ENABLED): short rules a brand's team wants
 * every coding agent on its Work keys to follow. One document a rule in `work_rules`
 * (src/lib/tenant/workRules.ts), in the brand's region: its words, its state, what offered it, the
 * ids of the chats behind it and who kept it. Never a quote from a chat, and nothing here is an OK
 * to do anything: a rule adds to Work's steps and a repo's own guide, and lifts no limit in either.
 *
 * `seen`, `again`, `repo` and the state `in_repo` come from the learner that reads recorded chats
 * (WORK_SESSION_LEARNING_ENABLED, src/lib/loops/learners/sessionRules.ts), and so do the `sessions`
 * of a rule it found. Pure, so the browser can use it.
 */

export const RULE_LIMITS = {
  /** A rule is one line of at most this many characters. */
  chars: 200,
  /** Rules a brand keeps at once, so an agent can read them all. */
  kept: 20,
  /** Rules waiting for a person at once. */
  waiting: 20,
  /** The chats the learner reads at once, so the most named behind one rule. */
  sessions: 24,
  /** The days of chats the learner reads, and how long a rule is kept before it may move into the repo. */
  days: 28,
  /** What the rules may take of a recorded chat's first lines. */
  firstLinesChars: 1400,
} as const;

/** A rule's id: `wr_` and 20 base32 characters, worked out from its brand and the words it was offered in (./ids.ts). */
export const WORK_RULE_ID = /^wr_[a-z2-7]{20}$/;

/**
 * suggested: waits for a person, and no agent reads it. kept: every agent on the brand's Work keys
 * reads it. dropped: a person said no, and it is never suggested again. in_repo: it moved into the
 * repo's own guide, so Work stops sending it.
 */
export const RULE_STATES = ["suggested", "kept", "dropped", "in_repo"] as const;
export type RuleState = (typeof RULE_STATES)[number];

const At = z.string().datetime();
const ByPerson = z.object({ by: z.string().min(1).max(128), at: At });

/** One line of 1 to 200 characters, as people and agents write it. */
export const RuleWordsSchema = z
  .string()
  .trim()
  .min(1)
  .max(RULE_LIMITS.chars)
  .regex(/^[^\p{Cc}\u2028\u2029]*$/u, "one line");

export const WorkRuleSchema = z.object({
  id: z.string().regex(WORK_RULE_ID),
  tenantId: z.string().min(1),
  words: RuleWordsSchema,
  /** It would let agents act without asking (./check.ts), so keeping it asks once more. */
  acts: z.boolean(),
  /** What offered it said so itself, whatever the code read in the words. */
  saidActs: z.boolean().default(false),
  state: z.enum(RULE_STATES),
  /** What offered it: a coding agent through suggest_rule, or the learner. */
  from: z.enum(["agent", "learner"]),
  /** The Work key it was offered through. */
  keyId: z.string().regex(WORK_KEY_ID).nullable().default(null),
  /** The recorded chats behind it, by id. */
  sessions: z.array(z.string().regex(WORK_SESSION_ID)).max(RULE_LIMITS.sessions).default([]),
  /** The learner's count: said in `chats` of the `of` it read, by `people` people. */
  seen: z.object({ chats: z.number().int().min(0), of: z.number().int().min(0), people: z.number().int().min(0) }).nullable().default(null),
  /**
   * How often a kept rule was said again, by the learner's newest count: in `chats` of the `of` chats
   * it read that began after the rule was kept in the words it has now. `whole`: those are every such
   * chat with a summary, not only the newest. `at`: when it was counted. `clear`: since when every
   * count has read on from the last one and found nobody saying it. New words start the count again.
   */
  again: z.object({ chats: z.number().int().min(0), of: z.number().int().min(0), whole: z.boolean(), at: At, clear: At }).nullable().default(null),
  offeredAt: At,
  /** Who changed the words last, and when. */
  edited: ByPerson.nullable().default(null),
  /** Who kept it and when. It stays when the rule is dropped, so Undo knows what to put back. */
  kept: ByPerson.nullable().default(null),
  dropped: ByPerson.nullable().default(null),
  repo: ByPerson.nullable().default(null),
  updatedAt: At,
});
export type WorkRule = z.infer<typeof WorkRuleSchema>;
