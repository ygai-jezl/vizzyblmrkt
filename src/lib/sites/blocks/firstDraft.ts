import { getMessage } from "@/lib/i18n/messages";
import { brandLookKey } from "@/lib/looks/looks";
import type { PageLookKey } from "@/lib/looks/keys";
import type { Campaign } from "@/lib/types/campaign";
import { BLOCK_LIMITS, BlockSchema, cleanLine, PageDraftSchema, type Block, type HideableKind, type PageDraft } from "./schema";

/**
 * Make a page's first draft (learning line page_first_draft): a fixed mapping from what the idea
 * already says, with no model call and no credits. Hero takes the idea's heading, its product name
 * above it when that differs, and its join button words; the line under the heading starts empty,
 * since an idea has no description written for visitors. Waitlist and Count take the page
 * language's default words; Proof and FAQ start empty, so they stay hidden until filled; the
 * footer takes the brand's name. The look is the brand's, else Clean.
 */
export function firstDraft(
  campaign: Pick<Campaign, "waitlistName" | "productName" | "configurationStyleJson" | "hideCounts">,
  tenant: { tenantName?: string | null; look?: { key?: unknown } | null } | null,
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
        lede: "",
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

/** The catalogue words a block added from Add a block starts with, so the editor can carry them in the page's language. */
export const STARTING_WORD_KEYS = ["page.count.line", "page.howItWorks.heading", "page.benefits.heading", "page.leaderboard.heading", "page.statusCheck.heading"] as const;

/**
 * A block added from Add a block (SITES_FULL_EDITOR_ENABLED), with the words it starts with: a
 * fixed mapping from the page language's catalogue, with no model call and no credits, as the
 * first draft's. Count takes its default line; Proof and FAQ start with one empty quote or
 * question and Problem empty; How it works and Benefits take their heading and three empty steps or
 * items; Leaderboard and Status check take their heading. Each is shown, so it is on the page at
 * once and can be filled in place, though visitors see one only once it has words.
 */
export function startingBlock(kind: HideableKind, t: (key: string) => string, id: string): Block {
  const three = () => Array.from({ length: 3 }, () => ({ title: "", line: "" }));
  const start: Record<HideableKind, () => unknown> = {
    count: () => ({ kind, line: t("page.count.line") }),
    proof: () => ({ kind, quotes: [{ quote: "", name: "", from: "" }] }),
    faq: () => ({ kind, items: [{ question: "", answer: "" }] }),
    problem: () => ({ kind, heading: "", body: "" }),
    how_it_works: () => ({ kind, heading: fit(t("page.howItWorks.heading"), BLOCK_LIMITS.sectionHeading), steps: three() }),
    benefits: () => ({ kind, heading: fit(t("page.benefits.heading"), BLOCK_LIMITS.sectionHeading), items: three() }),
    leaderboard: () => ({ kind, heading: fit(t("page.leaderboard.heading"), BLOCK_LIMITS.shortHeading), line: "" }),
    status_check: () => ({ kind, heading: fit(t("page.statusCheck.heading"), BLOCK_LIMITS.shortHeading), line: "" }),
  };
  return BlockSchema.parse({ id, hidden: false, ...(start[kind]() as object) });
}

/** One line of at most `max` characters, cut at a word where it can be. */
export function fit(text: string, max: number): string {
  const clean = cleanLine(text);
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max / 2 ? cut.slice(0, space) : cut).trim();
}
