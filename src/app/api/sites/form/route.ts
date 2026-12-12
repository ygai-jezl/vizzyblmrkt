import { NextResponse } from "next/server";
import { forTenant, getTenantById } from "@/lib/tenant";
import { isSitesComponentsEnabled, isSitesPageKeysEnabled } from "@/lib/sites/flags";
import { checkPageRequest, pagePreflight, pageRefusal, withPageCors } from "@/lib/sites/cors";
import { formSettings } from "@/lib/sites/formSettings";
import { isPageLimited } from "@/lib/sites/limits";
import { isLocalOrigin } from "@/lib/sites/origins";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/sites/form?key=ygp_...: what a waitlist part on a brand's own page needs to draw the
 * launch's form (src/lib/sites/formSettings.ts). The launch comes from the page key; the page must
 * be on one of the brand's verified domains, or, as a test, a person's own computer. Cached for a
 * minute per page origin and language: the parts name the language in the address (`lang`), so the
 * answer varies only by origin and a CDN can keep it. 404 while SITES_COMPONENTS_ENABLED or
 * SITES_PAGE_KEYS_ENABLED is off.
 */
const off = () => NextResponse.json({ error: "not_found" }, { status: 404 });
const isOn = () => isSitesComponentsEnabled() && isSitesPageKeysEnabled();

export async function OPTIONS(req: Request) {
  if (!isOn()) return off();
  return pagePreflight(req, "GET, OPTIONS");
}

export async function GET(req: Request) {
  if (!isOn()) return off();
  const url = new URL(req.url);
  const check = await checkPageRequest(req, { wantsTest: url.searchParams.get("test") === "1" });
  if (!check.ok) return pageRefusal(req, check.error);
  if (await isPageLimited(req, check.key.keyId, "read")) return pageRefusal(req, "too_many");
  const campaign = await forTenant(check.ctx).campaigns.getById(check.key.campaignId);
  if (!campaign || campaign.linkOnly) {
    return withPageCors(NextResponse.json({ error: "campaign_not_found" }, { status: 404, headers: { "cache-control": "no-store" } }), check.origin);
  }
  const tenant = await getTenantById(check.ctx.tenantId).catch(() => null);
  const lang = url.searchParams.get("lang")?.slice(0, 35) || null;
  const settings = await formSettings(check.ctx, campaign, tenant, {
    // A language in the address decides alone, so the answer never varies by the browser's header.
    acceptLanguage: lang ? null : req.headers.get("accept-language"),
    lang,
    test: check.test,
    localTest: check.test && isLocalOrigin(check.origin),
  });
  const res = withPageCors(NextResponse.json(settings, { headers: { "cache-control": "public, max-age=60, s-maxage=60" } }), check.origin);
  res.headers.set("vary", lang ? "Origin" : "Origin, Accept-Language");
  return res;
}
