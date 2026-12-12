import { z } from "zod";

/**
 * A page of the brand's own that carries a launch's waitlist (Work task 20, website builder slice 2):
 * found by its first counted visit (the parts or the embed on one of the brand's verified domains),
 * or added with Connect a page and checked each day. Lives in the tenant's regional `launch_pages`
 * collection, one per page per launch (`lp:<launch id>:<page key>`), and goes with its launch. It
 * keeps the page's address (origin and path) and when it was seen and checked: never the page's
 * words, and nothing about the people who visit it.
 */
export const PAGE_CHECK_RESULTS = ["live", "not_seen", "not_verified", "unreachable"] as const;
export type PageCheckResult = (typeof PAGE_CHECK_RESULTS)[number];

export const LaunchPageSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  campaignId: z.string(),
  /** The page's address: origin and path, never a query or fragment. */
  url: z.string(),
  /** The page's key in the day counts (src/lib/analytics/viewIngest.ts pageKeyOf). */
  pageKey: z.string(),
  /** How it came to the list: its first counted visit, or Connect a page. */
  found: z.enum(["seen", "connected"]),
  /** Added with Connect a page: checked again each day. */
  connected: z.boolean(),
  firstVisitAt: z.string().nullable().optional(),
  lastVisitAt: z.string().nullable().optional(),
  /** The last check's result: the waitlist is on it, not seen yet, not on a verified domain, or unreachable. */
  lastCheck: z.object({ result: z.enum(PAGE_CHECK_RESULTS), at: z.string() }).nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LaunchPage = z.infer<typeof LaunchPageSchema>;
