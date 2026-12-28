import { changeMailchimpConfig, getTenantById, getTenantsByMailchimpAudience } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { MailchimpTenantConfig, Tenant } from "@/lib/types/tenant";
import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { listAudiences, readAudience, type MailchimpAudience } from "./client";
import { deriveServerPrefix, resolveMailchimpConfig } from "./config";
import { isMailchimpConnectable } from "./connectable";
import { hasOwnMailchimpKey, readOwnMailchimpKey } from "./keyBox";
import { isMailchimpServerPrefix } from "./serverPrefix";
import type { MailchimpResult, ResolvedMailchimpConfig } from "./types";
import { hearsUnsubscribes, sharedUnsubscribesReach, stopHearingUnsubscribes, type HearsUnsubscribes } from "./unsubscribes";

/**
 * The brand's own Mailchimp account on Settings › Connections (MAILCHIMP_CONNECT_ENABLED, Work task
 * 57): is it connected and does it still work, which audiences a key can see, and disconnecting.
 * Saving stays with PUT /api/admin/settings/mailchimp, which proves the brand owns the audience.
 * The key is never returned.
 */

/** What asking Mailchimp said about the saved key and audience. */
export type MailchimpCheck =
  | "ok"
  /** Mailchimp refused the key: revoked, or past its year. */
  | "key_refused"
  /** The key works, but that audience is gone. */
  | "audience_gone"
  /** Mailchimp didn't answer, so nothing is known now. */
  | "unreadable"
  /** The key is saved but won't unlock on this copy. */
  | "key_locked";

export interface MailchimpConnectionView {
  /** This copy can keep a brand's key sealed, so it may ask for one. */
  configured: boolean;
  connected: boolean;
  check: MailchimpCheck | null;
  audience: MailchimpAudience | null;
  /** The audience saved, whatever the check says, so a new key starts from the same one. */
  audienceId: string | null;
  /**
   * Whether Mailchimp tells YouGrow about unsubscribes; null when it isn't known, or there is nothing
   * to say. On the shared account it is only ever not_set_up, when they don't reach this brand.
   */
  unsubscribes: HearsUnsubscribes | null;
  /** Without an account of its own, the brand's newsletters go out from the one this copy shares. */
  shared: boolean;
}

/** This copy's own address, for Mailchimp to call: the platform's, else this request's. */
export function mailchimpWebhookOrigin(req: Request): string {
  return platformOrigin() || originFromHeaders(req.headers);
}

/** Why a read failed: the key, the audience, or Mailchimp not answering. */
function checkOf(res: MailchimpResult): MailchimpCheck {
  if (res.ok) return "ok";
  if (res.status === 401 || res.status === 403) return "key_refused";
  if (res.status === 404) return "audience_gone";
  return "unreadable";
}

/** The account a brand's newsletters would use with its own key and audience taken away. */
function sharesAccount(tenant: Tenant | null): boolean {
  const without = { requiresOwnApiKey: tenant?.mailchimpConfig?.requiresOwnApiKey ?? false };
  const cfg = resolveMailchimpConfig(tenant ? { ...tenant, mailchimpConfig: without } : null);
  return cfg.ok && cfg.config.source === "shared";
}

/** What the row shows. Asks Mailchimp each time, so it never says Connected about a key that has expired. */
export async function mailchimpConnection(ctx: TenantContext, origin: string): Promise<MailchimpConnectionView> {
  const tenant = await getTenantById(ctx.tenantId);
  const view: MailchimpConnectionView = {
    configured: isMailchimpConnectable(),
    connected: false,
    check: null,
    audience: null,
    audienceId: tenant?.mailchimpConfig?.audienceId?.trim() || null,
    unsubscribes: null,
    shared: sharesAccount(tenant),
  };
  const cfg = resolveMailchimpConfig(tenant);
  if (!cfg.ok) return cfg.reason === "own_key_unreadable" ? { ...view, connected: true, check: "key_locked" } : { ...view, shared: false };
  if (cfg.config.source !== "tenant") return { ...view, unsubscribes: sharedUnsubscribesReach(ctx.tenantId) ? null : "not_set_up" };
  const [read, hears] = await Promise.all([readAudience(cfg.config), hearsUnsubscribes(cfg.config, origin)]);
  const check = checkOf(read);
  return {
    ...view,
    connected: true,
    check,
    audience: read.ok ? (read.data ?? null) : null,
    unsubscribes: check === "ok" ? hears : null,
  };
}

export type AudiencesResult =
  | { ok: true; audiences: MailchimpAudience[]; serverPrefix: string }
  | { ok: false; error: "own_key_required" | "not_a_key" | "key_refused" | "mailchimp_unreachable"; status: number };

/** The audiences a key can see: the key just pasted, else the one saved. Saves nothing. */
export async function mailchimpAudiences(ctx: TenantContext, pasted: string | undefined): Promise<AudiencesResult> {
  let apiKey = pasted?.trim() || null;
  let serverPrefix = apiKey ? deriveServerPrefix(apiKey) : null;
  if (!apiKey) {
    const tenant = await getTenantById(ctx.tenantId);
    const own = readOwnMailchimpKey(ctx.tenantId, tenant?.mailchimpConfig);
    apiKey = own.ok ? own.apiKey : null;
    if (!apiKey) return { ok: false, error: "own_key_required", status: 400 };
    serverPrefix = tenant?.mailchimpConfig?.serverPrefix?.trim() || deriveServerPrefix(apiKey);
  }
  // The key goes to this host, so only a Mailchimp data centre.
  if (!isMailchimpServerPrefix(serverPrefix)) return { ok: false, error: "not_a_key", status: 400 };
  const read = await listAudiences({ apiKey, serverPrefix });
  if (read.ok) return { ok: true, audiences: read.data ?? [], serverPrefix };
  return checkOf(read) === "key_refused"
    ? { ok: false, error: "key_refused", status: 400 }
    : { ok: false, error: "mailchimp_unreachable", status: 502 };
}

/** Whether two reads of a brand's Mailchimp settings hold the same account. */
export function sameMailchimpAccount(a: MailchimpTenantConfig | undefined, b: MailchimpTenantConfig | undefined): boolean {
  const of = (c: MailchimpTenantConfig | undefined) => JSON.stringify([c?.requiresOwnApiKey ?? false, c?.apiKey ?? null, c?.apiKeyEnc?.ct ?? null, c?.audienceId ?? null, c?.serverPrefix ?? null]);
  return of(a) === of(b);
}

/**
 * Stop hearing about unsubscribes in an audience the brand has left (best effort). The webhook is the
 * audience's, not the brand's, so it stays while another brand uses it or this copy shares it.
 * Call it after the save, so the brand itself no longer counts.
 */
export async function leaveAudience(cfg: ResolvedMailchimpConfig, origin: string): Promise<void> {
  if (cfg.audienceId === process.env.MAILCHIMP_AUDIENCE_ID?.trim()) return;
  const holders = await getTenantsByMailchimpAudience(cfg.audienceId).catch(() => null);
  if (!holders || holders.length) return;
  await stopHearingUnsubscribes(cfg, origin);
}

/**
 * Forget the brand's key and audience, then take YouGrow's webhook off the audience. Nothing else in
 * the Mailchimp account changes. A brand that must use its own account (requiresOwnApiKey) still
 * must; any other sends from the shared account next, so its stops are due there (stopsDue).
 */
export async function disconnectMailchimp(ctx: TenantContext, origin: string): Promise<{ ok: boolean }> {
  const tenant = await getTenantById(ctx.tenantId);
  if (!tenant) return { ok: false };
  if (!hasOwnMailchimpKey(tenant.mailchimpConfig) && !tenant.mailchimpConfig?.audienceId) return { ok: true };
  let left: MailchimpTenantConfig | undefined;
  await changeMailchimpConfig(ctx.tenantId, (now) => {
    left = now;
    return { requiresOwnApiKey: now?.requiresOwnApiKey ?? false, stopsDue: new Date().toISOString() };
  });
  const was = resolveMailchimpConfig({ ...tenant, mailchimpConfig: left });
  if (was.ok && was.config.source === "tenant") await leaveAudience(was.config, origin);
  return { ok: true };
}
