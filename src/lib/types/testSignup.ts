import { z } from "zod";
import { AnswerSchema } from "./signup";

/**
 * A test sign-up (SITES_TEST_SIGNUPS_ENABLED): someone trying a launch's waitlist parts on their
 * own computer (`localhost`), or on a page whose part has the `test` attribute. Kept in the
 * tenant's regional `test_signups` collection, never in `signups`, so no count, leaderboard,
 * People view, journey, audience sync, export or agent ever reads one. It runs the same checks as
 * a real sign-up and then nothing else: no person record, consent record, referral credit, sync,
 * journey or count. A Firestore time to live on `ttlAt` deletes it a day after it was made.
 *
 * The document id is the same as a real sign-up's would be (launch and address), so trying again
 * with the same address within the day finds the same test.
 */
export const TestSignupSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  campaignId: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  answers: z.array(AnswerSchema).optional(),
  /** Every test is confirmed at once, so every test gets the same answer. */
  status: z.enum(["unverified", "verified_active"]),
  /**
   * `test.` and a random token, only when a confirm email goes to a team member's own address, so
   * the confirm link can tell a test from a real sign-up.
   */
  verificationToken: z.string().nullable(),
  referralToken: z.string(),
  /** The page's own address with `?ref=`: a test's share link points back at the test page. */
  referralLink: z.string(),
  /** The page the test came from: scheme, host, port and path. */
  pageUrl: z.string(),
  locale: z.string().nullable().optional(),
  /** Whether the confirm email went (only ever to a team member's own address). */
  confirmEmailed: z.boolean(),
  createdAt: z.string(),
  /** A day after it was made: the time to live deletes it. */
  ttlAt: z.date(),
});
export type TestSignup = z.infer<typeof TestSignupSchema>;
