import { z } from "zod";

/**
 * What the card on Work's Log sends to change one rule (POST /api/admin/work/rules/[id]): what the
 * person pressed, and the rule as their page showed it (`rev`), so a stale tab never undoes someone
 * else's change. `confirm` is sent only from the confirm that says what agents would stop asking about.
 */
const rev = z.string().datetime();
const confirm = z.boolean().default(false);

export const RuleChangeBodySchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("keep"), rev, confirm }).strict(),
  z.object({ op: z.literal("edit"), rev, confirm, words: z.string().max(2_000) }).strict(),
  z.object({ op: z.literal("drop"), rev }).strict(),
  z.object({ op: z.literal("in_repo"), rev }).strict(),
  z.object({ op: z.literal("undo"), rev }).strict(),
]);
export type RuleChangeBody = z.input<typeof RuleChangeBodySchema>;

/** Pause or resume learning rules from recorded chats (POST /api/admin/work/rules/learning). */
export const RulesLearningBodySchema = z.object({ op: z.enum(["pause", "resume"]) }).strict();
export type RulesLearningBody = z.infer<typeof RulesLearningBodySchema>;
