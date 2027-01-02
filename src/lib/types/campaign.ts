import { z } from "zod";
import { ProfileRun } from "./businessProfile";
import { EVENT_NAME_RE } from "./productConnection";

/**
 * Campaign (a single waitlist). Lives in the root-level `campaigns` collection,
 * partitioned by `tenantId`. Holds branding, the question builder, widget rules,
 * and gamification physics.
 */
export const RequiredContactDetail = z.enum(["EMAIL", "PHONE", "BOTH", "EITHER"]);
export type RequiredContactDetail = z.infer<typeof RequiredContactDetail>;

/**
 * AI Strategy & Context enums. These are NOT cosmetic labels — each value is a
 * distinct system behaviour the background agents key off, so the moment a
 * founder picks one the analytics/optimisation engines recalibrate:
 *
 *  - `CampaignGoalType` selects the GTM playbook (gamified waitlist vs. lead
 *    routing vs. cohort waves vs. open GA vs. event countdown). It drives which
 *    success metric Performance Analytics (Agent 5) optimises and how the
 *    Journey Canvas sequences messages.
 *  - `BrandToneType` is the foundational system-prompt constraint for the
 *    Creative Director / Copywriter (Agent 3); ENTERPRISE_TRUST additionally
 *    raises the Model-Armor / QA-gate brand-safety filter to its strictest tier.
 *  - `TargetAudienceType` seeds the CRM segment / enrichment filter used to
 *    flag and route inbound leads.
 */
export const CampaignGoalType = z.enum([
  "PRE_LAUNCH_WAITLIST", // Viral growth: gamification, referrals, viral coefficient
  "ENTERPRISE_LEAD_GEN", // High-touch: reverse-IP enrichment + AE routing, skip waitlist delays
  "COHORT_WAVE_RELEASE", // Graduate top-N off the leaderboard into Active in batched invite waves
  "GENERAL_AVAILABILITY", // Open signups: classic conversion-funnel tracking + ad-copy optimisation
  "EVENT_REGISTRATION", // Time-decay countdown sequences toward a fixed calendar date
]);
export type CampaignGoalType = z.infer<typeof CampaignGoalType>;

export const TargetAudienceType = z.enum([
  "DEVELOPERS_TECHNICAL_FOUNDERS",
  "ENTERPRISE_DECISION_MAKERS",
  "STARTUPS_INDIE_HACKERS",
  "PRODUCT_GROWTH_TEAMS",
  "GENERAL_CONSUMERS",
]);
export type TargetAudienceType = z.infer<typeof TargetAudienceType>;

export const BrandToneType = z.enum([
  "TECHNICAL_PEER", // Zero fluff, high technical depth, markdown/code-friendly syntax
  "BOLD_CHALLENGER", // Punchy, confident, witty, high conversational energy
  "ENTERPRISE_TRUST", // Formal, security/compliance-led; pairs with the strictest QA gate
  "PRODUCT_LED_CASUAL", // Warm, empathetic, frictionless-onboarding focus
  "FOMO_EXCLUSIVE", // Scarcity/urgency optimised around waitlist rank & exclusivity
]);
export type BrandToneType = z.infer<typeof BrandToneType>;

/** The most a question keeps of each, and the longest list of prices or choices people see at once. */
export const QUESTION_LIMITS = { was: 10, prices: 10, several: 20, amount: 10_000_000_000 } as const;

/**
 * The ways to answer that came after a question could only take words or one choice
 * (IDEA_SIGNALS_ENABLED, Work task 87). Absent: their own words with no `answer_value`, else pick one.
 */
export const QuestionAsk = z.enum(["several", "price"]);
export type QuestionAsk = z.infer<typeof QuestionAsk>;

/**
 * A configured survey question. `answer_value: null` => render a free-text input. A price holds its
 * labels there too ("£12"), so a page that knows nothing of prices still asks it as a choice. Find a
 * question's answers through src/lib/waitlist/questions.ts, never by comparing its words.
 */
export const QuestionSchema = z.object({
  question_value: z.string(),
  optional: z.boolean(),
  answer_value: z.array(z.string()).nullable(),
  /** Never changes, so its words can. Absent on a question nobody has saved since ids came in. */
  id: z.string().optional(),
  ask: QuestionAsk.optional(),
  /** A price's currency (ISO 4217), and its amounts in whole minor units, in the order of `answer_value`. */
  currency: z.string().optional(),
  amounts: z.array(z.number().int()).optional(),
  /** What it used to say, oldest first. For the team only: an answer given to those words still counts. */
  was: z.array(z.string()).max(QUESTION_LIMITS.was).optional(),
});
export type Question = z.infer<typeof QuestionSchema>;

export const ConfigurationStyleSchema = z.object({
  widgetBackgroundColor: z.string().optional(),
  widgetButtonColor: z.string().optional(),
  widgetFontColor: z.string().optional(),
  statusDescription: z.string().optional(),
  // Label for the primary "join" CTA on the hosted/embed full form; defaults to
  // "Join the waitlist" when unset. The compact mini/docked variants keep "Join".
  joinButtonLabel: z.string().optional(),
  // Shape of the primary "join" CTA: "rounded" (default ~6px corners) or "pill"
  // (fully rounded). Applies to the full + mini forms; the docked variant stays a
  // pill regardless (it's docked inside a pill-shaped input).
  joinButtonShape: z.enum(["rounded", "pill"]).optional(),
  // Founder-controlled header text sizing. `waitlistNameSize` scales the Waitlist
  // Name (<h1>); `signupCountSize` scales the "Join N others" count line. Each
  // maps to a per-surface Tailwind class (see lib/widget/textSize); unset ⇒ "md",
  // which reproduces the original hardcoded sizes.
  waitlistNameSize: z.enum(["sm", "md", "lg"]).optional(),
  signupCountSize: z.enum(["sm", "md", "lg"]).optional(),
  socialLinks: z.record(z.string(), z.string()).optional(),
  // Post-signup viral sharing. `shareMessage` is a {{token}} template (same
  // vocabulary as the email merge vars); `enabledSharePlatforms` lists the
  // platform ids whose share buttons appear on the success screen. Kept loose
  // here (any string) — the admin settings schema tightens both (see
  // lib/admin/campaignSettings.ts). Distinct from the legacy `twitterMessage`.
  shareMessage: z.string().optional(),
  enabledSharePlatforms: z.array(z.string()).optional(),
  // Whether the embeds keep the colours above once the idea's page is live
  // (SITES_FORM_FOLLOWS_PAGE_ENABLED): unset means yes for an idea whose colours
  // a person changed, else they take the page's look (lib/sites/formLook).
  embedOwnColours: z.boolean().optional(),
});
export type ConfigurationStyle = z.infer<typeof ConfigurationStyleSchema>;

/** The target count an idea is made with, before anyone types one. */
export const STARTING_TARGET = 10_000;

/**
 * AI Strategy & Context — the GTM strategy + brand-voice constraints the
 * background agents read. Stored as a single nested object on the campaign
 * (alongside `configurationStyleJson`), so the strategy knobs travel together
 * and add no extra top-level surface.
 */
export const StrategySchema = z.object({
  campaignGoal: CampaignGoalType,
  // Every idea is made with STARTING_TARGET here: that one is nobody's answer.
  targetCount: z.number().int().min(0).max(1_000_000_000),
  // Absent until a person picks one: our AI then uses the brand's own words (lib/ideas/audience).
  // Read both through `strategyPicks`, never straight from the stored doc.
  targetAudience: TargetAudienceType.optional(),
  brandTone: BrandToneType.optional(),
  /** Which of the two above a person picked. Written by the settings editor with every pick. */
  chosen: z.array(z.enum(["audience", "tone"])).max(2).optional(),
  customToneInstructions: z.string().optional(),
  // Multilingual content config. `defaultLocale` is the base content language the
  // agents author in when nothing else resolves; `supportedLocales` is the
  // admin-defined set a visitor can be resolved into (Phase 5). BCP-47 base codes
  // (e.g. "fr"). OPTIONAL + loose (any string) on the stored shape so legacy docs
  // parse; the settings editor (src/lib/admin/campaignSettings.ts) validates them
  // against SUPPORTED_LOCALES, and resolveCampaignLocale normalises at read time.
  // CONTENT LANGUAGE ONLY — never coupled to the tenant's immutable `region`.
  defaultLocale: z.string().optional(),
  supportedLocales: z.array(z.string()).optional(),
});
export type Strategy = z.infer<typeof StrategySchema>;

type StrategyPicks = Pick<Strategy, "targetAudience" | "brandTone" | "chosen">;

/**
 * Every idea used to be saved with these two, picked by nobody, and those ideas still hold them.
 * So a stored one counts as a pick only when `chosen` names it.
 */
const PICKED_BY_NOBODY = {
  audience: "DEVELOPERS_TECHNICAL_FOUNDERS",
  tone: "TECHNICAL_PEER",
} as const;

/**
 * The audience and tone a person picked for an idea, leaving out what nobody picked. The one way
 * to read them, and the shape the settings editor stores. Pure.
 */
export function strategyPicks(stored: StrategyPicks | null | undefined): StrategyPicks {
  const audience = stored?.targetAudience;
  const tone = stored?.brandTone;
  const out: StrategyPicks = {};
  const chosen: NonNullable<StrategyPicks["chosen"]> = [];
  if (audience && (audience !== PICKED_BY_NOBODY.audience || stored?.chosen?.includes("audience"))) {
    out.targetAudience = audience;
    chosen.push("audience");
  }
  if (tone && (tone !== PICKED_BY_NOBODY.tone || stored?.chosen?.includes("tone"))) {
    out.brandTone = tone;
    chosen.push("tone");
  }
  if (chosen.length) out.chosen = chosen;
  return out;
}

/**
 * Conversation modality. Voice-only today (the Gemini Live API real-time audio
 * session); declared as an enum so a future TEXT mode can be added without a
 * schema migration.
 */
export const AiConversationModality = z.enum(["VOICE"]);
export type AiConversationModality = z.infer<typeof AiConversationModality>;

/**
 * Post-signup AI conversation — the optional, per-launch Gemini Live voice chat
 * that quizzes a fresh signup on *why* they want the product (capturing "golden
 * data") and, on completion, boosts their waitlist queue position. Stored as a
 * single nested object alongside `strategy`/`configurationStyleJson`; OPTIONAL on
 * the stored shape so legacy campaigns read cleanly (`toCampaignSettings`
 * backfills defaults). The system prompt the model actually runs is built
 * server-side from `strategy` + these fields and never reaches the browser.
 */
export const AiConversationSchema = z.object({
  enabled: z.boolean(),
  // CTA framing shown on the public page ("Boost your spot — talk to us for 60s").
  introLine: z.string().max(280).optional(),
  // What the AI should try to learn — seeds the server-side system instruction.
  conversationGoal: z.string().max(1000).optional(),
  // Topics the AI gently probes, one at a time.
  probeTopics: z.array(z.string().max(200)).max(10).optional(),
  // Referral-equivalent boost applied to the signup's queue rank on completion.
  leaderboardBonus: z.number().int().min(0).max(1000),
  /**
   * Read voice chats with AI (VOICE_INSIGHTS_ENABLED, ADR-0032): off unless an admin ticks it.
   * While on, the widget tells people that the brand keeps the chat and AI reads it, and AI sums
   * up only the chats saved under that notice.
   */
  readWithAi: z.boolean().optional(),
});
export type AiConversation = z.infer<typeof AiConversationSchema>;

/**
 * Offboarding lifecycle email — sent automatically when an admin offboards a
 * signup. Default OFF so no surprise sends.
 * `subject`/`body` support merge tokens ({{first_name}}, {{waitlist_name}}, …);
 * blank falls back to default copy (see src/lib/email/templates.ts). OPTIONAL on
 * the stored shape so legacy campaigns read cleanly.
 */
export const OffboardingEmailSchema = z.object({
  enabled: z.boolean(),
  subject: z.string().optional(),
  body: z.string().optional(),
});
export type OffboardingEmail = z.infer<typeof OffboardingEmailSchema>;

/**
 * Where the test behind a launch stands (LAUNCH_IDEAS_ENABLED), in order. Separate from
 * `archivedAt`: a parked or killed idea keeps its waitlist open until an admin closes it.
 */
export const IDEA_STATUSES = ["exploring", "testing", "validated", "launched", "parked", "killed"] as const;
export const IdeaStatusSchema = z.enum(IDEA_STATUSES);
export type IdeaStatus = z.infer<typeof IdeaStatusSchema>;

/** The longest hypothesis and outcome, in characters. */
export const IDEA_LIMITS = { hypothesis: 500, outcome: 2000 } as const;

/** How long the words of a count typed by hand may be, how big it may be, and how many an idea keeps. */
export const COUNT_LIMITS = { what: 60, of: 40, n: 1_000_000, max: 50 } as const;

/** How long each line of an idea's offer may be, in characters, and how many of each list it keeps. */
export const OFFER_LIMITS = {
  /** The same as the sentence a founder types as they join (MAKING_MAX, src/lib/signupLinks/types.ts). */
  what: 240,
  audience: 200,
  price: 80,
  yesWords: 80,
  yesCount: 1_000_000,
  steps: 4,
  stepLabel: 40,
  claims: 20,
  claimWord: 60,
  claimProof: 300,
} as const;

/**
 * What a step counts (IDEA_SIGNALS_ENABLED, Work task 87), always something YouGrow can count itself:
 * people invited into the app who signed up or became active, or people who did something the brand's
 * own shop or app tells us about (`connectionId` is a `pcn_` id), once or more, or twice or more.
 */
export const StepCountsSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("app"), stage: z.enum(["signedUp", "activated"]) }).strict(),
  z
    .object({ kind: z.literal("event"), connectionId: z.string().min(1).max(64), event: z.string().max(80).regex(EVENT_NAME_RE), times: z.union([z.literal(1), z.literal(2)]) })
    .strict(),
]);
export type StepCounts = z.infer<typeof StepCountsSchema>;

/** One step after the waitlist, in the founder's own words: "Ordered". Its id never changes. */
export const OfferStepSchema = z.object({
  id: z.string(),
  label: z.string().max(OFFER_LIMITS.stepLabel),
  /** Absent until somebody picks. Read it through `countsOf` (src/lib/ideas/stepCounts.ts). */
  counts: StepCountsSchema.optional(),
});
export type OfferStep = z.infer<typeof OfferStepSchema>;

/** A word in the idea that needs proof, such as organic, and what proves it. No proof: nothing we write says it. */
export const OfferClaimSchema = z.object({
  word: z.string().max(OFFER_LIMITS.claimWord),
  proof: z.string().max(OFFER_LIMITS.claimProof).nullable(),
  /** Who answered (a user id, never an address), and when. */
  by: z.string().nullable(),
  at: z.string(),
});
export type OfferClaim = z.infer<typeof OfferClaimSchema>;

/**
 * What an idea is (IDEA_OFFER_ENABLED, Work task 87): five lines in the founder's own words, for an
 * app, a box of dog biscuits or a festival alike. Every line is optional, null once cleared, and none
 * is a fixed choice: `run` picks the words the lines start with, and whether Home has an app to connect. Read it through `offerOf`
 * (src/lib/ideas/offer.ts), which knows whether the switch is on.
 */
export const IdeaOfferSchema = z.object({
  run: ProfileRun.nullable().optional(),
  what: z.string().max(OFFER_LIMITS.what).nullable().optional(),
  audience: z.string().max(OFFER_LIMITS.audience).nullable().optional(),
  /** As they said it: "£12 a box". */
  price: z.string().max(OFFER_LIMITS.price).nullable().optional(),
  /** What would make it a yes: 30 "people order a box". For the team only, never for the public. */
  yes: z
    .object({
      count: z.number().int().min(1).max(OFFER_LIMITS.yesCount),
      words: z.string().max(OFFER_LIMITS.yesWords),
      /** The step that is the yes, by its id. Absent, or gone since: the first one (`yesStepOf`). */
      step: z.string().optional(),
    })
    .nullable()
    .optional(),
  /** What we count after the waitlist, in order. For the team only, never for the public. */
  then: z.array(OfferStepSchema).max(OFFER_LIMITS.steps).nullable().optional(),
  claims: z.array(OfferClaimSchema).max(OFFER_LIMITS.claims).nullable().optional(),
  /**
   * The words, the idea's name among them, that were last looked at for claims (`wordsKey`,
   * src/lib/ideas/wordsKey.ts). Anything else there now, a new name too, is words nobody has looked at.
   */
  looked: z.string().max(2_000).nullable().optional(),
});
export type IdeaOffer = z.infer<typeof IdeaOfferSchema>;

/**
 * A count somebody typed in (IDEA_SIGNALS_ENABLED, Work task 87): "Saturday market: 14 boxes". It says
 * who typed it and when, and is never added to a step, a percentage or the brand's one number.
 */
export const IdeaCountSchema = z.object({
  id: z.string(),
  /** Where or what: "Saturday market". */
  what: z.string().max(COUNT_LIMITS.what),
  n: z.number().int().min(0).max(COUNT_LIMITS.n),
  /** Of what: "boxes". */
  of: z.string().max(COUNT_LIMITS.of),
  /** The day it happened, YYYY-MM-DD. */
  on: z.string(),
  /** When and by whom it was typed. */
  at: z.string(),
  by: z.string().nullable(),
});
export type IdeaCount = z.infer<typeof IdeaCountSchema>;

/**
 * A launch as an idea being tested (LAUNCH_IDEAS_ENABLED). Every part is optional, so an old
 * launch reads with no status (and shows no badge, never Exploring by default). A cleared field
 * is written as `null`, never left undefined (`ignoreUndefinedProperties` would drop the key and
 * the old value would stay). Who set the status and who handed it off are user ids, never an
 * address. Status and hand-off changes are also kept as record.field_changed events on
 * `idea:<campaignId>` (src/lib/ideas/service.ts).
 */
export const IdeaSchema = z.object({
  /** What the team expects to happen, and for whom. */
  hypothesis: z.string().max(IDEA_LIMITS.hypothesis).nullable().optional(),
  status: IdeaStatusSchema.optional(),
  /** When and by whom the status was last set. */
  statusAt: z.string().nullable().optional(),
  statusBy: z.string().nullable().optional(),
  /** What happened, and what the team learned. */
  outcome: z.string().max(IDEA_LIMITS.outcome).nullable().optional(),
  /** The connected product it was handed off to, once launched, with when and by whom. */
  productConnectionId: z.string().nullable().optional(),
  handedOffAt: z.string().nullable().optional(),
  handedOffBy: z.string().nullable().optional(),
  /** A newsletter or sign-up list, not an idea: no card, no badge, left out of comparisons. */
  justAList: z.boolean().optional(),
  /** What it is, who it's for, what it costs, what a yes is and what to count (IDEA_OFFER_ENABLED). */
  offer: IdeaOfferSchema.optional(),
  /** When one of those lines last changed. */
  offerAt: z.string().nullable().optional(),
  /** What somebody counted themselves, such as at a market (IDEA_SIGNALS_ENABLED). Written by src/lib/ideas/counts.ts. */
  counts: z.array(IdeaCountSchema).max(COUNT_LIMITS.max).optional(),
});
export type Idea = z.infer<typeof IdeaSchema>;

export const CampaignSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  waitlistName: z.string(),

  // Plain product/waitlist name used in COPY (email bodies, share message, voice
  // intro) via the {{waitlist_name}} token — see resolveProductName below.
  // Distinct from `waitlistName`, which is the widget's <h1> headline (often a
  // call-to-action like "Be the first to get access"). Blank/absent → fall back
  // to `waitlistName`. OPTIONAL so legacy campaigns read cleanly.
  productName: z.string().optional(),

  waitlistUrlLocation: z.string().nullable().optional(),

  // Gamification physics. `spotsToMoveUponReferral` is the founder's
  // admin-editable "spots skipped per referral" knob (integer, 0..1000).
  spotsToMoveUponReferral: z.number().int().min(0).max(1000),

  // Behaviour toggles
  usesFirstnameLastname: z.boolean(),
  usesLeaderboard: z.boolean(),
  usesSignupVerification: z.boolean(),
  hideCounts: z.boolean(),
  removeWidgetHeaders: z.boolean(),
  requiredContactDetail: RequiredContactDetail,

  // Form builder
  questions: z.array(QuestionSchema),

  // Marketing / notifications
  twitterMessage: z.string().optional(),
  sendEmailCongratulationsOnReferral: z.boolean(),

  // Per-launch email sender OVERRIDES (optional). When unset, the launch
  // inherits the tenant-level default sender (Account Settings → Domains). A
  // From address is only honoured if its domain is verified at the tenant level
  // (see src/lib/email/sender.ts). The editor UI for these is the launch's
  // Communication settings.
  emailFromName: z.string().optional(),
  emailFromAddress: z.string().optional(),
  emailReplyTo: z.string().optional(),

  // Offboarding lifecycle email (optional; default-off when absent).
  offboardingEmail: OffboardingEmailSchema.optional(),
  // Capped to match the admin-editable range (CampaignSettingsSchema) so the
  // stored shape can never exceed what the settings editor can round-trip.
  leaderboardLength: z.number().int().min(0).max(1000),

  // UI customization
  configurationStyleJson: ConfigurationStyleSchema,

  // AI Strategy & Context. OPTIONAL on the stored shape so campaigns created
  // before this field existed still read cleanly (reads are not re-parsed; see
  // TenantCollection.find/getById). The settings editor always writes it, and
  // `toCampaignSettings` backfills the goal, count and language for a doc that lacks it.
  strategy: StrategySchema.optional(),

  // Post-signup Gemini Live voice conversation. OPTIONAL on the stored shape for
  // the same backward-compatibility reason as `strategy` above.
  aiConversation: AiConversationSchema.optional(),

  // The idea behind the launch (LAUNCH_IDEAS_ENABLED): hypothesis, status, outcome and hand-off.
  // OPTIONAL so every launch made before it reads cleanly. Written only by src/lib/ideas/service.ts,
  // never by the settings editor (toCampaignSettings leaves it out).
  idea: IdeaSchema.optional(),
  // Just a list moved (LAUNCH_IDEAS_ENABLED): the people whose "in more than one launch" tag can
  // change are owed a sync. The lifecycle tick flags them a page at a time from `cursor`, then clears
  // this (src/lib/ideas/people.ts). `since` is when it moved, so a move meanwhile starts it over.
  peopleResync: z.object({ owed: z.literal(true), since: z.string(), cursor: z.string().nullable() }).nullable().optional(),
  // Investor updates (RAISE_UPDATES_ENABLED): the brand's updates list, made by Set up updates
  // (src/lib/raise/updates/list.ts). Written there only, never by the settings editor.
  raiseUpdates: z.literal(true).optional(),
  // A founder's first idea, made from the sentence they typed as they named their brand
  // (IDEA_START_ENABLED). Written once by src/lib/signupLinks/firstIdea.ts, never by the settings editor.
  fromSignup: z.literal(true).optional(),
  // A page reachable only by its link (RAISE_UPDATES_ENABLED): kept out of search by a page tag and
  // a header, with no counts, leaderboard, referrals or status check, and its people never sent to
  // Mailchimp. Only an updates list has it today.
  linkOnly: z.literal(true).optional(),

  createdAt: z.string(),

  // Archived ("closed") state. Set to an ISO-8601 timestamp when the launch is
  // archived; null/absent means active (the only value every legacy doc has).
  // Presence STOPS public signups, pauses the active journey, and moves the
  // launch out of the admin "Active Launches" list — the launch's data is fully
  // preserved (nothing purged) and stays readable for agents/analytics. Cleared
  // by writing `null` on restore (NOT undefined — `ignoreUndefinedProperties`
  // would drop the key and silently fail the clear). Treat presence as the
  // archived test everywhere: `!!campaign.archivedAt`.
  archivedAt: z.string().nullable().optional(),
  // Engine move: which journey engine emails this launch's NEW signups. Absent =
  // the original waitlist engine. "rehearsal" = a shadow run on the lifecycle
  // engine (only the operator's inbox gets its mail; the original still sends).
  // After a switch to "lifecycle", people already part-way through finish on the
  // original engine; `waitlistEngineHistory` records every switch.
  waitlistEngine: z.enum(["legacy", "rehearsal", "lifecycle"]).optional(),
  waitlistEngineSince: z.string().nullable().optional(),
  waitlistEngineHistory: z
    .array(z.object({ engine: z.enum(["legacy", "rehearsal", "lifecycle"]), at: z.string(), by: z.string().nullable() }))
    .max(50)
    .optional(),
  // What its original journey said when it last came back to the original engine, as a fingerprint (null: it had
  // none). Moved again, its journey on the lifecycle engine goes on as it was unless this has changed.
  waitlistOriginalPrint: z.string().nullable().optional(),
});

export type Campaign = z.infer<typeof CampaignSchema>;

/**
 * The name to use in COPY (email bodies, the {{waitlist_name}} merge token, the
 * post-signup share message, the voice intro): the founder-set `productName` if
 * present, otherwise the `waitlistName` headline. Single source of truth for the
 * fallback so every consumer resolves it identically. The visual <h1> headline
 * intentionally does NOT use this — it renders `waitlistName` directly.
 */
export function resolveProductName(
  c: Pick<Campaign, "productName" | "waitlistName">,
): string {
  return c.productName?.trim() || c.waitlistName || "";
}
