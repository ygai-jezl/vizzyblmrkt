import { isLocalOrigin, isVerifiedOrigin } from "./origins";
import { TEST_CONFIRMED_WORDS } from "./words";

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

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/**
 * Where a test's confirm link goes. On a verified domain, back to the page, as a real sign-up's
 * does. On a person's own computer, never a redirect: anyone can send a test and name any address
 * on localhost, so the link opens a small page saying the test is confirmed, with a link back the
 * person chooses to follow. Null when there's no page to trust.
 */
export function testLanding(pageUrl: string | null | undefined, allowedOrigins: readonly string[], referralToken: string | null): { redirect: string } | { html: string } | null {
  const page = pageLanding(pageUrl, allowedOrigins, { test: true });
  if (!page) return null;
  const back = landingUrl(page, referralToken, { test: true });
  if (isVerifiedOrigin(new URL(page).origin, allowedOrigins)) return { redirect: back };
  const w = TEST_CONFIRMED_WORDS;
  return {
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${w.title}</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5}small{color:#666;word-break:break-all}</style></head><body><h1>${w.title}</h1><p>${w.body}</p><p><a href="${escapeHtml(back)}">${w.back}</a></p><p><small>${escapeHtml(page)}</small></p></body></html>`,
  };
}

