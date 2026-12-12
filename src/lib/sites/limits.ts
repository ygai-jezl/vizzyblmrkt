import { isRateLimited, type RateLimitConfig } from "@/lib/tenant/rateLimit";
import { clientIp } from "@/lib/http/clientIp";
import { VIEW_LIMITS, fixedWindowExceeded } from "@/lib/analytics/viewIngest";

/**
 * Limits for pages calling YouGrow with a page key (SITES_PAGE_KEYS_ENABLED): per visitor on each
 * key, for each kind of call, and for test sign-ups (which skip reCAPTCHA on a person's own
 * computer) a cap on the whole key too. Real sign-ups and reads have no key-wide cap: a page key is
 * public and the visitor's address can be forged while TRUSTED_CLIENT_IP_ENABLED is off, so a
 * key-wide cap would let anyone use it up and stop a brand's real sign-ups. Floods of tests fill
 * only the test cap. Counters live in the shared `rate_limits` store, keyed by a hash, so no key or
 * address is kept.
 */

/** Sign-ups from one visitor on one key. */
export const PAGE_SIGNUP_LIMIT: RateLimitConfig = { prefix: "sites_signup", burstLimit: 10, hourlyLimit: 60 };
/** Test sign-ups from one visitor on one key. */
export const PAGE_TEST_LIMIT: RateLimitConfig = { prefix: "sites_test", burstLimit: 5, hourlyLimit: 30 };
/** Test sign-ups on one key, whoever sends them: what bounds a flood of forged tests. */
export const PAGE_TEST_KEY_LIMIT: RateLimitConfig = { prefix: "sites_test_key", burstLimit: 60, hourlyLimit: 600 };
/** Reads (the form settings, Check my place, the leaderboard) from one visitor on one key. */
export const PAGE_READ_LIMIT: RateLimitConfig = { prefix: "sites_read", burstLimit: 60, hourlyLimit: 600 };

export type PageCall = "signup" | "test" | "read";

const BY_CALL: Record<PageCall, RateLimitConfig> = { signup: PAGE_SIGNUP_LIMIT, test: PAGE_TEST_LIMIT, read: PAGE_READ_LIMIT };

/** Whether this call from this visitor on this key is over a limit. Counts it when it isn't. */
export async function isPageLimited(req: Request, keyId: string, call: PageCall): Promise<boolean> {
  if (await isRateLimited(`${keyId}:${clientIp(req.headers)}`, BY_CALL[call])) return true;
  return call === "test" ? isRateLimited(keyId, PAGE_TEST_KEY_LIMIT) : false;
}

/**
 * Visits from one visitor on one key (SITES_VISITS_ENABLED), a minute at a time. Kept in the
 * instance, as the view beacon's are: a visit is only a count, and a shared counter would cost a
 * write for every visit. The page sends one per page load, so a visitor over this is a script.
 */
export function isVisitLimited(req: Request, keyId: string, nowMs: number = Date.now()): boolean {
  return fixedWindowExceeded(`sites_visit:${clientIp(req.headers)}:${keyId}`, nowMs, VIEW_LIMITS.perCampaign);
}
