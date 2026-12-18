import { isSearchIndexEnabled } from "@/lib/search/flags";
import { indexInBackground } from "@/lib/search/indexer";
import { contentHash } from "@/lib/search/text";
import type { SearchSource, SearchStub } from "@/lib/search/types";
import type { TenantContext } from "@/lib/tenant/types";
import type { SitePage, SitePageVersion } from "@/lib/types/sitePage";
import { blockOf, isBlockShown, type Block, type PageDraft } from "../blocks/schema";
import { isSitesBlocksEnabled } from "../flags";

/**
 * Idea pages in brand search (kind `page`, "Idea page", SITES_BLOCKS_ENABLED): the live version's
 * words only, never a draft, so a search finds what visitors read. A quote's words are kept but not
 * who said it, and the footer's contact is left out, so no person's name or address is indexed.
 * Written through after publish and restore; the sweep lists each page's live version. Off (the
 * switch or the index), nothing is written and the sweep lists none, so it removes any indexed.
 */

type Ctx = Pick<TenantContext, "tenantId" | "region">;

export const pageViewUrl = (campaignId: string) => `/admin/launches/${encodeURIComponent(campaignId)}/page`;

/** The words one block shows a visitor, or none when it isn't drawn. The Hero's heading is the title. */
function blockWords(block: Block): string[] {
  if (!isBlockShown(block)) return [];
  switch (block.kind) {
    case "hero":
      return [block.eyebrow, block.lede, block.picture?.description ?? ""];
    case "waitlist":
      return [block.heading, block.line];
    case "count":
      return [block.line.replace("{count}", "").replace(/\s+/g, " ").trim()];
    case "proof":
      return block.quotes.map((q) => q.quote);
    case "faq":
      return block.items.flatMap((i) => [i.question, i.answer]);
    case "footer":
      return [block.line];
    case "problem":
      return [block.heading, block.body];
    case "how_it_works":
      return [block.heading, ...block.steps.filter((s) => s.title).flatMap((s) => [s.title, s.line])];
    case "benefits":
      return [block.heading, ...block.items.filter((i) => i.title).flatMap((i) => [i.title, i.line])];
    // Visitors see a Leaderboard only while the idea has a leaderboard with rows, which the page's
    // words can't tell, and its rows are people's names: none of it is searched.
    case "leaderboard":
      return [];
    case "status_check":
      return [block.heading, block.line];
    // An Image band shows once it has a picture: its caption and what the picture shows.
    case "image_band":
      return block.picture ? [block.caption, block.picture.description] : [];
  }
}

/** The words a visitor reads on a page, in the page's order, as plain text. Pure. */
export function pageWords(draft: PageDraft): string {
  return draft.blocks
    .flatMap(blockWords)
    .map((s) => s.trim())
    .filter(Boolean)
    .join("\n");
}

/** A live version as a search source. Pure. */
export function pageSource(campaignId: string, version: Pick<SitePageVersion, "draft">): SearchSource {
  return { kind: "page", ref: campaignId, title: blockOf(version.draft, "hero").heading, body: pageWords(version.draft), url: pageViewUrl(campaignId) };
}

/** A page's version in brand search: it changes with each publish and restore. */
export const pageSearchVersion = (campaignId: string, liveVersion: number): string => contentHash("page", campaignId, String(liveVersion));

/** The sweep's view of a page with a live version; its words load only when it changed. */
export function pageStub(page: Pick<SitePage, "campaignId" | "liveVersion">, loadVersion: (campaignId: string, n: number) => Promise<Pick<SitePageVersion, "draft"> | null>): SearchStub | null {
  if (!page.liveVersion) return null;
  const n = page.liveVersion;
  return {
    kind: "page",
    ref: page.campaignId,
    version: pageSearchVersion(page.campaignId, n),
    load: async () => {
      const v = await loadVersion(page.campaignId, n);
      return v ? pageSource(page.campaignId, v) : null;
    },
  };
}

/** A version went live: index its words after the response. Never slows or breaks the publish. */
export function indexPageAfterPublish(ctx: Ctx, version: Pick<SitePageVersion, "campaignId" | "number" | "draft">): void {
  if (!isSitesBlocksEnabled() || !isSearchIndexEnabled()) return;
  indexInBackground(ctx, pageSource(version.campaignId, version), pageSearchVersion(version.campaignId, version.number));
}
