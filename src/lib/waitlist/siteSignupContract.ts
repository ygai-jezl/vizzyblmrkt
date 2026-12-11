import { z } from "zod";
import { SentVersionSchema } from "@/lib/consent/wording";

/**
 * POST /api/v2/signups (LAUNCH_SITE_SIGNUPS_ENABLED): what a brand's server sends to
 * add one email to the launch its site key belongs to, and what it gets back. One
 * module shared by the route, the service, the OpenAPI spec and the docs.
 */

export const SITE_SIGNUPS_PATH = "/api/v2/signups";

export const SITE_SIGNUP_LIMITS = {
  /** Request body. */
  maxBodyBytes: 8 * 1024,
  /** Calls per key. */
  perMinute: 60,
  perHour: 1_000,
  /** One confirmation email per address per launch in this window. */
  resendAfterMs: 24 * 3600_000,
} as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const SiteSignupRequestSchema = z
  .object({
    email: z.string().trim().max(320).regex(EMAIL_RE, "not an email address"),
    firstName: z.string().trim().min(1).max(100).optional(),
    /** The language of their emails, e.g. en-GB. Kept when the launch offers it. */
    locale: z.string().trim().max(35).optional(),
    /** Where on your site they signed up, e.g. blog/gemini-utms. */
    source: z.string().trim().min(1).max(200).optional(),
    /**
     * The version of YouGrow's words your form showed, from Settings › Sending › What people agree
     * to (e.g. "4" or "d1.newsletter"), kept as their proof once they confirm. Optional, and never a
     * reason to refuse a sign-up: a version YouGrow has links to its words, an unknown one is kept as
     * sent, and anything that isn't a version id (up to 40 letters, digits, dots, dashes or
     * underscores) reads as not sent. Read while CONSENT_WORDING_ENABLED is on; accepted always.
     */
    consentVersion: SentVersionSchema,
  })
  .strict();
export type SiteSignupRequest = z.infer<typeof SiteSignupRequestSchema>;

export const SiteSignupReplySchema = z.union([
  z.object({ status: z.literal("confirmation_sent") }),
  z.object({ status: z.literal("already_confirmed") }),
  z.object({
    status: z.literal("not_sent"),
    /** recently_sent: one email per address a day. blocked: bounced or reported as spam. removed: taken off the launch. */
    reason: z.enum(["recently_sent", "blocked", "removed"]),
  }),
]);
export type SiteSignupReply = z.infer<typeof SiteSignupReplySchema>;
