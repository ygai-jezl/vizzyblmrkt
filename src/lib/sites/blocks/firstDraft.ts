import { getMessage } from "@/lib/i18n/messages";
import { brandLookKey } from "@/lib/looks/looks";
import type { PageLookKey } from "@/lib/looks/keys";
import type { Campaign } from "@/lib/types/campaign";
import { BLOCK_LIMITS, PageDraftSchema, type PageDraft } from "./schema";
import { fit } from "./starting";

/**
 * Make a page's first draft (learning line page_first_draft): a fixed mapping from what the idea
 * already says, with no model call and no credits. Hero takes the idea's heading, its product name
 * above it when that differs, and its join button words; the line under the heading starts empty,
 * since an idea has no description written for visitors. The idea a founder's sentence started is
 * the one that has: that sentence, which their brand's record keeps until this page has it
 * (src/lib/signupLinks/firstIdea.ts). Waitlist and Count take the page language's default words;
 * Proof and FAQ start empty, so they stay hidden until filled; the footer takes the brand's name.
 * The look is the brand's, else Clean.
 */
export function firstDraft(
  campaign: Pick<Campaign, "waitlistName" | "productName" | "configurationStyleJson" | "hideCounts" | "fromSignup">,
  tenant: { tenantName?: string | null; look?: { key?: unknown } | null; signupLink?: { making?: string } } | null,
  locale: string,
): PageDraft {
  const t = (key: string) => getMessage(locale, key);
  const heading = fit(campaign.waitlistName, BLOCK_LIMITS.heading);
  const product = fit(campaign.productName ?? "", BLOCK_LIMITS.eyebrow);
  const look: PageLookKey = brandLookKey(tenant) ?? "clean";
  return PageDraftSchema.parse({
    look,
    blocks: [
      {
        id: "hero",
        kind: "hero",
        eyebrow: product && product.toLowerCase() !== heading.toLowerCase() ? product : "",
        heading,
        lede: campaign.fromSignup ? fit(tenant?.signupLink?.making ?? "", BLOCK_LIMITS.lede) : "",
        button: fit(campaign.configurationStyleJson.joinButtonLabel || t("widget.signup.joinCta"), BLOCK_LIMITS.button),
      },
      { id: "waitlist", kind: "waitlist", heading: t("page.waitlist.heading"), line: t("page.waitlist.line") },
      { id: "count", kind: "count", hidden: campaign.hideCounts, line: t("page.count.line") },
      { id: "proof", kind: "proof", hidden: false, quotes: [] },
      { id: "faq", kind: "faq", hidden: false, items: [] },
      { id: "footer", kind: "footer", line: fit(tenant?.tenantName ?? "", BLOCK_LIMITS.footerLine), contact: "" },
    ],
  });
}
