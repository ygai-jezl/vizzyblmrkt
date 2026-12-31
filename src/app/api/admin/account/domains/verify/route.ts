import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { getSenderConfig, normalizeDomain } from "@/lib/admin/senderConfig";
import { lookAtDomain } from "@/lib/domains/look";
import { isDomainRecordChecksEnabled } from "@/lib/email/flags";
import { mandrillConfigured } from "@/lib/email/senderDomains";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `background: true` marks an unattended auto-poll (vs an explicit Verify click). */
const VerifySchema = z.object({ domain: z.string(), background: z.boolean().optional() });

/**
 * Look at one of the brand's sending domains again and save what the email provider says
 * (lookAtDomain in src/lib/domains/look.ts, where the rules are). When the provider isn't configured,
 * returns the domain unchanged with a clear reason so the UI can explain why live verification is
 * unavailable.
 */
export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = VerifySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const domain = normalizeDomain(parsed.data.domain);

  const config = await getSenderConfig(ctx.tenantId);
  const entry = config.domains.find((d) => d.domain === domain);
  if (!entry) {
    return NextResponse.json({ error: "domain_not_found" }, { status: 404 });
  }
  const recordChecks = isDomainRecordChecksEnabled();

  if (!mandrillConfigured()) {
    return NextResponse.json({
      ok: false,
      reason: "provider_not_configured",
      domains: config.domains,
      providerConfigured: false,
      recordChecks,
    });
  }

  // Background auto-polls come every 30 s: the ownership key's extra call is only for a press of Verify.
  const look = await lookAtDomain({ tenantId: ctx.tenantId, entry, newKey: !parsed.data.background, actorUid: ctx.userId });
  return NextResponse.json({ ...look, providerConfigured: true, recordChecks });
}
