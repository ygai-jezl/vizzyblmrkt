/**
 * Switches for Your figures. Off unless "true": in the switch list and turned on per deployment.
 */

/**
 * YouGrow counts what a brand's own product sends, offers the totals on the product's What we can
 * say tab, and articles state the ones an admin approved. Off: no tab, nothing is counted, and
 * articles are written, checked and refreshed as before.
 */
export function isBrandFiguresEnabled(): boolean {
  return process.env.BRAND_FIGURES_ENABLED === "true";
}
