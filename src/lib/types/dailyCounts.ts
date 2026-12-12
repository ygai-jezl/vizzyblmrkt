/**
 * Daily counts kept forever, with no person in them (widget views, product events). Each day is
 * split over a few shard documents so a busy day never contends on one; readers add the shards.
 */
export interface WidgetViewDay {
  id: string;
  tenantId: string;
  campaignId: string;
  /** YYYY-MM-DD, UTC. */
  day: string;
  shard: number;
  views: number;
  /** Visits by page (SITES_VISITS_ENABLED): `hosted`, `embed` or `page` when the page can't be
   *  seen, else the page's key (src/lib/analytics/viewIngest.ts pageKeyOf). At most 50 keys, the
   *  rest under `other`. */
  pages?: Record<string, number>;
  /** Visits by source, one of src/lib/sites/sources.ts PAGE_SOURCES (SITES_VISITS_ENABLED). */
  sources?: Record<string, number>;
  updatedAt: string;
}

export interface ProductEventDay {
  id: string;
  tenantId: string;
  connectionId: string;
  day: string;
  shard: number;
  /** Accepted events by name (at most 200 names; the rest under "other"). */
  counts: Record<string, number>;
  updatedAt: string;
}
