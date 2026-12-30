import { z } from "zod";
import { MadeSchema } from "./loopStamp";
import { FollowedSkillsSchema, RAISE_INTRO_KEEP } from "./contact";

/**
 * A message the team sent one person themselves, recorded with I sent it on their page
 * (RAISE_MESSAGE_HISTORY_ENABLED, src/lib/raise/said/messages.ts). One document per message in the
 * brand's region (`person_messages`), beside the person. Their oldest is called their first message,
 * and the rest follow-ups, only when their contact's `raiseMessages` says nothing went before it;
 * worked out when read, with a join of two records making that whole only when both were
 * (movePersonMessages in src/lib/tenant/personMessages.ts). YouGrow never sends one.
 *
 * Words are optional: I sent it with no draft keeps that a message went, how and with which deck.
 * With words, `offered` holds the words YouGrow offered for them (Vizzy's, or the short plain start),
 * so the changes the team made can be learned from later (raise_write in src/lib/loops/registry.ts),
 * and `made` the offered draft's loop stamp (kept only with LOOPS_ENABLED). Ids only for the deck
 * and the team member.
 */

/** Message ids: `pm_` and 20 letters or digits; one moved from a contact's kept intros starts `pm_l`. */
export const PERSON_MESSAGE_ID = /^pm_[a-z0-9]{1,40}$/;

/** The most of a person's messages one read takes; their page shows them all up to it. */
export const PERSON_MESSAGES_READ = 500;

export const PersonMessageSchema = z.object({
  id: z.string().regex(PERSON_MESSAGE_ID),
  tenantId: z.string(),
  /** The person (`ct_`). */
  personId: z.string(),
  /** Sent by the team. Replies are not kept. */
  direction: z.literal("out"),
  /** How it went: by email or on LinkedIn; null when I sent it didn't say. */
  channel: z.enum(["email", "linkedin"]).nullable(),
  /** The words sent: empty when none were kept. */
  subject: z.string().max(RAISE_INTRO_KEEP.subject),
  body: z.string().max(RAISE_INTRO_KEEP.body),
  privacyLine: z.string().max(RAISE_INTRO_KEEP.privacyLine).nullable(),
  /** The words YouGrow offered for it; null when none were, or no words were kept. */
  offered: z.object({ subject: z.string().max(RAISE_INTRO_KEEP.subject), body: z.string().max(RAISE_INTRO_KEEP.body) }).nullable(),
  /** The words offered were Vizzy's own, not the short plain start. */
  drafted: z.boolean(),
  /** The words sent differ from the words offered: null when no words were kept, true when none were offered. */
  edited: z.boolean().nullable(),
  /** The deck version that went with it, if any. */
  docId: z.string().nullable(),
  n: z.number().int().min(1).nullable(),
  /** True: sent to whoever Route in named, asking them for an intro, so it never reached this person. Absent on one kept before this was, when nothing says. */
  toIntroducer: z.boolean().optional().catch(undefined),
  /** Its draft was a follow-up (RAISE_FOLLOWUP_DRAFTS_ENABLED), so intro learning never learns from it; absent on an intro, and with no draft. */
  followUp: z.literal(true).optional().catch(undefined),
  /** The offered draft's loop stamp (LOOPS_ENABLED), so the send counts against what made it. */
  made: MadeSchema.optional().catch(undefined),
  /** The brand's skills its draft followed, and in what version (BRAND_SKILLS_WRITERS_ENABLED); absent when it followed none. */
  skills: FollowedSkillsSchema,
  /** Where it was recorded: I sent it on the Intro panel. */
  source: z.literal("i_sent_it"),
  at: z.string(),
  /** The team member's user id. */
  by: z.string().nullable(),
});
export type PersonMessage = z.infer<typeof PersonMessageSchema>;
