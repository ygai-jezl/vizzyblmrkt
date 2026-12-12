import { readTextCapped, safeFetch } from "@/lib/security/ssrf";
import type { PageCheckResult } from "@/lib/types/launchPage";
import { isVerifiedOrigin } from "./origins";

/**
 * Connect a page's check (Work task 20): is the launch's waitlist on this page? It answers
 *
 * - `not_verified` when the page isn't on one of the brand's verified domains, without reading it:
 *   YouGrow only ever reads a brand's own pages;
 * - `unreachable` when the page can't be read: not https, a private address, an error, a refusal,
 *   not a web page, or a redirect off the brand's verified domains (through safeFetch, as Found
 *   live reads pages: https only, private addresses refused, every hop checked against the brand's
 *   origins before it is requested, a size cap, and one time limit for the whole read);
 * - `live` when the page names the launch's page key or carries its embed;
 * - `not_seen` otherwise. A page that builds itself in the browser (Lovable's, for one) only shows
 *   its waitlist to a browser, so it confirms on its first visit instead.
 *
 * The page's words are read for this answer and never kept.
 */

/** A page's HTML, or null when it can't be read. Only the brand's own origins are ever requested. */
export type PageReader = (url: string, allowedOrigins: readonly string[]) => Promise<string | null>;

const PAGE_BYTES = 1_000_000;
/** The whole read, redirects and all. */
export const PAGE_READ_MS = 8_000;
const UA = "Mozilla/5.0 (compatible; YouGrow page check)";

export const readPage: PageReader = async (url, allowedOrigins) => {
  try {
    const res = await safeFetch(
      url,
      { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" }, signal: AbortSignal.timeout(PAGE_READ_MS) },
      { maxRedirects: 3, allowedOrigins },
    );
    if (!res.ok || !/text\/html|application\/xhtml/i.test(res.headers.get("content-type") ?? "")) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    return await readTextCapped(res, PAGE_BYTES);
  } catch {
    return null;
  }
};

/** Whether a page's HTML carries this launch's waitlist: its page key, or its embed. */
export function carriesWaitlist(html: string, campaignId: string, pageKeyId: string | null): boolean {
  if (pageKeyId && html.includes(pageKeyId)) return true;
  return html.includes(`data-vizzybl-campaign="${campaignId}"`) || html.includes(`/embed/${campaignId}`);
}

export async function checkPage(
  input: { url: string; campaignId: string; pageKeyId: string | null; allowedOrigins: readonly string[] },
  read: PageReader = readPage,
): Promise<PageCheckResult> {
  let origin: string;
  try {
    origin = new URL(input.url).origin;
  } catch {
    return "unreachable";
  }
  if (!isVerifiedOrigin(origin, input.allowedOrigins)) return "not_verified";
  const html = await read(input.url, input.allowedOrigins);
  if (html === null) return "unreachable";
  return carriesWaitlist(html, input.campaignId, input.pageKeyId) ? "live" : "not_seen";
}
