import { z } from "zod";
import { CONSENT_WHY } from "@/lib/ontology/consent";

/**
 * Signup (a waitlist member). Lives in the root-level `signups` collection,
 * partitioned by `tenantId` (and `campaignId`). Fuses identity, fraud/state
 * flags, referral mechanics, the sortable queue `score`, and open-ended
 * developer/answers payloads into one cost-effective serverless document.
 */
export const SignupStatus = z.enum([
  "verified_active",
  "unverified",
  "offboarded",
  "deleted",
]);
export type SignupStatus = z.infer<typeof SignupStatus>;

/** The 5 standard UTM parameters captured at signup, for marketing attribution. */
export const UtmSchema = z.object({
  source: z.string().optional(),
  medium: z.string().optional(),
  campaign: z.string().optional(),
  content: z.string().optional(),
  term: z.string().optional(),
});
export type Utm = z.infer<typeof UtmSchema>;

/**
 * A user's answer to a configured campaign question. A question that takes several answers has a row
 * for each. Ours, never the visitor's: `question_id` once the question has one, and what a price
 * answer came to, in whole minor units, so a label is never read back as money.
 */
export const AnswerSchema = z.object({
  question_value: z.string(),
  optional: z.boolean(),
  answer_value: z.string(),
  question_id: z.string().optional(),
  amount: z.number().int().optional(),
  currency: z.string().optional(),
});
export type Answer = z.infer<typeof AnswerSchema>;

/** One turn of the post-signup AI voice conversation transcript. */
export const ConversationTurnSchema = z.object({
  role: z.enum(["user", "model"]),
  text: z.string(),
});
export type ConversationTurn = z.infer<typeof ConversationTurnSchema>;

/**
 * Captured "golden data" from a completed Gemini Live voice conversation: the
 * full transcript (built from input/output audio transcriptions).
 * `bonusApplied` guards the one-time leaderboard boost so a re-submitted
 * completion can't double-credit. The complete route replaces it whole. A
 * `summary` the browser once could send is no longer taken, and one stored
 * before is never read.
 */
/**
 * Where AI's reading of a chat stands: tried and to be tried again (`pending`), done, or given up
 * after its tries (`failed`, VOICE_INSIGHT_TRIES in src/lib/voiceInsights/read.ts).
 */
export const VoiceInsightStateSchema = z.enum(["pending", "done", "failed"]);
export type VoiceInsightState = z.infer<typeof VoiceInsightStateSchema>;

/**
 * AI's reading of a voice chat (VOICE_INSIGHTS_ENABLED, ADR-0032): a summary of at most 280
 * characters and the launch's probe topics that came up, each resting on the person's own words,
 * scrubbed of their name and address. Kept on the sign-up, so it is erased and exported with it.
 * Shown to admins only, as the transcript is.
 */
export const VoiceInsightSchema = z.object({
  summary: z.string().max(280),
  topics: z.array(z.string().max(200)).max(5),
  model: z.string().max(80),
  promptVersion: z.number().int().min(0),
  at: z.string(), // ISO 8601
  state: VoiceInsightStateSchema,
  tries: z.number().int().min(0),
});
export type VoiceInsight = z.infer<typeof VoiceInsightSchema>;

export const AiConversationDataSchema = z.object({
  completed: z.boolean(),
  transcript: z.array(ConversationTurnSchema).max(200),
  capturedAt: z.string(), // ISO 8601
  bonusApplied: z.boolean(),
  /**
   * The notice the widget showed before the chat ("v1"), kept only while the launch read chats
   * with AI. A chat without it is never read by AI (decision 40).
   */
  notice: z.string().max(10).optional(),
  /** AI's reading of the chat, once there is one (or its tries, while it fails). */
  insight: VoiceInsightSchema.optional(),
});
export type AiConversationData = z.infer<typeof AiConversationDataSchema>;

export const SignupSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  campaignId: z.string(),

  // Core identity (nullable: requiredContactDetail decides what's mandatory)
  firstName: z.string().nullable().optional(),
  lastName: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),

  // Structural security & state
  verified: z.boolean(),
  captchaValid: z.boolean(),
  isSpam: z.boolean(),
  status: SignupStatus,

  // Referral mechanics
  amountReferred: z.number().int().min(0),
  referralToken: z.string(),
  referralLink: z.string(),
  referredBySignupToken: z.string().nullable().optional(),
  /** Double opt-in token; set while unverified, cleared on verification. */
  verificationToken: z.string().nullable().optional(),

  // Sortable queue score (higher = closer to front). See lib/waitlist/scoring.ts
  score: z.number().int(),

  // Offboarding history
  removedDate: z.string().nullable().optional(),
  removedPriority: z.number().int().nullable().optional(),
  /**
   * Why they left the waitlist: an admin's Offboard ("manual") or an invite into
   * the product ("invited", nav v2 phase 4). Absent on older offboards.
   */
  offboardReason: z.enum(["manual", "invited"]).nullable().optional(),
  /** The invite that took them off the waitlist (invites/{inviteId}). */
  inviteId: z.string().nullable().optional(),
  /**
   * Which journey engine emails this person (engine move D1). Stamped once, when
   * they're first enrolled; the other engine never enrols them. Absent = not yet
   * enrolled (people enrolled before D1 are recognised by their journey jobs).
   */
  journeyEngine: z.enum(["legacy", "lifecycle"]).nullable().optional(),

  /**
   * When this recipient unsubscribed from the brand's marketing email (ISO 8601).
   * Set from the footer's Unsubscribe / one-click List-Unsubscribe. Tenant-wide
   * suppression (the authoritative send-time block) lives in `email_suppressions`;
   * this stamp mirrors it onto the signup for the CRM/analytics view.
   */
  unsubscribedAt: z.string().nullable().optional(),

  /**
   * How they joined: YouGrow's page or widget ("form"), or the brand's own site
   * through the launch's site key ("site", LAUNCH_SITE_SIGNUPS_ENABLED). Set by the
   * server only; absent = "form".
   */
  joinedVia: z.enum(["form", "site"]).nullable().optional(),
  /** Where on the brand's site they signed up, as its server said (site sign-ups only). */
  siteSource: z.string().max(200).nullable().optional(),
  /**
   * The page they signed up on, for a sign-up from the waitlist parts on a brand's own page
   * (SITES_PAGE_KEYS_ENABLED): scheme, host, port and path, never its query. Set by the server only,
   * and only for a page on one of the brand's verified domains. Their confirm link lands back on it.
   */
  pageUrl: z.string().max(2000).nullable().optional(),
  /** When the last confirmation email went (site sign-ups: at most one a day). */
  confirmationSentAt: z.string().nullable().optional(),
  /** When they confirmed again after unsubscribing, which lifted the unsubscribe. */
  resubscribedAt: z.string().nullable().optional(),
  /**
   * Why their confirmation email didn't go (CONSENT_CHECK_ENABLED): their address reported spam
   * or hard bounced. The answer to the form is the same as anyone's.
   */
  confirmationSkip: z.enum(CONSENT_WHY).nullable().optional(),
  /**
   * What they agree to (CONSENT_WORDING_ENABLED, piece F3), as version ids, never the words: the
   * version of the words their form showed (`consentTextVersion`), the offers box's when they ticked
   * it (`consentOffersVersion`), and for a sign-up from the brand's own form the version that form
   * named, as sent (`consentFormVersion`). Kept until they confirm, which records them.
   */
  consentTextVersion: z.string().max(40).nullable().optional(),
  consentOffersVersion: z.string().max(40).nullable().optional(),
  consentFormVersion: z.string().max(40).nullable().optional(),

  // Arbitrary developer payload + form answers
  metadata: z.record(z.string(), z.unknown()).optional(),
  answers: z.array(AnswerSchema).optional(),

  // Post-signup AI voice conversation: the captured transcript + the
  // referral-equivalent boost folded into ranking. Both optional so existing
  // signups read cleanly; see lib/waitlist/rank.ts for how the bonus is applied.
  aiConversation: AiConversationDataSchema.optional(),
  engagementBonus: z.number().int().min(0).optional(),
  /**
   * The voice chat tokens this sign-up was given (at most VOICE_TOKENS_PER_SIGNUP), counted by
   * the token route in a transaction. Kept apart from `aiConversation`, which the complete route
   * replaces whole. Erased and exported with the sign-up.
   */
  voiceTokens: z
    .object({
      minted: z.number().int().min(0),
      lastAt: z.string(), // ISO 8601
      /** The notice the widget showed with the latest token, while the launch read chats with AI (ADR-0032). */
      notice: z.string().max(10).optional(),
    })
    .optional(),
  /**
   * A saved voice chat waits for AI's reading (VOICE_INSIGHTS_ENABLED): set by the complete route
   * only when the switch, the brand's grant, the launch's opt in and the notice are all there, and
   * taken off once the reading is done or given up. The tick finds these by equality.
   */
  voiceInsightDue: z.boolean().optional(),

  /**
   * Admin "Move up" boost — a manual, additive queue-position bump set from the
   * Signups dashboard. Folded into `effectiveReferralWeight` (queue ranking only,
   * NOT the public referral leaderboard, which stays honest on amountReferred).
   * Monotonic: the move-up action only ever increases it, never moves a user down.
   */
  manualBoost: z.number().int().min(0).optional(),

  // Marketing attribution captured at signup.
  utm: UtmSchema.optional(),
  referrerUrl: z.string().nullable().optional(),

  /**
   * Content language resolved for this visitor at signup time (BCP-47 base code,
   * e.g. "fr"). Lets transactional + lifecycle emails render in the language they
   * signed up in. Optional so existing signups read cleanly; absent ⇒ the launch
   * default. CONTENT LANGUAGE ONLY — independent of the tenant's data-residency.
   */
  locale: z.string().nullable().optional(),

  createdAt: z.string(),
});

export type Signup = z.infer<typeof SignupSchema>;
