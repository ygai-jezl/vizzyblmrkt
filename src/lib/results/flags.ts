/**
 * One number, one week (Work task 82): a brand picks the one number it wants more of, and each week
 * says how it moved, what went out and what came from it. Off = nothing is counted or kept, and
 * Insights, Home, the quarter's goal and Vizzy are as they were.
 */
export function isBrandResultEnabled(): boolean {
  return process.env.BRAND_RESULT_ENABLED === "true";
}
