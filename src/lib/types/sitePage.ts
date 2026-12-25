import type { PageLookKey } from "@/lib/looks/keys";
import type { PageDraft } from "@/lib/sites/blocks/schema";

/**
 * An idea's page made from blocks (Work task 23, website builder slice 5; SITES_PUBLISH_ENABLED).
 * One per idea, in the tenant's regional `site_pages` collection, with the idea's id as its own.
 * It holds the draft (its blocks and look) and points at its live version. Each publish keeps the
 * draft as a numbered version in `site_page_versions` that never changes after; a restore makes an
 * earlier version's words a new live version and the draft. Both go with the idea.
 *
 * Not a kind of `launch_pages`: those are the brand's own pages that carry the waitlist, found by
 * visits. This is the page YouGrow draws at the idea's own address, with drafts and versions.
 */

/** What a check looks at (src/lib/sites/pages/checks.ts). */
export const PAGE_CHECK_CODES = ["privacy", "consent", "contrast", "heading", "house_words", "weight", "link", "leaderboard", "picture_description", "picture_weight", "picture_gone"] as const;
export type PageCheckCode = (typeof PAGE_CHECK_CODES)[number];

/** One check's finding: what it found, on which block (null for the whole page), and whether it stops Publish. */
export interface PageCheck {
  code: PageCheckCode;
  blockId: string | null;
  stops: boolean;
  message: string;
}

export interface SitePage {
  /** The idea's id. */
  id: string;
  tenantId: string;
  campaignId: string;
  /** The blocks and look being worked on. */
  draft: PageDraft;
  /** The checks as they stood at the draft's last change. Publish runs them again. */
  draftChecks: PageCheck[];
  /** Whether the draft differs from the live version. */
  draftChanged: boolean;
  /** The live version's number, or null before the first publish. */
  liveVersion: number | null;
  /** When the page first went live. */
  liveSince: string | null;
  createdAt: string;
  /** Who made it: a user id, never an address. */
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
  /**
   * "vizzy" when Vizzy wrote the draft (VIZZY_SITES_ENABLED), kept through hand edits and cleared
   * only when Make a page or a restore of a version Vizzy didn't draft replaces it. Absent on pages
   * from before.
   */
  draftBy?: "vizzy" | null;
  /**
   * The looks the plan deals for this page, in the order shown, and the one Vizzy's last draft was
   * written in (PICKS_KEPT_ENABLED, Work task 54). The card opens on the first, so a page written in
   * that one may be nobody's pick. A look changed since shows only on the draft. Null once Vizzy
   * wrote the draft again with picks not kept.
   */
  lookChosen?: LookChosen | null;
}

export interface LookChosen {
  offered: PageLookKey[];
  used: PageLookKey;
}

export interface SitePageVersion {
  /** `${campaignId}_v${number}`. */
  id: string;
  tenantId: string;
  campaignId: string;
  number: number;
  /** The blocks and look as published. */
  draft: PageDraft;
  /** The checks it passed. */
  checks: PageCheck[];
  publishedAt: string;
  /** Who published it: a user id, never an address. */
  publishedBy: string | null;
  /** The version a restore brought back, or null. */
  restoredFrom: number | null;
  /** "vizzy" when the draft it was published from began as Vizzy's draft, so pages Vizzy drafted can be counted. */
  draftedBy?: "vizzy" | null;
}

/** A version's document id. */
export function sitePageVersionId(campaignId: string, number: number): string {
  return `${campaignId}_v${number}`;
}
