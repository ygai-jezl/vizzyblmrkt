import { NextResponse } from "next/server";
import { analyticsBqEnabled } from "@/lib/analytics/bigquery";
import { normalizePageUrl } from "@/lib/analytics/viewIngest";
import { isSitesPageKeysEnabled, isSitesVisitsEnabled } from "@/lib/sites/flags";
import { checkPageRequest, pagePreflight, pageRefusal, withPageCors } from "@/lib/sites/cors";
import { isVisitLimited } from "@/lib/sites/limits";
import { SiteVisitSchema, ingestVisit } from "@/lib/sites/visits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/sites/visit?key=ygp_...: one visit from a waitlist part on a brand's own page
 * (SITES_VISITS_ENABLED, with SITES_PAGE_KEYS_ENABLED). The launch comes from the page key and the
 * page must be on one of the brand's verified domains, the same check as the other page routes. A
 * test page is answered and never counted. The body is sent as text, so the browser needs no
 * preflight. A visit keeps its page (origin and path), its source and the browser class: no
 * cookie, no IP address, no full referrer (src/lib/sites/visits.ts). 404 while either switch is off.
 */
const off = () => NextResponse.json({ error: "not_found" }, { status: 404 });
const isOn = () => isSitesVisitsEnabled() && isSitesPageKeysEnabled();

export async function OPTIONS(req: Request) {
  if (!isOn()) return off();
  return pagePreflight(req, "POST, OPTIONS");
}

export async function POST(req: Request) {
  if (!isOn()) return off();
  const url = new URL(req.url);
  const check = await checkPageRequest(req, { wantsTest: url.searchParams.get("test") === "1" });
  if (!check.ok) return pageRefusal(req, check.error);
  const done = () => withPageCors(new Response(null, { status: 204, headers: { "cache-control": "no-store" } }), check.origin);
  if (check.test) return done();
  if (isVisitLimited(req, check.key.keyId)) return pageRefusal(req, "too_many");
  if (Number(req.headers.get("content-length") ?? 0) > 4096) return done();
  const text = await req.text().catch(() => "");
  let raw: unknown = null;
  try {
    raw = text.length <= 4096 ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  const parsed = SiteVisitSchema.safeParse(raw);
  if (!parsed.success) return done();
  // The page is the one that was checked: an address on another site counts as the page's origin.
  const page = normalizePageUrl(parsed.data.page);
  const samePage = page !== null && new URL(page).origin === check.origin;
  await ingestVisit(
    check.ctx,
    check.key.campaignId,
    { kind: "page", input: { ...parsed.data, page: samePage ? page : `${check.origin}/` }, headers: req.headers },
    // The page was checked against the brand's verified domains, so it may join Your pages.
    { bq: analyticsBqEnabled(), pageOrigins: async () => [check.origin] },
  ).catch(() => undefined);
  return done();
}
