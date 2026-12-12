import { isLocalOrigin, isVerifiedOrigin } from "./origins";

/**
 * Where a confirm link lands for a sign-up from a part on a brand's own page
 * (SITES_PAGE_KEYS_ENABLED): back on that page, with what the part needs to show You're in. Only
 * when the page is still on one of the brand's verified domains (or, for a test, a person's own
 * computer); otherwise the caller lands them on the hosted page as before.
 */

/** The query a confirm link's landing carries. The part reads these and nothing else. */
export const LANDING_PARAMS = { verified: "yg_verified", referral: "yg_rt", test: "yg_test" } as const;

/**
 * The page to land on, or null when there's none to trust: no page, an address that doesn't parse,
 * or one whose origin is no longer verified for the brand (a test may land on `localhost`).
 */
export function pageLanding(pageUrl: string | null | undefined, allowedOrigins: readonly string[], opts: { test?: boolean } = {}): string | null {
  if (!pageUrl) return null;
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const trusted = isVerifiedOrigin(url.origin, allowedOrigins) || (opts.test === true && isLocalOrigin(url.origin));
  return trusted ? `${url.origin}${url.pathname}` : null;
}

/** The landing address: the page with the part's own query. */
export function landingUrl(page: string, referralToken: string | null, opts: { test?: boolean } = {}): string {
  const q = new URLSearchParams({ [LANDING_PARAMS.verified]: "1" });
  if (referralToken) q.set(LANDING_PARAMS.referral, referralToken);
  if (opts.test) q.set(LANDING_PARAMS.test, "1");
  return `${page}?${q.toString()}`;
}
