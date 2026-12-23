/**
 * One newsletter per brand (Work task 57). Pure + client-safe. Off unless "true" (listed in the
 * switch list, turned on per deployment).
 */

/**
 * Server switch: the brand's one newsletter, its Settings (which lists get it and what goes in
 * each issue), its card on the Content page and its This week page. Off: the newsletter routes
 * answer 503, nothing is made or changed, and every screen is as before.
 */
export function isOneNewsletterEnabled(): boolean {
  return process.env.NEWSLETTER_ONE_PER_BRAND_ENABLED === "true";
}
