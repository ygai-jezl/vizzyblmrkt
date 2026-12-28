import { changeMailchimpConfig, forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { resolveMailchimpConfig } from "@/lib/mailchimp/config";
import { isMailchimpConnectEnabled } from "@/lib/mailchimp/flags";
import { changeSegmentMembers, ensureTagSegment, memberTags, setTags } from "@/lib/mailchimp/client";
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
 * brand and the reason, never an address. Nothing happens while the check is off. While brands
 * connect their own account (MAILCHIMP_CONNECT_ENABLED), a stop that didn't reach Mailchimp is noted
 * (stopsDue), and the brand's next broadcast puts it there first (mailchimpCatchUp.ts).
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
  // A read that fails throws: without the brand's record this would be the shared account.
  const tenant = await getTenantById(ctx.tenantId, ...(db ? [db] : []));
  const cfg = resolveMailchimpConfig(tenant);
  return cfg.ok ? cfg.config : null;
}

/** A stop that didn't reach Mailchimp (no answer, a key that won't open): the brand's next broadcast catches up first. */
async function stopsAreDue(ctx: TenantContext, db?: FirestoreLike): Promise<void> {
  if (!isMailchimpConnectEnabled()) return;
  await changeMailchimpConfig(
    ctx.tenantId,
    (now) => ({ requiresOwnApiKey: false, ...now, stopsDue: new Date().toISOString() }),
    ...(db ? [db] : []),
  ).catch(() => console.warn(`[consent] couldn't note a stop for Mailchimp tenant=${ctx.tenantId}`));
}

function warnIfFailed(ctx: TenantContext, what: string, r: MailchimpResult): void {
  if (!r.ok) console.warn(`[consent] Mailchimp ${what} failed tenant=${ctx.tenantId}: ${(r.reason ?? "error").slice(0, 80)}`);
}

/**
 * Stops gathered over one request (the Mandrill webhook's batch), put on Mailchimp once per brand
 * when it ends: one segment call per 500 addresses instead of one call per event, all under one
 * deadline. Whatever the deadline cuts off is caught before the brand's next broadcast
 * (stopsAreDue), or by the re-tag script (scripts/consent-mailchimp-retag.ts). Holds addresses only in memory, and never logs one.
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
    const missed = new Map([...this.byBrand].map(([id, g]) => [id, g.ctx] as const));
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
        if (r.ok) {
          tagged += emails.size;
          missed.delete(ctx.tenantId);
        } else warnIfFailed(ctx, "stop tags", r);
      }
    })().catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([work, new Promise<void>((resolve) => (timer = setTimeout(resolve, opts.deadlineMs ?? 5000)))]);
    if (timer) clearTimeout(timer);
    this.byBrand.clear();
    await Promise.all([...missed.values()].map((ctx) => stopsAreDue(ctx, opts.db)));
    if (tagged < total) console.warn(`[consent] Mailchimp stop tags left for the re-tag script: ${total - tagged}`);
    return { tagged, missed: total - tagged };
  }
}

/** A stop on this address: the brand's stop tag goes on the member. */
export async function stopInMailchimp(ctx: TenantContext, email: string | null | undefined, deps: Deps = {}): Promise<void> {
  if (!email || !isConsentCheckEnabled()) return;
  let reached = false;
  try {
    const cfg = await configFor(ctx, deps.db);
    if (cfg) {
      const r = await (deps.tag ?? setTags)(cfg, email, [{ name: stopTag(ctx.tenantId), status: "active" }]);
      warnIfFailed(ctx, "stop tag", r);
      // Not found: they aren't in the audience, so there is nobody to stop there.
      reached = r.ok || r.status === 404;
    }
  } catch {
    console.warn(`[consent] Mailchimp stop tag failed tenant=${ctx.tenantId}`);
  }
  if (!reached) await stopsAreDue(ctx, deps.db);
}

/** A launch tag: `waitlist-<id>` or `weekly-<id>`, and its launch's id. */
const LAUNCH_TAG = /^(?:waitlist|weekly)-(.+)$/;
export const launchIdOfTag = (name: string): string | null => LAUNCH_TAG.exec(name)?.[1] ?? null;

/** Whether any of the brand's marketing places lets email go now: all of it, or one idea. */
function anyMarketingOn(inputs: ConsentInputs, ideas: Iterable<string> = []): boolean {
  if (decideWith(inputs, { purpose: "marketing_email", scope: "brand" }).ok) return true;
  const fromRecord = inputs.entries.filter((e) => e.purpose === "marketing_email" && e.scope.startsWith("idea:")).map((e) => e.scope.slice("idea:".length));
  return [...fromRecord, ...ideas].some((id) => decideWith(inputs, { purpose: "marketing_email", scope: `idea:${id}` }).ok);
}

/** Whether the record stops them for all of the brand's marketing: their address's block, or a stop with nothing on since. */
export function stoppedBrandWide(inputs: ConsentInputs): boolean {
  if (inputs.addressBlock) return true;
  const stopped = inputs.stops.some((s) => s.stop === "brand" || s.stop === "marketing");
  return stopped && !anyMarketingOn(inputs);
}

/**
 * The tag changes that bring one member in line with the record (F2, decision 7), from the tags
 * Mailchimp holds for them: every launch tag of this brand (`ours`: its launch ids) the record
 * doesn't allow goes inactive; the brand's stop tag comes off once some marketing place is on, and
 * goes on while the record stops them brand-wide. An address that bounced or reported spam keeps
 * the stop tag. Null: nothing to change. Pure.
 */
export function reconcileTags(
  tenantId: string,
  inputs: ConsentInputs,
  memberTags: readonly string[],
  ours: ReadonlySet<string>,
): Array<{ name: string; status: "active" | "inactive" }> | null {
  const stop = stopTag(tenantId);
  const has = new Set(memberTags);
  const changes: Array<{ name: string; status: "active" | "inactive" }> = [];
  if (inputs.addressBlock) return has.has(stop) ? null : [{ name: stop, status: "active" }];
  const theirs = memberTags.map(launchIdOfTag).filter((id): id is string => !!id && ours.has(id));
  for (const name of memberTags) {
    const id = launchIdOfTag(name);
    if (!id || !ours.has(id)) continue;
    if (!decideWith(inputs, { purpose: "marketing_email", scope: `idea:${id}` }).ok) changes.push({ name, status: "inactive" });
  }
  if (stoppedBrandWide(inputs)) {
    if (!has.has(stop)) changes.unshift({ name: stop, status: "active" });
  } else if (has.has(stop) && anyMarketingOn(inputs, theirs)) {
    changes.unshift({ name: stop, status: "inactive" });
  }
  return changes.length ? changes : null;
}

/**
 * A new agreement for this address: its tags are read from Mailchimp and brought in line with the
 * record (reconcileTags): the stop tag comes off once something is on, and every launch tag of the
 * brand the record still stops goes inactive, so confirming again turns on only what was confirmed.
 */
export async function grantInMailchimp(ctx: TenantContext, email: string | null | undefined, deps: Deps = {}): Promise<void> {
  if (!email || !isConsentCheckEnabled()) return;
  try {
    const [inputs] = await readConsentInputs(ctx, [{ email }], { db: deps.db });
    if (!inputs) return;
    const cfg = await configFor(ctx, deps.db);
    if (!cfg) return;
    const tags = await memberTags(cfg, email);
    if (!tags.ok) return warnIfFailed(ctx, "tags read", tags);
    const names = tags.data ?? [];
    const repo = forTenant(ctx, deps.db).campaigns;
    const ids = [...new Set(names.map(launchIdOfTag).filter((id): id is string => !!id))];
    const found = await Promise.all(ids.map(async (id) => ((await repo.getById(id).catch(() => null)) ? id : null)));
    const changes = reconcileTags(ctx.tenantId, inputs, names, new Set(found.filter((id): id is string => !!id)));
    if (!changes) return;
    warnIfFailed(ctx, "tags after agreeing", await (deps.tag ?? setTags)(cfg, email, changes));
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
