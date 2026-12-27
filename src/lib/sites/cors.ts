import { NextResponse } from "next/server";
import { originFromHeaders } from "@/lib/http/origin";
import { getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { PageKey } from "@/lib/types/pageKey";
import { previewIdOf } from "./built/hosts";
import { isOpenPreview } from "./built/previewOrigin";
import { isSitesHostingEnabled, isSitesTestSignupsEnabled } from "./flags";
import { isLocalOrigin, isVerifiedOrigin, normaliseOrigin, pageOrigins } from "./origins";
import { brandPageAddresses } from "./tagVerify";
import { isPageKeyId, resolvePageKey } from "./pageKeys";
import { PAGE_REFUSALS, type PageRefusal } from "./words";

/**
 * The origin check for the waitlist on any page (SITES_PAGE_KEYS_ENABLED). A part on a brand's
 * page calls YouGrow with its page key in the address (`?key=ygp_...`), so even the browser's
 * preflight names its launch. A request is answered with data only when:
 *
 * - the key is live and names this launch (the brand and launch come from the key, never the
 *   request), and
 * - the page's `Origin` is exactly one of the brand's verified web routing domains
 *   (`allowedOrigins`, kept by provisionWebRouting) or, while SITES_TAG_VERIFY_ENABLED is on, one
 *   of its page addresses proven by a tag (`pageTagOrigins`, src/lib/sites/tagVerify.ts), or, as a
 *   test, `localhost` or `127.0.0.1` on any port, or this very launch's open preview of a page from
 *   an editor (built/preview.ts), while SITES_TEST_SIGNUPS_ENABLED is on.
 *
 * No wildcards and no cookies: the origin is echoed with `Vary: Origin` and credentials are
 * never allowed. CORS is not the lock: a script outside a browser can claim any origin, so the
 * routes still refuse before any write, tests never touch real records, and limits apply.
 */

export const PAGE_KEY_PARAM = "key";

/**
 * The page's origin. A browser sends `Origin` on every cross-site call, but not on a same-site
 * `GET`: a page on YouGrow's own address (the brand YouGrow runs as itself) reads the form settings
 * with none. Such a request says `Sec-Fetch-Site: same-origin`, so its origin is the address it was
 * sent to. Both headers can be written by a script outside a browser, as `Origin` can: this decides
 * which page is asking, never what it may do, and the brand's verified origins still decide that.
 */
export function pageOrigin(req: Request): string | null {
  const sent = normaliseOrigin(req.headers.get("origin"));
  if (sent) return sent;
  if (req.headers.get("sec-fetch-site") !== "same-origin") return null;
  return normaliseOrigin(originFromHeaders(req.headers));
}

/** The page key a part put in the request's address, or null. */
export function pageKeyFromUrl(url: string): string | null {
  try {
    const value = new URL(url).searchParams.get(PAGE_KEY_PARAM);
    return value && value.length <= 64 ? value : null;
  } catch {
    return null;
  }
}

const REFUSAL_STATUS: Record<PageRefusal, number> = {
  page_key_unknown: 403,
  page_key_other_launch: 403,
  origin_missing: 403,
  origin_not_verified: 403,
  tests_off: 403,
  unknown_tenant: 404,
  unavailable: 503,
  too_many: 429,
};

export type PageCheck =
  | {
      ok: true;
      ctx: TenantContext;
      key: PageKey;
      /** The page's origin, as the browser sent it. */
      origin: string;
      /** A test: the page is on a person's own computer or is a draft's preview, or the part asked for one. */
      test: boolean;
      /** Where the brand's pages may be (brandPageAddresses), for links back to the page. */
      allowedOrigins: string[];
    }
  | { ok: false; error: PageRefusal };

// The brand's verified origins and status change rarely; a short cache spares a read per request.
const TENANT_CACHE_MS = 60_000;
const MAX_TENANTS = 2_000;
type BrandOrigins = { allowedOrigins: string[]; pageTagOrigins: string[]; pageTagClaims: unknown; siteAddress: unknown; active: boolean };
const tenantCache = new Map<string, { value: BrandOrigins | null; until: number }>();

async function brandOrigins(tenantId: string, nowMs: number, db?: FirestoreLike) {
  const hit = tenantCache.get(tenantId);
  if (hit && hit.until > nowMs) return hit.value;
  const tenant = await getTenantById(tenantId, db);
  const value = tenant
    ? { allowedOrigins: tenant.allowedOrigins ?? [], pageTagOrigins: tenant.pageTagOrigins ?? [], pageTagClaims: tenant.pageTagClaims, siteAddress: tenant.siteAddress, active: tenant.status !== "suspended" }
    : null;
  if (tenantCache.size >= MAX_TENANTS) {
    const oldest = tenantCache.keys().next().value;
    if (oldest !== undefined) tenantCache.delete(oldest);
  }
  tenantCache.set(tenantId, { value, until: nowMs + TENANT_CACHE_MS });
  return value;
}

/**
 * The brand's verified domains a page of its own may be on (and its page addresses proven by a tag,
 * while SITES_TAG_VERIFY_ENABLED is on), without YouGrow's own addresses, from the same short cache:
 * where an embed's page may join the launch's list (Your pages).
 */
export async function brandPageOrigins(tenantId: string, opts: { exclude?: readonly string[]; nowMs?: number; db?: FirestoreLike } = {}): Promise<string[]> {
  const nowMs = opts.nowMs ?? Date.now();
  const brand = await brandOrigins(tenantId, nowMs, opts.db);
  return brand?.active ? pageOrigins(brandPageAddresses(brand, nowMs), opts.exclude ?? []) : [];
}

/**
 * Forget a brand's cached origins on this instance, after its page addresses change, so a removed
 * or dropped address stops working here at once. Other instances follow within TENANT_CACHE_MS.
 */
export function forgetBrandOrigins(tenantId: string): void {
  tenantCache.delete(tenantId);
}

/** Test helper. */
export function __resetPageOriginCache(): void {
  tenantCache.clear();
}

/**
 * Check a page's request: its key, its launch, and its origin. `campaignId` is the launch in the
 * route's path, which the key must name; `wantsTest` is the part's own `test` attribute.
 */
export async function checkPageRequest(
  req: Request,
  opts: { campaignId?: string; wantsTest?: boolean; nowMs?: number; db?: FirestoreLike } = {},
): Promise<PageCheck> {
  const nowMs = opts.nowMs ?? Date.now();
  const keyId = pageKeyFromUrl(req.url);
  if (!isPageKeyId(keyId)) return { ok: false, error: "page_key_unknown" };
  const origin = pageOrigin(req);
  if (!origin) return { ok: false, error: "origin_missing" };
  let resolved;
  let brand;
  try {
    resolved = await resolvePageKey(keyId, nowMs, opts.db);
    if (!resolved) return { ok: false, error: "page_key_unknown" };
    if (opts.campaignId !== undefined && resolved.key.campaignId !== opts.campaignId) return { ok: false, error: "page_key_other_launch" };
    brand = await brandOrigins(resolved.ctx.tenantId, nowMs, opts.db);
  } catch (err) {
    console.error(`[sites] page key check failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    return { ok: false, error: "unavailable" };
  }
  if (!brand || !brand.active) return { ok: false, error: "unknown_tenant" };
  const testsOn = isSitesTestSignupsEnabled();
  // Where the brand's pages may be: its verified domains, and its page addresses proven by a tag
  // while SITES_TAG_VERIFY_ENABLED is on (the switch read now, not when the brand was cached).
  const places = brandPageAddresses(brand, nowMs);
  const base = { ok: true as const, ctx: resolved.ctx, key: resolved.key, origin, allowedOrigins: places };
  if (isVerifiedOrigin(origin, places)) {
    if (opts.wantsTest && !testsOn) return { ok: false, error: "tests_off" };
    return { ...base, test: Boolean(opts.wantsTest) };
  }
  if (isLocalOrigin(origin)) {
    return testsOn ? { ...base, test: true } : { ok: false, error: "tests_off" };
  }
  // A draft's preview: this launch's own, and still open.
  const previewId = isSitesHostingEnabled() ? previewIdOf(origin) : null;
  if (previewId !== null) {
    try {
      if (await isOpenPreview(resolved.ctx, resolved.key.campaignId, previewId, nowMs, { db: opts.db })) {
        return testsOn ? { ...base, allowedOrigins: [...places, origin], test: true } : { ok: false, error: "tests_off" };
      }
    } catch (err) {
      console.error(`[sites] preview check failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      return { ok: false, error: "unavailable" };
    }
  }
  return { ok: false, error: "origin_not_verified" };
}

/** The CORS headers for a page's origin: echoed exactly, never `*`, never with credentials. */
export function pageCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = { vary: "Origin" };
  if (origin) headers["access-control-allow-origin"] = origin;
  return headers;
}

/**
 * The answer to a browser's preflight for a page's request. It reads nothing: the request that
 * follows is checked in full before anything happens. Without a page key, or with the switch
 * off, the caller answers as it always has.
 */
export function pagePreflight(req: Request, methods: string): Response {
  const origin = normaliseOrigin(req.headers.get("origin"));
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...pageCorsHeaders(origin),
      "access-control-allow-methods": methods,
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "600",
    },
  });
}

/** A refusal a page can read: its reason, its message, and the CORS headers to read them by. */
export function pageRefusal(req: Request, error: PageRefusal): Response {
  return NextResponse.json(
    { error, message: PAGE_REFUSALS[error] },
    { status: REFUSAL_STATUS[error], headers: { ...pageCorsHeaders(normaliseOrigin(req.headers.get("origin"))), "cache-control": "no-store" } },
  );
}

/** Add the page's CORS headers to an answer. */
export function withPageCors(res: Response, origin: string): Response {
  for (const [k, v] of Object.entries(pageCorsHeaders(origin))) res.headers.set(k, v);
  return res;
}
