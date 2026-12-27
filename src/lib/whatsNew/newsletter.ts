import { forTenant, getTenantById } from "@/lib/tenant";
import { brandHasWhatsNew } from "./access";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isWhatsNewOn } from "@/lib/types/whatsNew";
import { insertSection } from "./section";
import { listDrafts } from "./store";

/**
 * A product's approved What's new section, for a newsletter (Work task 39, piece 2). Only with the
 * switch on, the product connected (a custom product, not revoked) and its setting on, and only a
 * section a person approved in the last SECTION_FRESH_DAYS. The section goes in word for word: no
 * writer ever sees it, so its meaning can't change on the way.
 */

/** How old an approved section may be and still go into a newsletter. */
export const SECTION_FRESH_DAYS = 14;

export interface ApprovedSection {
  draftId: string;
  markdown: string;
  approvedAt: string;
}

export interface SectionDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** Called when the section couldn't be read, so a caller can say so instead of "none approved". */
  onUnreadable?: () => void;
}

/**
 * The product's newest section approved in the last SECTION_FRESH_DAYS, or null: none for a brand
 * without whats_new (brandHasWhatsNew), even one approved while it had it. Never throws.
 */
export async function approvedSectionFor(ctx: TenantContext, connectionId: string | null | undefined, deps: SectionDeps = {}): Promise<ApprovedSection | null> {
  if (!connectionId) return null;
  try {
    if (!(await brandHasWhatsNew(ctx, (id) => getTenantById(id, deps.db)))) return null;
    const conn = await forTenant(ctx, deps.db).productConnections.getById(connectionId);
    if (!conn || conn.kind !== "custom" || conn.status === "revoked" || !isWhatsNewOn(conn)) return null;
    const since = new Date((deps.now?.() ?? new Date()).getTime() - SECTION_FRESH_DAYS * 86_400_000).toISOString();
    const drafts = await listDrafts(ctx, connectionId, { db: deps.db });
    const approved = drafts
      .filter((d) => d.status === "approved" && d.approvedAt && d.approvedAt >= since && d.markdown.trim())
      .sort((a, b) => (a.approvedAt! < b.approvedAt! ? 1 : -1))[0];
    return approved ? { draftId: approved.id, markdown: approved.markdown, approvedAt: approved.approvedAt! } : null;
  } catch (err) {
    console.error("[whats new] reading the approved section failed", err);
    deps.onUnreadable?.();
    return null;
  }
}

/** Whether a product can give a newsletter What's new: one of this brand's custom products, not revoked. */
export async function isWhatsNewProduct(ctx: TenantContext, connectionId: string, deps: SectionDeps = {}): Promise<boolean> {
  const conn = await forTenant(ctx, deps.db).productConnections.getById(connectionId).catch(() => null);
  return !!conn && conn.kind === "custom" && conn.status !== "revoked";
}

/** `body` with the section after its opening, or null when that would pass `maxChars`. Pure. */
export function bodyWithSection(body: string, markdown: string, maxChars: number): string | null {
  const next = insertSection(body, markdown);
  return next.length <= maxChars ? next : null;
}
