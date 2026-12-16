import { NextResponse } from "next/server";
import {
  resolveTenantForRequest,
  forTenant,
  verifySignupByToken,
  creditReferral,
  getTenantById,
} from "@/lib/tenant";
import { originFromHeaders } from "@/lib/http/origin";
import { tenantParamFromUrl, appendTenantParam } from "@/lib/http/tenantParam";
import { afterVerify } from "@/lib/waitlist/afterVerify";
import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { isSitesPageKeysEnabled, isSitesPublishEnabled, isSitesTestSignupsEnabled } from "@/lib/sites/flags";
import { previewLanding } from "@/lib/sites/pages/preview";
import { landingUrl, pageLanding, testLanding } from "@/lib/sites/pageLinks";
import { confirmTestSignup, isTestToken } from "@/lib/sites/testSignups";
import type { Signup } from "@/lib/types/signup";
import { brandPageAddresses } from "@/lib/sites/tagVerify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Double opt-in confirmation link (GET). Atomically verifies the signup, credits
 * the referrer (once), and redirects back to the hosted page with a status.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ campaignId: string }> },
) {
  const { campaignId } = await params;
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const origin = originFromHeaders(req.headers);
  const tenantId = tenantParamFromUrl(req.url);

  // Emit a RELATIVE Location: the browser resolves it against the public URL it
  // actually navigated to (the host in the confirmation email). This never
  // reflects a (spoofable) Host header, and — critically — avoids `req.url`,
  // which on App Hosting/Cloud Run is the internal bind (http://0.0.0.0:8080)
  // and would otherwise produce an unreachable Location. Carry the ?t= hint so
  // the hosted page resolves the same tenant on the shared platform host.
  const back = (param: string) =>
    new NextResponse(null, {
      // 303 See Other: this GET performed a side effect (verification); send the
      // client on to the result page with a plain GET.
      status: 303,
      headers: {
        Location: appendTenantParam(
          `/waitlist/${encodeURIComponent(campaignId)}?${param}`,
          tenantId,
        ),
      },
    });

  const ctx = await resolveTenantForRequest({ tenantId, origin }).catch(() => null);
  if (!ctx) return back("verify=invalid");

  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  if (!campaign) return back("verify=invalid");

  // A sign-up from a part on a brand's own page lands back on that page, while it is still on one of
  // the brand's verified domains (SITES_PAGE_KEYS_ENABLED). 303 with an absolute address on the brand's
  // own site, read from the record, never from the link.
  const allowedOrigins = async () => brandPageAddresses(await getTenantById(ctx.tenantId).catch(() => null));
  const toPage = async (pageUrl: string | null | undefined, referralToken: string | null) => {
    if (!pageUrl) return null;
    const page = pageLanding(pageUrl, await allowedOrigins());
    return page ? new NextResponse(null, { status: 303, headers: { Location: landingUrl(page, referralToken) } }) : null;
  };

  // A test's confirm link (SITES_TEST_SIGNUPS_ENABLED): confirmed in its own store, and nothing else.
  // Back to its page on a verified domain; for a page on a person's own computer, a small page with a
  // link back, never a redirect to an address anyone could have named.
  // A test from an idea page's preview (SITES_PUBLISH_ENABLED) goes back to that preview.
  if ((isSitesTestSignupsEnabled() || isSitesPublishEnabled()) && isTestToken(token)) {
    const confirmed = await confirmTestSignup(ctx, campaignId, token);
    if (confirmed.status === "invalid") return back("verify=invalid");
    const preview = isSitesPublishEnabled() ? previewLanding(confirmed.test.pageUrl, origin, campaignId) : null;
    if (preview) return new NextResponse(null, { status: 303, headers: { Location: preview } });
    const landing = testLanding(confirmed.test.pageUrl, await allowedOrigins(), confirmed.test.referralToken);
    if (!landing) return back("verify=invalid");
    if ("redirect" in landing) return new NextResponse(null, { status: 303, headers: { Location: landing.redirect } });
    return new NextResponse(landing.html, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
      },
    });
  }

  // A site sign-up confirms on the Confirm subscription page, never on a click
  // (LAUNCH_SITE_SIGNUPS_ENABLED): send its token there instead.
  if (isSiteSignupsEnabled() && token) {
    const rows = await forTenant(ctx)
      .signups.find({ where: [["campaignId", "==", campaignId], ["verificationToken", "==", token]], limit: 1 })
      .catch(() => []);
    if (rows[0]?.joinedVia === "site") {
      return new NextResponse(null, {
        status: 303,
        headers: {
          Location: appendTenantParam(
            `/waitlist/${encodeURIComponent(campaignId)}/confirm?token=${encodeURIComponent(token)}`,
            tenantId,
          ),
        },
      });
    }
  }

  const result = await verifySignupByToken(ctx, campaignId, token);

  if (result.status === "verified" && result.referredBySignupToken) {
    // The referee is now verified → credit the referrer (once).
    try {
      await creditReferral(
        ctx,
        campaign.id,
        result.referredBySignupToken,
        result.referralToken!,
        campaign.spotsToMoveUponReferral,
      );
    } catch (err) {
      console.warn(`referral credit on verify failed for ${campaign.id}:`, err);
    }
  }

  // Newly verified → push them into the marketing audience (best-effort). The
  // verification token is not cleared on verify, so it still resolves the row.
  let verifiedRow: Signup | undefined;
  if (result.status === "verified") {
    const rows = await forTenant(ctx)
      .signups.find({
        where: [
          ["campaignId", "==", campaignId],
          ["verificationToken", "==", token],
        ],
        limit: 1,
      })
      .catch(() => []);
    const signup = rows[0];
    verifiedRow = signup;
    // Audience sync, journey enrolment and the CRM contact: best-effort, and none
    // can break the verification redirect (src/lib/waitlist/afterVerify.ts).
    // Consent in one place (CONSENT_RECORD_ENABLED): agreed by the confirmation link, recorded
    // before the journey and the sync. Never fails it.
    if (signup) await afterVerify(ctx, campaign, signup, { consent: { source: "confirm_link" } });
  }

  if (result.status === "verified" || result.status === "already_verified") {
    // Carry the verified signup's (already-public) referral token so the hosted
    // landing can resolve the signup and render the FULL post-signup payoff —
    // referral link, share buttons, position, and the voice CTA — instead of a
    // bare "email confirmed" notice. Critical for embed signups, whose confirm
    // link is a top-level navigation off the customer's site onto our host.
    if (isSitesPageKeysEnabled()) {
      const row =
        verifiedRow ??
        (await forTenant(ctx)
          .signups.find({ where: [["campaignId", "==", campaignId], ["verificationToken", "==", token]], limit: 1 })
          .then((rows) => rows[0])
          .catch(() => undefined));
      const landed = await toPage(row?.pageUrl, result.referralToken ?? null);
      if (landed) return landed;
    }
    const rt = result.referralToken
      ? `&rt=${encodeURIComponent(result.referralToken)}`
      : "";
    return back(`verified=1${rt}`);
  }
  return back("verify=invalid");
}
