import type { FreshnessClock, FreshnessReason } from "./contentPlan";

/**
 * The freshness watch's record per brand (BLOG_FRESHNESS_ENABLED, src/lib/content/blog/freshnessWatch.ts),
 * `fw_<tenantId>`. Each article's own freshness lives on the article (`blog.freshness`); this keeps
 * what Review, Home, Next up, Vizzy and Search Console's rows read, so none of them reads every plan.
 */

/** A live article that is due, or soon due, a refresh. */
export interface FreshnessDueItem {
  planId: string;
  workspaceId: string;
  title: string;
  url: string;
  state: "soon" | "due";
  reasons: FreshnessReason[];
  dueAt: string;
  clockDays: FreshnessClock;
  subjectId: string | null;
}

/** A live article's page, and since when: what a refresh's result needs to know which articles were left alone (refreshOutcome.ts). */
export interface FreshnessPage {
  key: string;
  planId: string;
  workspaceId: string;
  /** The day it went live. Missing: a look before this was kept. */
  since?: string;
  /** The day the page itself says it was last updated, or null when it doesn't. */
  updatedOn?: string | null;
}

export interface FreshnessWatchDoc {
  id: string;
  tenantId: string;
  /**
   * When the brand is next looked at: once a day, or at the next tick while a look cut short goes on
   * (half an hour on when its tick ran out before it reached any article).
   */
  nextAt: string;
  /**
   * When the look still going on began: a look its tick's time cuts short sets it, the next tick goes
   * on with the articles not looked at since, and the look that reaches the last one clears it.
   * Missing or null: no look is going on.
   */
  lookStartedAt?: string | null;
  /**
   * The look going on wrote a Search Console reason on an article it passed, so an erase starts it
   * over (src/lib/content/blog/freshnessErase.ts). An erase tried again, with no such reason written
   * since, lets it go on. Missing: false.
   */
  searchConsoleInLook?: boolean;
  counts: { fresh: number; soon: number; due: number };
  /** Live articles on each clock. */
  byClock: Record<"20" | "30" | "45", number>;
  /** Every live article's page, as Search Console keys pages (host and path), for matching rows. */
  pages: FreshnessPage[];
  /** Due first, then soon, earliest first; at most 20. */
  due: FreshnessDueItem[];
  /** Links checked today, against the daily cap. */
  linksDay: string;
  linksToday: number;
  updatedAt: string;
  /**
   * How many times an erase took Search Console's figures out (src/lib/content/blog/freshnessErase.ts),
   * counted up by each. A look that sees it change while it runs writes none of those figures and
   * leaves the next look due soon. Missing means none yet.
   */
  searchConsoleClears?: number;
  /**
   * Keep up with them (REFRESH_THEIR_POINTS_ENABLED): when the brand's first look with it on was, and
   * its last, from which competitor articles published since count; and which competitor article
   * was compared with which live article (`<planId>/<competitorArticleId>`, newest first, 300 at
   * most), never compared again. Kept here, not on the articles: a sweep with the switch off, or a
   * build without it, never rewrites it. Missing, or a last look more than 2 days ago (the switch
   * was off, a grant missing, or a rollback): the next look only notes the time.
   */
  theirPoints?: { from: string; lookedAt: string; compared?: string[] };
  /**
   * Newer sources (PUBLISHER_REFRESH_ENABLED), kept as `theirPoints` is and apart from it: when the
   * brand's first look with it on was, and its last, from which publisher articles published since
   * count; and which publisher article was compared with which live article
   * (`<planId>/<publisherArticleId>`, newest first, 300 at most), never compared again. A sweep with
   * the switch off, or a build without it, never rewrites it. Missing, or a last look more than 2 days
   * ago: the next look only notes the time. `tries`: how many looks a publisher article's check
   * failed at for a moment (out of time, or a page it names couldn't be read), while it is in the
   * window and not yet compared, 50 at most.
   */
  press?: { from: string; lookedAt: string; compared?: string[]; tries?: Array<{ id: string; n: number }> };
}
