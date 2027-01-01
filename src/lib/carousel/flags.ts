/**
 * LinkedIn carousels made in YouGrow (Work task 90): slides drawn from the brand's own screens,
 * words and numbers. Off unless "true" (listed in the switch list, turned on per deployment).
 * Off: its routes answer 503, nothing is drawn and every screen is as before.
 */
export function isCarouselsEnabled(): boolean {
  return process.env.CAROUSELS_ENABLED === "true";
}
