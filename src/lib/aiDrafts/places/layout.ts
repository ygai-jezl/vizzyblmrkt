import { toPlainText } from "@/lib/search/text";
import { newlyApproved } from "@/lib/content/create/aiOriginals";
import type { TenantContext } from "@/lib/tenant/types";
import type { ContentPlan } from "@/lib/types/contentPlan";
import type { EmailBlock, EmailLayout } from "@/lib/types/emailLayout";
import { layoutDraftId, type DraftPart } from "@/lib/types/aiDraft";
import { isAiDraftsKeptEnabled } from "../flags";
import { pairDraft, type DraftDeps } from "../keep";

/**
 * A block's words and links: what a person reads or clicks, never its colours or sizes. The copy
 * block (role "copy") holds the email's own body, which Regenerate or a person rewrites under the
 * email's kind, so only where it sits counts here, never its words.
 */
function blockText(b: EmailBlock): string {
  switch (b.kind) {
    case "text":
      return b.role === "copy" ? "" : toPlainText(b.html, "html");
    case "heading":
      return toPlainText(b.html, "html");
    case "image":
      return [b.alt, b.src, b.href ?? ""].filter(Boolean).join(" ");
    case "button":
      return [b.label, b.href].filter(Boolean).join(" ");
    case "social":
      return b.links.map((l) => `${l.platform} ${l.url}`).join(" ");
    case "footer":
      return b.text;
    default:
      return "";
  }
}

/**
 * An email layout as parts (Work task 56): each block by its id, in order, with its words and
 * links (the copy block's place only), so a block moved reads as moved and a divider taken out as
 * removed. Pure.
 */
export function layoutParts(layout: Pick<EmailLayout, "blocks">): DraftPart[] {
  return layout.blocks.map((b) => ({ key: `block:${b.id}`, kind: b.kind, text: blockText(b) }));
}

/**
 * Pair the layout the AI made for each email this save approved with the email's layout as
 * approved. Only where the email kept at least one of the AI's blocks: a layout never applied
 * stays unanswered. Nothing with the switch off, and never throws.
 */
export async function pairApprovedLayouts(ctx: TenantContext, args: { before: ContentPlan; after: ContentPlan | null }, deps: DraftDeps = {}): Promise<number> {
  if (!isAiDraftsKeptEnabled()) return 0;
  let n = 0;
  try {
    for (const node of newlyApproved(args.before, args.after)) {
      if (node.type !== "email" || !node.layout) continue;
      const layout = node.layout;
      const pair = await pairDraft(
        ctx,
        { id: layoutDraftId(args.before.id, node.id), parts: () => layoutParts(layout), trigger: "approve", needsOverlap: true, ...(args.after?.updatedAt ? { keptBefore: args.after.updatedAt } : {}) },
        deps,
      );
      if (pair) n += 1;
    }
  } catch (err) {
    console.warn("[ai-drafts] pairing layouts failed:", err instanceof Error ? err.message.slice(0, 200) : "error");
  }
  return n;
}
