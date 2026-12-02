import type { WatchSource } from "@/lib/plans/limits";

/**
 * The words for how many competitors a brand may watch (src/lib/plans/limits.ts watchedLimit), on
 * Brand › Competitors and in Monitor's too_many message. With no brand or plan limit ("default",
 * which is always the case while WATCH_LIMITS_ENABLED is off and no brand has its own) they are the
 * words from before, word for word. Client safe.
 */

const competitors = (n: number) => `${n} ${n === 1 ? "competitor" : "competitors"}`;
const allows = (from: WatchSource) => (from === "plan" ? "your plan allows" : "this brand allows");

/** Monitor refused because the brand watches none at all (its own limit is 0). */
export const NONE_ALLOWED = "This brand can't watch competitors. Ask whoever runs your copy of YouGrow.";

/** "Watching 3 of 3 on your plan", "Watching 2 of 5 for this brand"; null with no brand or plan limit, so the page reads as before. */
export function watchedCountText(used: number, limit: number, from: WatchSource): string | null {
  if (from === "default") return null;
  return `Watching ${used} of ${limit} ${from === "plan" ? "on your plan" : "for this brand"}`;
}

/**
 * Monitor's too_many message: "You can watch up to 3 competitors on your plan. Stop watching one to
 * add another." With 10 and no plan, exactly the message from before.
 */
export function tooManyText(limit: number, from: WatchSource | undefined): string {
  if (limit === 0) return NONE_ALLOWED;
  return `You can watch up to ${competitors(limit)}${from === "plan" ? " on your plan" : ""}. Stop watching one to add another.`;
}

/**
 * The line under Monitor once the brand watches as many as it may. A brand over its limit (its plan
 * changed) keeps every competitor, and is told how many to stop watching before it can add one.
 */
export function watchFullText(used: number, limit: number, from: WatchSource): string {
  if (from === "default") return `You're watching ${limit} competitors, the most you can. Stop watching one to add another.`;
  if (limit === 0) return NONE_ALLOWED;
  if (used > limit) {
    return `You're watching ${competitors(used)}, more than the ${limit} ${allows(from)}. They're all still watched. Stop watching ${used - limit + 1} to add another.`;
  }
  return `You're watching ${competitors(used)}, the most ${allows(from)}. Stop watching one to add another.`;
}
