import { isRateLimited, type RateLimitConfig } from "@/lib/tenant/rateLimit";
import { clientIp } from "@/lib/http/clientIp";

/**
 * Limits for pages calling YouGrow with a page key (SITES_PAGE_KEYS_ENABLED), on top of every
 * limit the routes already have: per visitor on each key, per key overall, and a stricter one for
 * test sign-ups, which skip reCAPTCHA on a person's own computer. Counters live in the shared
 * `rate_limits` store, keyed by a hash, so no key or address is kept.
 */

/** Sign-ups from one visitor on one key. */
export const PAGE_SIGNUP_LIMIT: RateLimitConfig = { prefix: "sites_signup", burstLimit: 10, hourlyLimit: 60 };
/** Test sign-ups from one visitor on one key. */
export const PAGE_TEST_LIMIT: RateLimitConfig = { prefix: "sites_test", burstLimit: 5, hourlyLimit: 30 };
/** Reads (the form settings, Check my place, the leaderboard) from one visitor on one key. */
export const PAGE_READ_LIMIT: RateLimitConfig = { prefix: "sites_read", burstLimit: 60, hourlyLimit: 600 };
/** Everything on one key, whoever sends it: a backstop for a flood that spreads across addresses. */
export const PAGE_KEY_LIMIT: RateLimitConfig = { prefix: "sites_key", burstLimit: 600, hourlyLimit: 10_000 };

export type PageCall = "signup" | "test" | "read";

const BY_CALL: Record<PageCall, RateLimitConfig> = { signup: PAGE_SIGNUP_LIMIT, test: PAGE_TEST_LIMIT, read: PAGE_READ_LIMIT };

/** Whether this call from this visitor on this key is over a limit. Counts it when it isn't. */
export async function isPageLimited(req: Request, keyId: string, call: PageCall): Promise<boolean> {
  if (await isRateLimited(`${keyId}:${clientIp(req.headers)}`, BY_CALL[call])) return true;
  return isRateLimited(keyId, PAGE_KEY_LIMIT);
}
