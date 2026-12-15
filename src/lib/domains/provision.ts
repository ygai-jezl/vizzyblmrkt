import { normalizeHost } from "./registrableDomain";
import { isReservedHost } from "./reservedHosts";
import { globalOriginConflict } from "./ownership";
import { addAllowedOrigin, dropPageTagClaim, getTenantById, getTenantsByPageTagOrigin, logDomainGrant, removeAllowedOrigin } from "@/lib/tenant";
import {
  registerRecaptchaDomain,
  type RegisterDomainResult,
} from "@/lib/security/recaptcha";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isLiveClaim, parsePageTagClaims } from "@/lib/types/pageTag";
import type { DomainOwnership } from "@/lib/types/tenant";

/**
 * Turn a proven-owned custom domain into a working widget host: add its origin to
 * tenant.allowedOrigins (host→tenant routing) AND register it on the reCAPTCHA
 * key (so signups pass the assessment). Ownership MUST already be proven by the
 * caller (email-match / DNS-TXT / Mandrill) — this re-asserts the non-negotiable
 * guards (reserved host, global uniqueness) as defence in depth, then performs
 * the two independent, idempotent provisioning steps. A reCAPTCHA failure does
 * NOT roll back the allowlist write — the result reports partial status so the UI
 * can show "routed, captcha pending" and retry.
 */
export interface ProvisionWebRoutingInput {
  tenantId: string;
  host: string;
  ownership: DomainOwnership;
  /** ISO timestamp (injected for deterministic tests). */
  now: string;
  db?: FirestoreLike;
  /** Override the reCAPTCHA registrar (tests). */
  registrar?: (host: string) => Promise<RegisterDomainResult>;
  /** The clock a release of tag holds reads at each drop (tests). */
  clock?: () => number;
}

export interface ProvisionWebRoutingResult {
  ok: boolean;
  /**
   * Hard-failure reason: "invalid_host" | "reserved_host" | "origin_conflict", or "tag_held" when
   * another brand holds the origin by a fresh tag proof and this proof is not a DNS record: the
   * caller asks for the DNS record instead (src/app/api/admin/account/domains/web-routing/route.ts).
   */
  reason?: string;
  origin?: string;
  allowedOriginsAdded?: boolean;
  recaptcha?: RegisterDomainResult;
  /** Other brands' page addresses proven by a tag on this origin, now dropped: DNS beats a tag. */
  tagHoldsReleased?: number;
}

/**
 * Whether another brand holds `origin` as a page address proven by a tag, with a fresh proof
 * (src/lib/types/pageTag.ts isLiveClaim). Only a weak proof (email_match, mandrill_dns) asks.
 */
async function liveTagHoldByOther(origin: string, tenantId: string, now: string, db?: FirestoreLike): Promise<boolean> {
  const nowMs = Date.parse(now);
  for (const other of await getTenantsByPageTagOrigin(origin, db)) {
    if (other.id === tenantId) continue;
    const claim = parsePageTagClaims(other.pageTagClaims).find((c) => c.origin === origin);
    if (claim && isLiveClaim(claim, nowMs)) return true;
  }
  return false;
}

/**
 * Take `origin` off every other brand that proved it by a tag (src/lib/tenant/pageTags.ts), with a
 * revoke line each, whatever SITES_TAG_VERIFY_ENABLED says. Only for `dns_txt`: a record carrying
 * this brand's own token on the domain's DNS beats a tag on its home page, so a tag never keeps an
 * origin from its DNS owner. Pages there stop working for those brands within a minute. A failure
 * here never undoes the grant: the tag holder's next weekly check finds the origin routed to
 * another brand and drops it then.
 */
async function releaseTagHolds(origin: string, tenantId: string, clock: () => number, db?: FirestoreLike): Promise<number> {
  let released = 0;
  try {
    for (const other of await getTenantsByPageTagOrigin(origin, db)) {
      if (other.id === tenantId) continue;
      // Stamped when the drop happens, not when the request began (a DNS lookup and the reCAPTCHA
      // call come between), so a tag check's grant line that came first always sorts first.
      const now = new Date(clock()).toISOString();
      const dropped = await dropPageTagClaim(other.id, { origin, now }, db);
      if (!dropped) continue;
      released += 1;
      if (dropped.wasProven) {
        await logDomainGrant({ tenantId: other.id, host: new URL(origin).hostname, action: "revoke", method: "page_tag", createdAt: now }, db);
      }
    }
  } catch (err) {
    console.warn(`[domains] releasing tag holds failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
  }
  return released;
}

function recaptchaSummary(r: RegisterDomainResult): string {
  if (!r.ok) return r.reason ?? "failed";
  if (r.alreadyPresent) return "already_present";
  if (r.skipped) return "skipped";
  return "added";
}

export async function provisionWebRouting(
  input: ProvisionWebRoutingInput,
): Promise<ProvisionWebRoutingResult> {
  const host = normalizeHost(input.host);
  if (!host) return { ok: false, reason: "invalid_host" };
  if (isReservedHost(host)) return { ok: false, reason: "reserved_host" };

  const origin = `https://${host}`;
  if (await globalOriginConflict(origin, input.tenantId, input.db)) {
    return { ok: false, reason: "origin_conflict" };
  }
  // Only a DNS record with this brand's own token is strong enough to take an origin off a brand
  // that proved it by a tag. An email address on the domain, or a sending domain verified on the
  // shared email account, is not: while another brand's tag proof is fresh, the caller asks for
  // the DNS record instead.
  const strong = input.ownership.method === "dns_txt";
  if (!strong && (await liveTagHoldByOther(origin, input.tenantId, input.now, input.db))) {
    return { ok: false, reason: "tag_held" };
  }

  const { added } = await addAllowedOrigin(input.tenantId, origin, input.db);
  // Ask again now that the origin is written: a tag proof that landed meanwhile either sees this
  // origin when it asks after its own write (src/lib/sites/pageAddresses.ts runCheck), or is seen
  // here. Either way a weak proof never ends up beside a fresh tag proof. Nothing is logged yet.
  if (!strong && (await liveTagHoldByOther(origin, input.tenantId, input.now, input.db))) {
    if (added) await removeAllowedOrigin(input.tenantId, origin, input.db);
    return { ok: false, reason: "tag_held" };
  }
  // Found already there: another enable of this brand's added it, and may have taken it back again
  // since, giving way to a tag proof. Then this one has nothing to grant either. This narrows that
  // race without closing it: two enables of one brand at once, with another brand's tag proof landing
  // between them, can still leave routing marked on with no origin; turning it off and on mends it.
  if (!strong && !added && !(await getTenantById(input.tenantId, input.db))?.allowedOrigins?.includes(origin)) {
    return { ok: false, reason: "tag_held" };
  }
  const registrar = input.registrar ?? registerRecaptchaDomain;
  const recaptcha = await registrar(host);

  await logDomainGrant(
    {
      tenantId: input.tenantId,
      host,
      action: "grant",
      method: input.ownership.method,
      actorUid: input.ownership.verifiedBy,
      recaptcha: recaptchaSummary(recaptcha),
      createdAt: input.now,
    },
    input.db,
  );

  const tagHoldsReleased = strong ? await releaseTagHolds(origin, input.tenantId, input.clock ?? Date.now, input.db) : 0;

  return { ok: true, origin, allowedOriginsAdded: added, recaptcha, ...(tagHoldsReleased ? { tagHoldsReleased } : {}) };
}

export interface RevokeWebRoutingInput {
  tenantId: string;
  host: string;
  now: string;
  actorUid?: string;
  db?: FirestoreLike;
}

/** Pull a custom domain's origin from allowedOrigins (web routing off) + audit. */
export async function revokeWebRouting(
  input: RevokeWebRoutingInput,
): Promise<{ removed: boolean }> {
  const host = normalizeHost(input.host);
  const origin = `https://${host}`;
  const { removed } = await removeAllowedOrigin(input.tenantId, origin, input.db);
  await logDomainGrant(
    {
      tenantId: input.tenantId,
      host,
      action: "revoke",
      actorUid: input.actorUid,
      createdAt: input.now,
    },
    input.db,
  );
  return { removed };
}
