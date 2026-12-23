import { changeSegmentMembers, ensureTagSegment, lookupTagSegment, segmentMembers } from "@/lib/mailchimp/client";
import { weeklyTag } from "@/lib/mailchimp/sync";
import type { ResolvedMailchimpConfig } from "@/lib/mailchimp/types";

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
