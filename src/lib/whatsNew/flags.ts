/**
 * What's new from pull requests (Work task 39). Pure + client-safe. Off unless "true" (listed in
 * the switch list, turned on per deployment).
 */

/**
 * Server switch: a product's What's new setting, the read of its merged pull requests, the draft
 * (sort, write, meaning check), the Weekly newsletter card and Vizzy's two tools. Off: the
 * setting is refused, nothing is read or drafted, and every screen is as before.
 */
export function isWhatsNewEnabled(): boolean {
  return process.env.NEWSLETTER_WHATS_NEW_ENABLED === "true";
}
