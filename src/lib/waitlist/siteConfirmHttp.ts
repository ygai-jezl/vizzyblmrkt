import { NextResponse } from "next/server";
import { forTenant, resolveTenantForRequest, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { originFromHeaders } from "@/lib/http/origin";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { appendTenantParam, tenantParamFromUrl } from "@/lib/http/tenantParam";
import { isRaiseUpdatesEnabled } from "@/lib/raise/updates/flags";
import type { Campaign } from "@/lib/types/campaign";
import { isSiteSignupsEnabled } from "./siteFlags";
import { isConsentWordingEnabled } from "@/lib/consent/flags";
import { confirmSiteSignup } from "./siteSignup";

/**
 * The Confirm subscription button (POST /api/waitlist/{id}/confirm), for site
 * sign-ups (LAUNCH_SITE_SIGNUPS_ENABLED). The token comes in the form body, never
 * the URL, and the request must come from the confirm page itself. Then on to the
 * brand's thank-you page, or the confirm page's own result.
 */

/**
 * Whether the Confirm subscription page serves a launch: a link only list (investor updates) always,
 * while RAISE_UPDATES_ENABLED is on, whatever LAUNCH_SITE_SIGNUPS_ENABLED says; any other launch
 * while site sign-ups are on.
 */
export function confirmPageServes(campaign: Pick<Campaign, "linkOnly"> | null | undefined): boolean {
  if (!campaign) return isSiteSignupsEnabled();
  return campaign.linkOnly ? isRaiseUpdatesEnabled() : isSiteSignupsEnabled();
}

/** The confirm page for a result (relative, so it never reflects the Host header). */
export function confirmPagePath(campaignId: string, params: Record<string, string>, tenantId?: string): string {
  const q = new URLSearchParams(params).toString();
  return appendTenantParam(`/waitlist/${encodeURIComponent(campaignId)}/confirm${q ? `?${q}` : ""}`, tenantId);
}

/** Only an https address is ever a redirect target. */
export function safeThankYouUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function seeOther(location: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { Location: location, "cache-control": "no-store" } });
}

export async function handleSiteConfirmPost(
  req: Request,
  campaignId: string,
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<Response> {
  if (!isSiteSignupsEnabled() && !isRaiseUpdatesEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const tenantId = tenantParamFromUrl(req.url);
  const ctx: TenantContext | null = await resolveTenantForRequest({ tenantId, origin: originFromHeaders(req.headers) }, deps.db).catch(() => null);
  if (!ctx) return seeOther(confirmPagePath(campaignId, { state: "invalid" }, tenantId));
  // A link only list (investor updates) always confirms here, with updates on; any other launch with site sign-ups on.
  const campaign = await forTenant(ctx, deps.db).campaigns.getById(campaignId);
  if (!confirmPageServes(campaign)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const form = await req.formData().catch(() => null);
  const field = (name: string) => (typeof form?.get(name) === "string" ? (form!.get(name) as string).slice(0, 200) : "");
  const token = field("token");
  // What the page showed (CONSENT_WORDING_ENABLED): read only while it is on, checked inside.
  const sent = isConsentWordingEnabled() ? { consentVersion: field("consentVersion") || null, offersVersion: field("offersVersion") || null } : {};
  const result = await confirmSiteSignup(ctx, campaignId, token, deps, sent);
  if (result.outcome !== "confirmed" && result.outcome !== "already") {
    return seeOther(confirmPagePath(campaignId, { state: result.outcome }, tenantId));
  }
  const key = await forTenant(ctx, deps.db).siteKeys.getById(campaignId).catch(() => null);
  const thanks = safeThankYouUrl(key?.siteConfirmedUrl);
  if (thanks) return seeOther(thanks);
  const lng = result.locale;
  return seeOther(confirmPagePath(campaignId, { state: "done", ...(lng ? { lng } : {}) }, tenantId));
}
