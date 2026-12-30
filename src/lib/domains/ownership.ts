import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { isMainBrand } from "@/lib/platform/mainBrand";
import { getTenantByOrigin, listDomainGrants, sendingDomainHeldElsewhere, type DomainGrantAudit } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { SenderDnsRecord, SenderDomain } from "@/lib/types/tenant";
import { heldDomain, isPublicEmailProvider, normalizeHost, sameHolder } from "./registrableDomain";
import { isReservedHost } from "./reservedHosts";

/**
 * Domain-ownership proofs that gate the web-routing capability (writing an origin
 * into tenant.allowedOrigins + the reCAPTCHA key). Two tiers, no universal DNS
 * burden:
 *  - email-match FAST PATH: the verified admin's email is on the claimed domain
 *    (the same holder's, and not a public provider's);
 *  - DNS-TXT fallback: the admin publishes our challenge record.
 * (A domain already email-verified via Mandrill DKIM/SPF is handled by the
 * caller as a third proof — publishing those records also proves DNS control.)
 */

export const DNS_CHALLENGE_PREFIX = "_vizzybl-challenge";
const DNS_CHALLENGE_VALUE_PREFIX = "vizzybl-site-verification";

export interface FastPathResult {
  ok: boolean;
  /** The domain the email matched on, for the audit trail. */
  evidence?: string;
  /** Why the fast path didn't apply (for diagnostics, never user-facing trust). */
  reason?: string;
}

/**
 * The email-match fast path. Requires a VERIFIED email on a domain of the same
 * holder as the claimed one, excluding public/free providers. Returns ok=false
 * (with a reason) when it doesn't apply — the caller then falls back to DNS-TXT.
 */
export function tryEmailFastPath(
  claimedHost: string,
  ctx: { email?: string; emailVerified?: boolean },
): FastPathResult {
  if (!ctx.email) return { ok: false, reason: "no_email" };
  if (ctx.emailVerified !== true) return { ok: false, reason: "email_unverified" };
  // After the last @: the part before it may hold one too, in quotes, and names nobody's domain.
  const emailDomain = ctx.email.slice(ctx.email.lastIndexOf("@") + 1);
  if (!emailDomain) return { ok: false, reason: "bad_email" };
  if (isPublicEmailProvider(emailDomain)) return { ok: false, reason: "public_provider" };
  if (!sameHolder(emailDomain, claimedHost)) {
    return { ok: false, reason: "domain_mismatch" };
  }
  return { ok: true, evidence: heldDomain(emailDomain) ?? undefined };
}

/** A fresh, unguessable DNS-TXT challenge token. */
export function issueDnsTxtToken(): string {
  return randomBytes(24).toString("hex");
}

/** The DNS-TXT record the admin must publish to prove ownership of `host`: on the name they hold, so they can. */
export function dnsChallengeRecord(
  host: string,
  token: string,
): { type: "TXT"; host: string; value: string } {
  const base = heldDomain(host) ?? normalizeHost(host);
  return {
    type: "TXT",
    host: `${DNS_CHALLENGE_PREFIX}.${base}`,
    value: `${DNS_CHALLENGE_VALUE_PREFIX}=${token}`,
  };
}

type TxtLookup = (name: string) => Promise<string[][]>;

/** A name's TXT records, with a short wait: the screens ask again, so a slow DNS server holds nobody up. */
const lookUpTxt: TxtLookup = (name) => new Resolver({ timeout: 3000, tries: 2 }).resolveTxt(name);

/** Resolve the challenge TXT and confirm it carries our token. */
export async function verifyDnsTxt(
  host: string,
  token: string,
  lookup: TxtLookup = lookUpTxt,
): Promise<{ ok: boolean; detail?: string }> {
  const rec = dnsChallengeRecord(host, token);
  try {
    const chunks = await lookup(rec.host);
    // Each TXT record is an array of strings that DNS may split; join per record.
    const found = chunks.some((parts) => parts.join("").trim() === rec.value);
    return found ? { ok: true } : { ok: false, detail: "txt_not_found" };
  } catch (err) {
    const code = (err as { code?: string }).code;
    return { ok: false, detail: code === "ENOTFOUND" || code === "ENODATA" ? "txt_not_found" : "dns_error" };
  }
}

/**
 * Global uniqueness guard: an origin may belong to at most one tenant. Returns
 * true when `origin` already routes to a DIFFERENT tenant (so claiming it would
 * hijack their traffic). Reuses the host→tenant registry query. A page address
 * another brand proved by a tag never blocks this stronger, DNS based proof:
 * provisionWebRouting takes such an address off that brand instead.
 */
export async function globalOriginConflict(
  origin: string,
  selfTenantId: string,
  db?: FirestoreLike,
): Promise<boolean> {
  const existing = db
    ? await getTenantByOrigin(origin, db)
    : await getTenantByOrigin(origin);
  return existing !== null && existing.id !== selfTenantId;
}

// ── Sending domains ─────────────────────────────────────────────────────────
//
// Every brand on a copy shares one account at the email provider, and its answer about a domain is
// for the whole account. "Verified" there means somebody published the domain's records: another
// brand, or whoever set this copy up. So a brand may only count that word as its own when nobody
// else could have earned it. Otherwise it shows a DNS record of its own first, the same one web
// routing asks for.

/** What the provider's "verified" is worth to one brand. */
export interface SendingProof {
  /** Whether it may count as this brand's. */
  counts: boolean;
  /** Where the brand's own record stands; absent when it needs none. */
  ownRecord?: NonNullable<SenderDomain["ownRecord"]>;
  /** A token issued just now for that record, to save with the domain. */
  token?: string;
}

/**
 * Whether the domain has counted as verified for this brand before. From then on the provider's word
 * is enough, so another brand adding the domain later never holds up the one that has it.
 */
export function sendingSettled(entry: Pick<SenderDomain, "status" | "verifiedAt"> | null | undefined): boolean {
  return entry?.status === "verified" || Boolean(entry?.verifiedAt);
}

/** The domain and every domain above it, up to the one its holder has: a.mail.acme.com, mail.acme.com, acme.com. */
function andAbove(domain: string): string[] {
  const names = [normalizeHost(domain)];
  const top = heldDomain(domain);
  while (top && names[0] !== top && names[0]!.includes(".")) names.unshift(names[0]!.slice(names[0]!.indexOf(".") + 1));
  return names;
}

/** Whether these names touch the copy's own: its web address, its reserved names, or where its own mail comes from. */
function isCopysOwn(names: readonly string[]): boolean {
  const from = (process.env.EMAIL_FROM ?? "").match(/@([^\s<>@]+)>?\s*$/)?.[1];
  return names.some((n) => isReservedHost(n) || (from !== undefined && n === normalizeHost(from)));
}

interface SendingQuestion {
  tenantId: string;
  domain: string;
  /** The brand's domain as it stands, or null while it is being added. */
  entry: SenderDomain | null;
  /** What the provider answered; "pending" when it couldn't be asked (src/lib/email/senderDomains.ts). */
  says: SenderDomain["status"];
}

/** Whether someone other than this brand could have earned the provider's "verified" on the domain. */
async function mayBeAnothers({ tenantId, domain, entry, says }: SendingQuestion, db?: FirestoreLike): Promise<boolean> {
  // Verified the first time the provider answers for this brand: its records were there before.
  if (says === "verified" && !entry?.lastCheckedAt) return true;
  // Asked as the domain is added, so the extra record is in the list from the start, and again as it
  // is about to count: a brand that added it in between is seen then.
  if (entry && says !== "verified") return false;
  const names = andAbove(domain);
  if (!isMainBrand(tenantId) && isCopysOwn(names)) return true;
  if (await sendingDomainHeldElsewhere(names, tenantId, db)) return true;
  // Another brand had it once. Or this one took this very domain off and added it again: it may have
  // been waiting for its own record then, and taking a domain off is no way around that.
  const tookOff = (g: DomainGrantAudit) => g.host === normalizeHost(domain) && g.action === "revoke" && g.use === "sending";
  return (await listDomainGrants(names, db)).some((g) => g.tenantId !== tenantId || tookOff(g));
}

/**
 * What the provider's word on `domain` is worth to this brand. Ask it AFTER the provider has
 * answered, so a brand that published the records is already on file when the others are looked at.
 * A lookup of the other brands that fails throws: nothing counts as verified on a check that didn't
 * run. Once a brand has been asked for its own record it is asked until the record is found.
 */
export async function sendingProof(question: SendingQuestion, deps: { db?: FirestoreLike; lookup?: TxtLookup } = {}): Promise<SendingProof> {
  const { entry, domain } = question;
  if (sendingSettled(entry)) return { counts: true };
  if (!entry?.ownRecord && !(await mayBeAnothers(question, deps.db))) return { counts: true };
  // Web routing may have found this very record already.
  if (entry?.ownRecord === "found" || entry?.ownership?.method === "dns_txt") return { counts: true, ownRecord: "found" };
  if (!entry?.dnsTxtToken) return { counts: false, ownRecord: "needed", token: issueDnsTxtToken() };
  const look = await verifyDnsTxt(domain, entry.dnsTxtToken, deps.lookup);
  if (look.ok) return { counts: true, ownRecord: "found" };
  return { counts: false, ownRecord: look.detail === "txt_not_found" ? "needed" : "unread" };
}

/**
 * The list of records to publish, with the brand's own as its last row when it needs one. Any older
 * own row goes first, so the list never holds two. No row when its token is gone: it was found then.
 */
export function withOwnRecord(records: readonly SenderDnsRecord[], domain: string, proof: Pick<SendingProof, "ownRecord" | "token">): SenderDnsRecord[] {
  const others = records.filter((r) => !r.host.startsWith(`${DNS_CHALLENGE_PREFIX}.`));
  if (!proof.ownRecord || !proof.token) return others;
  return [...others, { ...dnsChallengeRecord(domain, proof.token), valid: proof.ownRecord === "found" }];
}
