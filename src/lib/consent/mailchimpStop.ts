import { getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { resolveMailchimpConfig } from "@/lib/mailchimp/config";
import { changeSegmentMembers, ensureTagSegment, setTags } from "@/lib/mailchimp/client";
import { campaignTag, weeklyTag } from "@/lib/mailchimp/sync";
import type { MailchimpResult } from "@/lib/mailchimp/types";
import { decideWith, readConsentInputs, type ConsentInputs } from "@/lib/email/consentCheck";
import { isConsentCheckEnabled } from "./flags";

/**
 * Broadcasts through Mailchimp follow the consent record (piece F2, decision 7; CONSENT_CHECK_ENABLED).
 * Mailchimp never reads YouGrow's record, so each brand has a stop tag, `yg-stop-<brand id>` beside
 * its launches' `waitlist-<id>` and `weekly-<id>` tags, and every broadcast goes to its launch's tag
 * AND NOT the stop tag (src/lib/mailchimp/client.ts segmentOptsFor). Per brand, so a stop never
 * reaches another brand that shares an audience.
 *
 * - A stop (an unsubscribe from everything, a spam report, a hard bounce, an admin's Withdraw) adds
 *   the stop tag to the member.
 * - A new agreement (a sign-up, a confirm, an admin's Record that they agreed) takes it off again,
 *   and, so confirming again turns on only the place confirmed (decision 3), takes off the launch
 *   tags of every launch the record still stops. An address that bounced or reported spam keeps it.
 *
 * Best effort and never throws: the person's own action never fails on Mailchimp. Logs carry the
 * brand and the reason, never an address. Nothing happens while the check is off.
 */

/** The brand's stop tag: at most 100 characters, as Mailchimp's tag names are. */
export function stopTag(tenantId: string): string {
  return `yg-stop-${tenantId}`.slice(0, 100);
}

interface Deps {
  db?: FirestoreLike;
  /** Tests inject the Mailchimp call. */
  tag?: typeof setTags;
}

async function configFor(ctx: TenantContext, db?: FirestoreLike) {
  const tenant = await getTenantById(ctx.tenantId, ...(db ? [db] : [])).catch(() => null);
  const cfg = resolveMailchimpConfig(tenant);
  return cfg.ok ? cfg.config : null;
}

function warnIfFailed(ctx: TenantContext, what: string, r: MailchimpResult): void {
  if (!r.ok) console.warn(`[consent] Mailchimp ${what} failed tenant=${ctx.tenantId}: ${(r.reason ?? "error").slice(0, 80)}`);
}

/**
 * Stops gathered over one request (the Mandrill webhook's batch), put on Mailchimp once per brand
 * when it ends: one segment call per 500 addresses instead of one call per event, all under one
 * deadline. Whatever the deadline cuts off is caught by the re-tag script
 * (scripts/consent-mailchimp-retag.ts). Holds addresses only in memory, and never logs one.
 */
export class StopTagBatch {
  private readonly byBrand = new Map<string, { ctx: TenantContext; emails: Set<string> }>();

  add(ctx: TenantContext, email: string): void {
    const key = ctx.tenantId;
    const group = this.byBrand.get(key) ?? { ctx, emails: new Set<string>() };
    group.emails.add(email.trim().toLowerCase());
    this.byBrand.set(key, group);
  }

  /** How many addresses wait, across brands. */
  get size(): number {
    let n = 0;
    for (const g of this.byBrand.values()) n += g.emails.size;
    return n;
  }

  /** Tag every waiting address, per brand, within the deadline. Never throws. */
  async flush(opts: { deadlineMs?: number; db?: FirestoreLike } = {}): Promise<{ tagged: number; missed: number }> {
    const total = this.size;
    if (!total || !isConsentCheckEnabled()) {
      this.byBrand.clear();
      return { tagged: 0, missed: 0 };
    }
    let tagged = 0;
    const work = (async () => {
      for (const { ctx, emails } of this.byBrand.values()) {
        const cfg = await configFor(ctx, opts.db).catch(() => null);
        if (!cfg) continue;
        const segment = await ensureTagSegment(cfg, stopTag(ctx.tenantId));
        if (!segment.ok || segment.data == null) {
          console.warn(`[consent] Mailchimp stop tag unavailable tenant=${ctx.tenantId}: ${(segment.reason ?? "error").slice(0, 80)}`);
          continue;
        }
        const r = await changeSegmentMembers(cfg, segment.data, { add: [...emails] });
        if (r.ok) tagged += emails.size;
        else warnIfFailed(ctx, "stop tags", r);
      }
    })().catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, opts.deadlineMs ?? 5000)))]);
    if (timer) clearTimeout(timer);
    this.byBrand.clear();
    if (tagged < total) console.warn(`[consent] Mailchimp stop tags left for the re-tag script: ${total - tagged}`);
    return { tagged, missed: total - tagged };
  }
}

/** A stop on this address: the brand's stop tag goes on the member. */
export async function stopInMailchimp(ctx: TenantContext, email: string | null | undefined, deps: Deps = {}): Promise<void> {
  if (!email || !isConsentCheckEnabled()) return;
  try {
    const cfg = await configFor(ctx, deps.db);
    if (!cfg) return;
    warnIfFailed(ctx, "stop tag", await (deps.tag ?? setTags)(cfg, email, [{ name: stopTag(ctx.tenantId), status: "active" }]));
  } catch {
    console.warn(`[consent] Mailchimp stop tag failed tenant=${ctx.tenantId}`);
  }
}

/**
 * The tags a member should lose after a new agreement, from the record as it is now: the stop tag
 * once some marketing place lets email go, and each stopped launch's own tags. Null: change nothing
 * (the address is blocked, nothing stops them, or nothing lets email go yet). Pure.
 */
export function tagsAfterGrant(tenantId: string, inputs: ConsentInputs): Array<{ name: string; status: "inactive" }> | null {
  if (inputs.addressBlock) return null;
  const ideas = inputs.entries.filter((e) => e.purpose === "marketing_email" && e.scope.startsWith("idea:")).map((e) => e.scope.slice("idea:".length));
  const brand = inputs.entries.some((e) => e.purpose === "marketing_email" && e.scope === "brand");
  const stopped = inputs.stops.some((s) => s.stop === "brand" || s.stop === "marketing");
  if (!stopped) return null;
  const off = ideas.filter((id) => !decideWith(inputs, { purpose: "marketing_email", scope: `idea:${id}` }).ok);
  const anyOn = ideas.length > off.length || (brand && decideWith(inputs, { purpose: "marketing_email", scope: "brand" }).ok);
  if (!anyOn) return null;
  return [{ name: stopTag(tenantId), status: "inactive" }, ...off.flatMap((id) => [campaignTag(id), weeklyTag(id)]).map((name) => ({ name, status: "inactive" as const }))];
}

/** A new agreement for this address: the stop tag comes off, and the launches still stopped lose their tags. */
export async function grantInMailchimp(ctx: TenantContext, email: string | null | undefined, deps: Deps = {}): Promise<void> {
  if (!email || !isConsentCheckEnabled()) return;
  try {
    const [inputs] = await readConsentInputs(ctx, [{ email }], { db: deps.db });
    const tags = inputs ? tagsAfterGrant(ctx.tenantId, inputs) : null;
    if (!tags) return;
    const cfg = await configFor(ctx, deps.db);
    if (!cfg) return;
    warnIfFailed(ctx, "tags after agreeing", await (deps.tag ?? setTags)(cfg, email, tags));
  } catch {
    console.warn(`[consent] Mailchimp tags after agreeing failed tenant=${ctx.tenantId}`);
  }
}

/**
 * Whether the Mailchimp sync may set this address to subscribed with a launch's tag (with the check
 * on). A sync that comes with a new agreement (a sign-up, a confirm) is held back only by the
 * address's own block; any other (the weekly step) asks the record for that launch. Off: always.
 */
export async function syncAllowed(
  ctx: TenantContext,
  email: string,
  campaignId: string,
  opts: { withAgreement: boolean; db?: FirestoreLike },
): Promise<{ ok: true } | { ok: false; why: string }> {
  if (!isConsentCheckEnabled()) return { ok: true };
  const [inputs] = await readConsentInputs(ctx, [{ email }], { db: opts.db });
  if (!inputs) return { ok: true };
  if (inputs.addressBlock) return { ok: false, why: inputs.addressBlock === "spam" ? "spam" : "bounced" };
  if (opts.withAgreement) return { ok: true };
  const d = decideWith(inputs, { purpose: "marketing_email", scope: `idea:${campaignId}` });
  return d.ok ? { ok: true } : { ok: false, why: d.why ?? "never_agreed" };
}
