import { z } from "zod";
import type { Campaign, Question } from "@/lib/types/campaign";
import { questionAsked } from "./questions";
import { SentVersionSchema } from "@/lib/consent/wording";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The most answers one sign-up may send: a question that takes several sends one for each. */
const MAX_ANSWERS = 200;

export const SignupAnswerInput = z.object({
  question_value: z.string().min(1),
  answer_value: z.string(),
  question_id: z.string().max(40).optional(),
});

/**
 * The public signup request body. `.strict()` rejects unknown fields so a
 * caller can't smuggle extra properties (e.g. score, status, tenantId) into the
 * write path — those are always set server-side.
 */
export const SignupInputSchema = z
  .object({
    firstName: z.string().trim().min(1).max(100).optional(),
    lastName: z.string().trim().min(1).max(100).optional(),
    email: z.string().trim().max(320).regex(EMAIL_RE, "invalid email").optional(),
    phone: z.string().trim().min(3).max(40).optional(),
    answers: z.array(SignupAnswerInput).max(MAX_ANSWERS).optional(),
    referredBySignupToken: z.string().trim().min(1).max(64).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    recaptchaToken: z.string().optional(),
    utm: z
      .object({
        source: z.string().trim().max(200).optional(),
        medium: z.string().trim().max(200).optional(),
        campaign: z.string().trim().max(200).optional(),
        content: z.string().trim().max(200).optional(),
        term: z.string().trim().max(200).optional(),
      })
      .optional(),
    referrerUrl: z.string().trim().max(2000).optional(),
    /** Visitor's resolved content language (BCP-47), re-validated server-side. */
    locale: z.string().trim().max(35).optional(),
  })
  .strict();

export type SignupInput = z.infer<typeof SignupInputSchema>;

/**
 * The same body with what the form showed (CONSENT_WORDING_ENABLED, piece F3): `consentVersion`,
 * the version of the words under its button, and `offersVersion`, the offers box's, sent only when
 * they ticked it. A value that isn't a version id reads as not sent, so it never refuses a sign-up.
 * The route reads it only while the switch is on; off, these fields are unknown, as before.
 */
export const SignupInputWithWordsSchema = SignupInputSchema.extend({
  consentVersion: SentVersionSchema,
  offersVersion: SentVersionSchema,
});
export type SignupInputWithWords = z.infer<typeof SignupInputWithWordsSchema>;

/**
 * The body a waitlist part on a brand's own page sends (SITES_PAGE_KEYS_ENABLED): the same as the
 * hosted form's, plus the page's address (`pageUrl`, kept only when it sits on the page's verified
 * origin) and `test`, the part's own test attribute. Read only on the page path, which needs a page
 * key; without one these fields stay unknown and the strict schema refuses them, as before.
 */
export const PageSignupInputSchema = SignupInputWithWordsSchema.extend({
  // A page is reachable by anyone with its public key: its answers are capped, as no form needs more.
  answers: z
    .array(SignupAnswerInput.extend({ question_value: z.string().min(1).max(500), answer_value: z.string().max(2000) }))
    .max(MAX_ANSWERS)
    .optional(),
  pageUrl: z.string().trim().max(2000).optional(),
  test: z.boolean().optional(),
});
export type PageSignupInput = z.infer<typeof PageSignupInputSchema>;

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Validate the parsed input against the CAMPAIGN's configuration: required
 * contact detail, name requirement, and that answers match the configured
 * questions (mandatory answered; dropdown answers within the option list; no
 * answers to unknown questions). A question is found by its id or by any words it
 * had, so a page opened before it was reworded still signs people up.
 */
export function validateSignupAgainstCampaign(
  campaign: Campaign,
  input: SignupInput,
): ValidationResult {
  const errors: string[] = [];

  // Contact detail
  const hasEmail = !!input.email;
  const hasPhone = !!input.phone;
  switch (campaign.requiredContactDetail) {
    case "EMAIL":
      if (!hasEmail) errors.push("email is required");
      break;
    case "PHONE":
      if (!hasPhone) errors.push("phone is required");
      break;
    case "BOTH":
      if (!hasEmail) errors.push("email is required");
      if (!hasPhone) errors.push("phone is required");
      break;
    case "EITHER":
      if (!hasEmail && !hasPhone) errors.push("email or phone is required");
      break;
  }

  // Name
  if (campaign.usesFirstnameLastname) {
    if (!input.firstName) errors.push("firstName is required");
    if (!input.lastName) errors.push("lastName is required");
  }

  // Answers vs configured questions
  const answered = new Set<Question>();
  for (const a of input.answers ?? []) {
    const q = questionAsked(campaign.questions, a);
    if (!q) {
      errors.push(`unknown question: ${a.question_value}`);
      continue;
    }
    // Two questions can say the same words. An answer with no id names both, so it is to whichever takes it.
    const same = q.id && a.question_id === q.id ? [q] : campaign.questions.filter((x) => x.question_value === q.question_value);
    for (const x of same) answered.add(x);
    // Dropdown question (answer_value is an option list) — answer must be in it.
    if (same.every((x) => x.answer_value && !x.answer_value.includes(a.answer_value))) {
      errors.push(`invalid option for: ${a.question_value}`);
    }
    if (!a.answer_value && same.every((x) => !x.optional)) {
      errors.push(`answer required for: ${a.question_value}`);
    }
  }
  for (const q of campaign.questions) {
    if (!q.optional && !answered.has(q)) {
      errors.push(`missing answer for: ${q.question_value}`);
    }
  }

  return { ok: errors.length === 0, errors };
}
