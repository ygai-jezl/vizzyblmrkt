import { NextResponse } from "next/server";
import { z } from "zod";
import { forTenant } from "@/lib/tenant";
import { deterministicSignupId, normalizeEmail } from "@/lib/waitlist/identifiers";
import { buildSharePayload } from "@/lib/waitlist/postSignup";
import { getLeaderboard } from "@/lib/waitlist/leaderboard";
import { verifyRecaptcha } from "@/lib/security/recaptcha";
import type { Signup } from "@/lib/types/signup";
import { checkPageRequest, pageRefusal, withPageCors } from "./cors";
import { isPageLimited } from "./limits";
import { isLocalOrigin } from "./origins";
import { findTestByEmail, findTestByReferral, testSharePayload } from "./testSignups";

/**
 * What a part on a brand's own page reads (SITES_PAGE_KEYS_ENABLED): Check my place, by address or
 * by the referral token a confirm link lands with, and the leaderboard. The same answers the hosted
 * page gets, from the page key's brand and launch, only for a page on the brand's verified domains
 * (a test reads only tests), each with the page's CORS headers. A link only list answers as if it
 * weren't there.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PageStatusSchema = z
  .object({
    email: z.string().trim().max(320).regex(EMAIL_RE, "invalid email").optional(),
    /** The (public) referral token a confirm link lands with: shows You're in on the page. */
    referralToken: z.string().trim().min(1).max(64).optional(),
    recaptchaToken: z.string().optional(),
    test: z.boolean().optional(),
  })
  .strict()
  .refine((b) => Boolean(b.email) !== Boolean(b.referralToken), { message: "send an email or a referralToken" });

const json = (origin: string, status: number, body: unknown, headers: Record<string, string> = {}) =>
  withPageCors(NextResponse.json(body, { status, headers: { "cache-control": "no-store", ...headers } }), origin);

const hostnameOf = (origin: string) => {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return "";
  }
};

/** POST …/status?key=: Check my place from a page. */
export async function handlePageStatus(req: Request, campaignId: string): Promise<Response> {
  const body: unknown = await req.json().catch(() => null);
  const wantsTest = typeof body === "object" && body !== null && (body as { test?: unknown }).test === true;
  const check = await checkPageRequest(req, { campaignId, wantsTest });
  if (!check.ok) return pageRefusal(req, check.error);
  if (await isPageLimited(req, check.key.keyId, "read")) return pageRefusal(req, "too_many");
  const { ctx, origin } = check;
  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  if (!campaign || campaign.linkOnly) return json(origin, 404, { error: "campaign_not_found" });

  const parsed = PageStatusSchema.safeParse(body);
  if (!parsed.success) {
    return json(origin, 400, { error: "invalid_input", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
  }
  // An address lookup is the one a bot could repeat: reCAPTCHA, from the brand's own domains. A test
  // on a person's own computer has its stricter limit instead.
  if (parsed.data.email && !(check.test && isLocalOrigin(origin))) {
    const captcha = await verifyRecaptcha(parsed.data.recaptchaToken, "status", { allowedHosts: check.allowedOrigins.map(hostnameOf).filter(Boolean) });
    if (!captcha.ok) return json(origin, 400, { error: "captcha_failed", reason: captcha.reason });
  }

  if (check.test) {
    const test = parsed.data.email
      ? await findTestByEmail(ctx, campaignId, parsed.data.email)
      : await findTestByReferral(ctx, campaignId, parsed.data.referralToken!);
    if (!test) return json(origin, 404, { error: "not_found" });
    if (test.status === "unverified") return json(origin, 200, { status: "unverified", test: true, message: "Confirm your email to lock in your spot." });
    return json(origin, 200, { status: "verified_active", test: true, referralToken: test.referralToken, ...testSharePayload(campaign, test) });
  }

  let signup: Signup | null | undefined;
  if (parsed.data.email) signup = await forTenant(ctx).signups.getById(deterministicSignupId(campaign.id, normalizeEmail(parsed.data.email)));
  else {
    const rows = await forTenant(ctx)
      .signups.find({ where: [["campaignId", "==", campaign.id], ["referralToken", "==", parsed.data.referralToken!]], limit: 1 })
      .catch(() => []);
    signup = rows[0];
  }
  if (!signup || signup.status === "deleted") return json(origin, 404, { error: "not_found" });
  if (signup.status === "unverified") return json(origin, 200, { status: "unverified", message: "Confirm your email to lock in your spot." });
  if (signup.status === "offboarded") return json(origin, 200, { status: "offboarded", message: "You've been moved off the waitlist. Check your inbox for your invite." });
  const share = await buildSharePayload(ctx, campaign, signup);
  return json(origin, 200, { status: "verified_active", referralToken: signup.referralToken, ...share });
}

/** GET …/leaderboard?key=: the masked leaderboard for a page, cached like the hosted one. */
export async function handlePageLeaderboard(req: Request, campaignId: string): Promise<Response> {
  const check = await checkPageRequest(req, { campaignId });
  if (!check.ok) return pageRefusal(req, check.error);
  if (await isPageLimited(req, check.key.keyId, "read")) return pageRefusal(req, "too_many");
  const campaign = await forTenant(check.ctx).campaigns.getById(campaignId);
  if (!campaign || campaign.linkOnly) return json(check.origin, 404, { error: "campaign_not_found" });
  const leaderboard = await getLeaderboard(check.ctx, campaign);
  return json(check.origin, 200, { leaderboard }, { "cache-control": "public, s-maxage=60, stale-while-revalidate=120" });
}
