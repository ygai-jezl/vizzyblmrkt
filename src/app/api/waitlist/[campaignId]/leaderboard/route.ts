import { NextResponse } from "next/server";
import {
  resolveTenantForRequest,
  forTenant,
  TenantNotFoundError,
} from "@/lib/tenant";
import { originFromHeaders } from "@/lib/http/origin";
import { isSitesPageKeysEnabled } from "@/lib/sites/flags";
import { pageKeyFromUrl, pagePreflight } from "@/lib/sites/cors";
import { handlePageLeaderboard } from "@/lib/sites/pageReads";
import { tenantParamFromUrl } from "@/lib/http/tenantParam";
import { getLeaderboard } from "@/lib/waitlist/leaderboard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public, unauthenticated leaderboard. The payload is fully PII-masked and
 * cacheable: `s-maxage` lets the CDN serve it without re-querying Firestore on
 * every hit. The response is cookie-free so the CDN will actually cache it.
 */
/**
 * A part on a brand's own page (SITES_PAGE_KEYS_ENABLED) asks first: answered from its page key in
 * the address. Without one, or with the switch off, the answer Next gives a route with only GET.
 */
export async function OPTIONS(req: Request) {
  if (isSitesPageKeysEnabled() && pageKeyFromUrl(req.url)) return pagePreflight(req, "GET, OPTIONS");
  return new NextResponse(null, { status: 204, headers: { Allow: "OPTIONS, GET" } });
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ campaignId: string }> },
) {
  const { campaignId } = await params;
  // A part on a brand's own page reads with its page key (SITES_PAGE_KEYS_ENABLED, src/lib/sites/pageReads.ts).
  if (isSitesPageKeysEnabled() && pageKeyFromUrl(req.url)) return handlePageLeaderboard(req, campaignId);
  const origin = originFromHeaders(req.headers);
  const tenantId = tenantParamFromUrl(req.url);

  let ctx;
  try {
    ctx = await resolveTenantForRequest({ tenantId, origin });
  } catch (err) {
    if (err instanceof TenantNotFoundError) {
      return NextResponse.json({ error: "unknown_tenant" }, { status: 404 });
    }
    throw err;
  }

  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  // A link only list (an investor updates list) answers as if it weren't there: no lookup of who
  // is on it, no rank or referral link, no leaderboard and no voice chat.
  if (!campaign || campaign.linkOnly) {
    return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
  }

  const leaderboard = await getLeaderboard(ctx, campaign);

  return NextResponse.json(
    { leaderboard },
    {
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120",
      },
    },
  );
}
