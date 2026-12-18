import { contentHash } from "@/lib/search/text";
import type { SearchSource, SearchStub } from "@/lib/search/types";
import type { WhatsNewDraft } from "@/lib/types/whatsNew";

/**
 * What's new in brand search (kind `whats_new`, "What's new", Work task 39): a product's approved
 * sections, their heading and lines only, linking to the product. Never a draft, a pull request's
 * description or its evidence. The sweep lists the approved drafts while NEWSLETTER_WHATS_NEW_ENABLED
 * is on; off, it lists none, so it removes any that were indexed.
 */

export const whatsNewUrl = (connectionId: string) => `/admin/products/${connectionId}?tab=settings#whats-new`;

/** An approved section as a search source, or null for one that isn't approved or has no lines. Pure. */
export function whatsNewSource(draft: WhatsNewDraft, productName: string): SearchSource | null {
  if (draft.status !== "approved" || !draft.lines.length) return null;
  const day = draft.window.to.slice(0, 10);
  const body = draft.lines.map((l) => `${l.title}: ${l.text}`).join("\n");
  return { kind: "whats_new", ref: draft.id, title: `${draft.heading}, ${productName || "product"}, ${day}`.slice(0, 200), body, url: whatsNewUrl(draft.connectionId) };
}

/** The sweep's view of an approved section: its version changes with every edit. */
export function whatsNewStub(draft: WhatsNewDraft, productName: string): SearchStub | null {
  if (draft.status !== "approved" || !draft.lines.length) return null;
  return {
    kind: "whats_new",
    ref: draft.id,
    version: contentHash("whats_new", draft.id, draft.updatedAt, productName),
    load: async () => whatsNewSource(draft, productName),
  };
}
