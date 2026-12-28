import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import {
  getSenderConfig,
  mutateSenderConfig,
  normalizeDomain,
} from "@/lib/admin/senderConfig";
import {
  addSendingDomain,
  applyRecordValidity,
  checkPublishedRecords,
  checkSendingDomain,
  senderDnsRecords,
  mandrillConfigured,
} from "@/lib/email/senderDomains";
import { isDomainRecordChecksEnabled } from "@/lib/email/flags";
import { sendingProof, sendingSettled, withOwnRecord } from "@/lib/domains/ownership";
import { logDomainGrant } from "@/lib/tenant";
import type { SenderDomain } from "@/lib/types/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `background: true` marks an unattended auto-poll (vs an explicit Verify click). */
const VerifySchema = z.object({ domain: z.string(), background: z.boolean().optional() });

/**
 * Re-run the provider's DKIM/SPF checks for a domain and persist the verdict.
 * With EMAIL_DOMAIN_RECORD_CHECKS_ENABLED, SPF and DMARC are also looked up in DNS
 * so each row gets a real tick (the domain's status stays the provider's verdict).
 * The provider's account is shared by every brand, so its first "verified" counts for this brand
 * only when nobody else here could have earned it, or once the brand's own record is found
 * (sendingProof in src/lib/domains/ownership.ts). From then on the provider's word is enough. It is
 * still the provider's word: while it says pending, so does the domain.
 * When the provider isn't configured, returns the domain unchanged with a clear
 * reason so the UI can explain why live verification is unavailable.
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
  const target = config.domains.find((d) => d.domain === domain);
  if (!target) {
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

  // Only senders/add-domain mints the ownership token; backfill it for legacy
  // domains added before a provider existed. Skip it on background auto-polls —
  // those run check-domain (which also returns the token) every tick, so reserve
  // the extra add-domain round-trip for an explicit Verify click and avoid
  // hammering the provider for a domain that never gets a key.
  let verifyTxtKey = target.verifyTxtKey;
  if (!verifyTxtKey && !parsed.data.background) {
    const added = await addSendingDomain(domain);
    verifyTxtKey = added.verifyTxtKey;
  }

  const [checked, published] = await Promise.all([
    checkSendingDomain(domain),
    recordChecks ? checkPublishedRecords(domain) : Promise.resolve(undefined),
  ]);
  verifyTxtKey = verifyTxtKey ?? checked.verifyTxtKey;
  // After the provider's answer, never beside it (see sendingProof).
  const proof = await sendingProof({ tenantId: ctx.tenantId, domain, entry: target, says: checked.status });
  const now = new Date().toISOString();
  // About to count for the first time: on the log before it does, so no grant goes unrecorded.
  if (checked.status === "verified" && proof.counts && !sendingSettled(target)) {
    await logDomainGrant({
      tenantId: ctx.tenantId,
      host: domain,
      action: "grant",
      use: "sending",
      method: proof.ownRecord ? "dns_txt" : "mandrill_dns",
      actorUid: ctx.userId,
      createdAt: now,
    });
  }

  // Atomic per-domain write: re-find the domain in the FRESH config so a
  // concurrent writer (e.g. the web-routing DNS challenge persisting dnsTxtToken,
  // or another verify tick) isn't clobbered by a stale full-array overwrite.
  const next = await mutateSenderConfig(ctx.tenantId, (cur) => {
    const fresh = cur.domains.find((d) => d.domain === domain);
    // Removed meanwhile, or removed and added again: this check was for the one before.
    if (!fresh || fresh.addedAt !== target.addedAt) return cur;
    const settled = sendingSettled(fresh);
    const ownRecord = fresh.ownRecord === "found" ? fresh.ownRecord : (proof.ownRecord ?? fresh.ownRecord);
    const token = fresh.dnsTxtToken ?? proof.token;
    // What the provider last said. One that couldn't be asked changes nothing but the note, so a
    // timeout never stops a verified domain from sending.
    const said = checked.ok
      ? {
          status: checked.status === "verified" && !settled && !proof.counts ? ("pending" as const) : checked.status,
          dkimValid: checked.dkimValid,
          spfValid: checked.spfValid,
          lastCheckedAt: now,
        }
      : {};
    // Regenerate from scratch so legacy single-TXT DKIM rows heal to the CNAME set.
    const records = checked.ok ? applyRecordValidity(senderDnsRecords(domain, verifyTxtKey), checked, published) : fresh.records;
    const updated: SenderDomain = {
      ...fresh,
      ...said,
      records: withOwnRecord(records, domain, { ownRecord, token }),
      ...(ownRecord ? { ownRecord, dnsTxtToken: token } : {}),
      ...(verifyTxtKey ? { verifyTxtKey } : {}),
      ...(checked.detail ? { detail: checked.detail } : { detail: undefined }),
    };
    if (updated.status === "verified" || settled) updated.verifiedAt = fresh.verifiedAt ?? now;
    return { ...cur, domains: cur.domains.map((d) => (d.domain === domain ? updated : d)) };
  });

  return NextResponse.json({
    ok: checked.ok,
    reason: checked.detail,
    domains: next.domains,
    providerConfigured: true,
    recordChecks,
  });
}
