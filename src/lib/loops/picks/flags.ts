/**
 * Keep what people pick beside what was suggested (Work task 54). Off = nothing here is kept, and
 * every screen and route works exactly as before. Nothing learns from what is kept by this switch
 * alone.
 */
export function isPicksKeptEnabled(): boolean {
  return process.env.PICKS_KEPT_ENABLED === "true";
}
