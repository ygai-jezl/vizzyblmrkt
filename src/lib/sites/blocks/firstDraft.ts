import { getMessage } from "@/lib/i18n/messages";
import { claimsSaid, standsOf } from "@/lib/ideas/claimWords";
import { offerToTell } from "@/lib/ideas/offer";
import { brandLookKey } from "@/lib/looks/looks";
import type { PageLookKey } from "@/lib/looks/keys";
import type { Campaign } from "@/lib/types/campaign";
import { BLOCK_LIMITS, PageDraftSchema, type PageDraft } from "./schema";
import { fit } from "./starting";

/**
 * Make a page's first draft (learning line page_first_draft): a fixed mapping from what the idea
 * already says, with no model call and no credits. Hero takes the idea's heading, its product name
 * above it when that differs, and its join button words. The line under the heading is What it is
 * (IDEA_OFFER_ENABLED), else the sentence a founder joined with on the idea it started, which their
 * brand's record keeps until this page has it (src/lib/signupLinks/firstIdea.ts); it starts empty
 * with neither, or when they make a claim nothing proves yet. Waitlist and Count take the page language's default words;
 * Proof and FAQ start empty, so they stay hidden until filled; the footer takes the brand's name.
 * The look is the brand's, else Clean.
 */
export function firstDraft(
  campaign: Pick<Campaign, "waitlistName" | "productName" | "configurationStyleJson" | "hideCounts" | "fromSignup" | "idea">,
  tenant: { tenantName?: string | null; look?: { key?: unknown } | null; signupLink?: { making?: string } } | null,
  locale: string,
): PageDraft {
  const t = (key: string) => getMessage(locale, key);
  const heading = fit(campaign.waitlistName, BLOCK_LIMITS.heading);
  const product = fit(campaign.productName ?? "", BLOCK_LIMITS.eyebrow);
  const look: PageLookKey = brandLookKey(tenant) ?? "clean";
  const offer = offerToTell(campaign);
  const about = [offer?.what, campaign.fromSignup ? tenant?.signupLink?.making : null];
  const fine = (line: string | null | undefined): line is string => !!line && !claimsSaid(line, offer?.unproven ?? [], standsOf(offer, [tenant?.tenantName])).length;
  const lede = about.find(fine) ?? "";
  const join = campaign.configurationStyleJson.joinButtonLabel;
  return PageDraftSchema.parse({
    look,
    blocks: [
      {
        id: "hero",
        kind: "hero",
        eyebrow: product && product.toLowerCase() !== heading.toLowerCase() ? product : "",
        heading,
        lede: fit(lede, BLOCK_LIMITS.lede),
        button: fit(fine(join) ? join : t("widget.signup.joinCta"), BLOCK_LIMITS.button),
      },
      { id: "waitlist", kind: "waitlist", heading: t("page.waitlist.heading"), line: t("page.waitlist.line") },
      { id: "count", kind: "count", hidden: campaign.hideCounts, line: t("page.count.line") },
      { id: "proof", kind: "proof", hidden: false, quotes: [] },
      { id: "faq", kind: "faq", hidden: false, items: [] },
      { id: "footer", kind: "footer", line: fit(tenant?.tenantName ?? "", BLOCK_LIMITS.footerLine), contact: "" },
    ],
  });
}
