import { changeSegmentMembers, ensureTagSegment, lookupTagSegment, segmentMembers, tagSizes } from "@/lib/mailchimp/client";
import { weeklyTag } from "@/lib/mailchimp/sync";
import { resolveMailchimpConfig } from "@/lib/mailchimp/config";
import { mailchimpConfigCode } from "@/lib/mailchimp/connectable";
import type { ResolvedMailchimpConfig } from "@/lib/mailchimp/types";
import { forTenant, getTenantById } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import type { Workspace } from "@/lib/types/workspace";
import { normalizeNewsletterSettings } from "./settings";

/**
 * Who gets the brand's newsletter (Work task 57). Mailchimp can't send to "anyone on any of these
 * tags, and not the stop tag" in one go, so before each send the brand's newsletter tag is rebuilt
 * from the members of the ticked launches' weekly tags: everyone on any of them, each once, and
 * nobody else. The send then goes to that tag minus the stop tag, as weekly sends do.
 */

/** The brand's newsletter tag in Mailchimp. Ids only, never a person. */
export function newsletterTag(tenantId: string): string {
  return `newsletter-${tenantId}`.slice(0, 100);
}

export interface AudienceClient {
  lookupTagSegment: typeof lookupTagSegment;
  segmentMembers: typeof segmentMembers;
  ensureTagSegment: typeof ensureTagSegment;
  changeSegmentMembers: typeof changeSegmentMembers;
}

const mailchimp: AudienceClient = { lookupTagSegment, segmentMembers, ensureTagSegment, changeSegmentMembers };

export type NewsletterAudience =
  | { ok: true; segmentId: number; people: number; added: number; removed: number }
  /** no_lists: nothing ticked. nobody: the ticked lists hold nobody yet. unreadable: Mailchimp couldn't be read or changed. */
  | { ok: false; reason: "no_lists" | "nobody" | "unreadable" };

/**
 * Rebuild the brand's newsletter tag from the ticked launches' weekly tags, adding and removing in
 * batches. Refuses with nothing ticked or nobody on the lists, and changes nothing when any list
 * can't be read, so a half read never takes people off. Never throws.
 */
export async function syncNewsletterTag(
  cfg: ResolvedMailchimpConfig,
  tenantId: string,
  launchIds: readonly string[],
  client: AudienceClient = mailchimp,
): Promise<NewsletterAudience> {
  if (!launchIds.length) return { ok: false, reason: "no_lists" };
  try {
    const everyone = new Set<string>();
    for (const id of new Set(launchIds)) {
      const seg = await client.lookupTagSegment(cfg, weeklyTag(id));
      if (!seg.ok) return { ok: false, reason: "unreadable" };
      if (seg.id == null) continue;
      const members = await client.segmentMembers(cfg, seg.id);
      if (!members.ok || !members.data) return { ok: false, reason: "unreadable" };
      for (const email of members.data) everyone.add(email.trim().toLowerCase());
    }
    if (!everyone.size) return { ok: false, reason: "nobody" };

    const tag = await client.ensureTagSegment(cfg, newsletterTag(tenantId));
    if (!tag.ok || tag.data == null) return { ok: false, reason: "unreadable" };
    const current = await client.segmentMembers(cfg, tag.data);
    if (!current.ok || !current.data) return { ok: false, reason: "unreadable" };
    const now = new Set(current.data.map((e) => e.trim().toLowerCase()));
    const add = [...everyone].filter((e) => !now.has(e));
    const remove = [...now].filter((e) => !everyone.has(e));
    if (add.length || remove.length) {
      const changed = await client.changeSegmentMembers(cfg, tag.data, { add, remove });
      if (!changed.ok) return { ok: false, reason: "unreadable" };
    }
    return { ok: true, segmentId: tag.data, people: everyone.size, added: add.length, removed: remove.length };
  } catch (err) {
    console.error("[newsletter] rebuilding the newsletter tag failed", err);
    return { ok: false, reason: "unreadable" };
  }
}

/** The launches ticked in the newsletter's Settings that are still the brand's, in the order saved. */
export async function newsletterLaunchIds(ctx: TenantContext, ws: Pick<Workspace, "newsletter">, db?: FirestoreLike): Promise<string[]> {
  const ticked = normalizeNewsletterSettings(ws.newsletter).lists;
  if (!ticked.length) return [];
  const campaigns = await forTenant(ctx, db).campaigns.find({ limit: 500 });
  const mine = new Set(campaigns.filter((c) => !c.linkOnly).map((c) => c.id));
  return ticked.filter((id) => mine.has(id));
}

export interface ProblemDeps {
  db?: FirestoreLike;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  sizes?: typeof tagSizes;
}

/**
 * The order guard for the newsletter: would a send find anyone? Nothing ticked, or nobody on the
 * ticked lists yet, refuse now rather than at send time. A Mailchimp outage reads as fine: the
 * worker still refuses safely later.
 */
export async function newsletterAudienceProblem(ctx: TenantContext, ws: Pick<Workspace, "newsletter">, deps: ProblemDeps = {}): Promise<string | null> {
  const tenant = await (deps.loadTenant ?? ((id: string) => getTenantById(id, deps.db)))(ctx.tenantId).catch(() => null);
  const cfg = resolveMailchimpConfig(tenant);
  if (!cfg.ok) return mailchimpConfigCode(cfg.reason);
  const lists = await newsletterLaunchIds(ctx, ws, deps.db);
  if (!lists.length) return "newsletter_no_lists";
  const read = await (deps.sizes ?? tagSizes)(cfg.config, lists.map(weeklyTag)).catch(() => null);
  if (!read || !read.ok) return null;
  return Object.values(read.sizes).some((n) => n > 0) ? null : "newsletter_nobody";
}
