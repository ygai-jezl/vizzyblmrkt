import type { CameFrom } from "./contentPlan";

/**
 * What an article got from Google after it began (RULE_RESULTS_KEPT_ENABLED, Work task 53): one per
 * start, the day it went live or the day its page showed a refresh, in the brand's regional
 * `article_results`. Search Console's daily rows are kept 90 days, so each part is added up from
 * them as soon as it is final (src/lib/content/blog/articleResults.ts) and stays when they go.
 *
 * Ids, days and Search Console's own numbers for the article's page. Never a search, and no words of
 * the article. Pure: shapes only.
 */

/** Its three parts, by the days since it began. The day it began is no part's: it had both. */
export const RESULT_PARTS = { d28: [1, 28], d56: [29, 56], d90: [57, 90] } as const;
export type ResultPartKey = keyof typeof RESULT_PARTS;
export const RESULT_PART_KEYS = Object.keys(RESULT_PARTS) as ResultPartKey[];

export interface ArticleResultPart {
  /**
   * Null when that isn't known, which isn't zero: every day it had was cut before its page, or its
   * page was in none of the days read. With days collected and none cut (`days` over `daysCut`), and
   * a number in a later part, the page is read and Google showed it to nobody in this one.
   */
  clicks: number | null;
  impressions: number | null;
  /** Average position, weighted by impressions; null with none. */
  position: number | null;
  /** How many of its days were collected. */
  days: number;
  /** Of those, the days its page wasn't among the rows kept, so its numbers for them are missing, not zero. */
  daysCut: number;
}

export type ArticleResult = {
  /** `ares_<planId>_live`, or `ares_<planId>_<reviewId>` for a refresh. */
  id: string;
  tenantId: string;
  planId: string;
  workspaceId: string;
  began: "live" | "refresh";
  /** The day it went live, or the first day its page showed the refresh. */
  startDay: string;
  /** Where the article came from; null when that isn't known. */
  cameFrom: CameFrom | null;
  /** The Search Console connection its numbers are from, and the site it read then: always that one's, and they go with it. */
  connectionId: string;
  gen: number;
  /** The first day after it began that its page changed again: from then its numbers are of both. */
  changedOn: string | null;
  createdAt: string;
  updatedAt: string;
} & Record<ResultPartKey, ArticleResultPart | null>;
