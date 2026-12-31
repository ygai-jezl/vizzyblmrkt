import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { getSenderConfig, mutateSenderConfig } from "@/lib/admin/senderConfig";
import { normalizeHost } from "@/lib/domains/registrableDomain";
import { isReservedHost } from "@/lib/domains/reservedHosts";
import {
  tryEmailFastPath,
  issueDnsTxtToken,
  dnsChallengeRecord,
  verifyDnsTxt,
} from "@/lib/domains/ownership";
import { provisionWebRouting, revokeWebRouting, type ProvisionWebRoutingResult } from "@/lib/domains/provision";
import type {
  DomainOwnership,
  EmailSenderConfig,
  SenderDomain,
} from "@/lib/types/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Enable / disable the WEB-ROUTING capability on a domain the tenant already
 * added in Account Settings → Domains. Enabling proves ownership (email-match
 * fast-path → Mandrill-verified → DNS-TXT challenge) and then auto-provisions the
 * origin into allowedOrigins + the reCAPTCHA key (see src/lib/domains/provision).
 * Kept separate from the email add/verify route so the two capabilities evolve
 * independently.
 */

const Body = z.object({ domain: z.string() });

async function requireCtx() {
  const ctx = await getAdminContext();
  return ctx?.userId ? ctx : null;
}

function findDomain(config: EmailSenderConfig, host: string): SenderDomain | undefined {
  return config.domains.find((d) => normalizeHost(d.domain) === host);
}

/**
 * Change this domain as it is saved now. A lookup or a reCAPTCHA call can come between reading it and
 * saving it, and the Domains page checks it again by itself meanwhile: writing back what was read
 * would undo that check. Returns it as saved, or undefined when it was removed.
 */
async function changeDomain(tenantId: string, host: string, change: (fresh: SenderDomain) => SenderDomain): Promise<SenderDomain | undefined> {
  const next = await mutateSenderConfig(tenantId, (cur) => ({
    ...cur,
    domains: cur.domains.map((d) => (normalizeHost(d.domain) === host ? change(d) : d)),
  }));
  return findDomain(next, host);
}

/** Enable web routing (prove ownership → provision). */
export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await requireCtx();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const host = normalizeHost(parsed.data.domain);
  if (!host) return NextResponse.json({ error: "invalid_domain" }, { status: 400 });
  if (isReservedHost(host)) {
    return NextResponse.json({ error: "reserved_domain" }, { status: 400 });
  }

  const config = await getSenderConfig(ctx.tenantId);
  const entry = findDomain(config, host);
  if (!entry) {
    return NextResponse.json({ error: "domain_not_added" }, { status: 404 });
  }
  if (entry.capabilities?.webRouting) {
    return NextResponse.json({ ok: true, domain: entry, alreadyEnabled: true });
  }

  const now = new Date().toISOString();

  // 1) Prove ownership (fast path, then Mandrill-verified, then DNS-TXT) and 2) provision
  //    allowedOrigins + reCAPTCHA (defence-in-depth re-checks inside). An email match or a domain
  //    verified for sending can't take an address off another brand that proved it by a tag
  //    (provision says "tag_held"): then the DNS-TXT record is asked for, as it is when neither
  //    applies, and that proof does take it.
  const fast = tryEmailFastPath(host, ctx);
  const weak: DomainOwnership | null = fast.ok
    ? { method: "email_match", verifiedAt: now, verifiedBy: ctx.userId!, evidence: fast.evidence }
    : entry.status === "verified" && !entry.doubtedAt
      ? // Publishing Mandrill's DKIM/ownership records already proved DNS control, unless its last look
        // didn't find them (src/lib/domains/look.ts).
        { method: "mandrill_dns", verifiedAt: now, verifiedBy: ctx.userId!, evidence: "mandrill" }
      : null;

  let proved: { ownership: DomainOwnership; result: ProvisionWebRoutingResult } | null = null;
  if (weak) {
    const result = await provisionWebRouting({ tenantId: ctx.tenantId, host, ownership: weak, now });
    if (result.ok || result.reason !== "tag_held") proved = { ownership: weak, result };
  }
  if (!proved) {
    // DNS-TXT challenge: issue on first ask, verify on the follow-up.
    const token = entry.dnsTxtToken;
    if (!token) {
      const issued = issueDnsTxtToken();
      const saved = await changeDomain(ctx.tenantId, host, (d) => ({ ...d, dnsTxtToken: d.dnsTxtToken ?? issued }));
      return NextResponse.json({
        ok: false,
        needsDns: true,
        reason: weak ? "tag_held" : fast.reason,
        record: dnsChallengeRecord(host, saved?.dnsTxtToken ?? issued),
      });
    }
    const verified = await verifyDnsTxt(host, token);
    if (!verified.ok) {
      return NextResponse.json({
        ok: false,
        needsDns: true,
        reason: verified.detail ?? "txt_not_found",
        record: dnsChallengeRecord(host, token),
      });
    }
    const ownership: DomainOwnership = { method: "dns_txt", verifiedAt: now, verifiedBy: ctx.userId!, evidence: dnsChallengeRecord(host, token).host };
    proved = { ownership, result: await provisionWebRouting({ tenantId: ctx.tenantId, host, ownership, now }) };
  }

  const { ownership, result } = proved;
  if (!result.ok) {
    return NextResponse.json({ error: "provision_failed", reason: result.reason }, { status: 400 });
  }

  // 3) Persist the capability + ownership on the domain entry.
  const enabled = (d: SenderDomain): SenderDomain => ({
    ...d,
    ownership,
    capabilities: { email: d.capabilities?.email ?? false, webRouting: true },
    // Sending may be waiting for this very record: then its token stays (sendingProof).
    dnsTxtToken: d.ownRecord ? d.dnsTxtToken : undefined,
    revokedAt: undefined,
  });
  const updated = (await changeDomain(ctx.tenantId, host, enabled)) ?? enabled(entry);

  return NextResponse.json({
    ok: true,
    domain: updated,
    provisioning: { origin: result.origin, recaptcha: result.recaptcha },
  });
}

/** Disable web routing (pull origin from allowedOrigins). */
export async function DELETE(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await requireCtx();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const host = normalizeHost(parsed.data.domain);
  const config = await getSenderConfig(ctx.tenantId);
  const entry = findDomain(config, host);
  if (!entry) return NextResponse.json({ error: "domain_not_added" }, { status: 404 });

  const now = new Date().toISOString();
  await revokeWebRouting({ tenantId: ctx.tenantId, host, now, actorUid: ctx.userId });

  const disabled = (d: SenderDomain): SenderDomain => ({
    ...d,
    capabilities: { email: d.capabilities?.email ?? false, webRouting: false },
    revokedAt: now,
  });
  return NextResponse.json({ ok: true, domain: (await changeDomain(ctx.tenantId, host, disabled)) ?? disabled(entry) });
}
