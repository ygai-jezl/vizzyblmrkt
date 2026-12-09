import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant } from "@/lib/tenant";
import { isConsentCheckEnabled } from "@/lib/consent/flags";
import { ideaReach } from "@/lib/consent/reach";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };

/**
 * Before a broadcast (CONSENT_CHECK_ENABLED): how many of the launch's confirmed sign-ups the
 * consent record lets it reach, and why not for the rest. Same origin, the switch (503 while it is
 * off), a session, then the launch (404 for another brand's). Members read it too. Counts only,
 * never a person.
 */
export async function GET(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isConsentCheckEnabled()) return NextResponse.json({ error: "consent_check_disabled" }, { status: 503, headers: noStore });
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  const { campaignId } = await params;
  const campaign = await forTenant(ctx).campaigns.getById(campaignId);
  if (!campaign) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
  return NextResponse.json({ reach: await ideaReach(ctx, campaign.id) }, { headers: noStore });
}
