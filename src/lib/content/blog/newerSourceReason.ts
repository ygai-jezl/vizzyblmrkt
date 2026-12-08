import type { FreshnessNewerSource } from "@/lib/types/contentPlan";

/**
 * Newer sources (PUBLISHER_REFRESH_ENABLED) on a live article's freshness record: what a look found
 * is kept, and let go once the article is checked or updated after it was raised. Pure and safe in
 * the browser, as theirNewPoints.ts is for keeping up with them.
 */

const msOf = (at: string | null | undefined) => {
  if (!at) return null;
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T00:00:00Z` : at);
  return Number.isNaN(ms) ? null : ms;
};

/** `newerSource` after a check or an update: what it raised goes. Pure. */
export function settledNewerSource(ns: FreshnessNewerSource | undefined): FreshnessNewerSource | undefined {
  return ns && ns.raised ? { ...ns, raised: null } : ns;
}

/** `newerSource` as it stands with the article updated at `updatedAt`: an update after it was raised lets it go. Pure. */
export function newerSourceNow(ns: FreshnessNewerSource | undefined, updatedAt: string | null | undefined): FreshnessNewerSource | undefined {
  const raisedAt = msOf(ns?.raised?.at);
  const updated = msOf(updatedAt);
  return raisedAt !== null && updated !== null && updated > raisedAt ? settledNewerSource(ns) : ns;
}

/** What a look found for one article, on its record: a new raise replaces the last. Pure. */
export function withNewer(ns: FreshnessNewerSource | undefined, found: { raised: FreshnessNewerSource["raised"] }): FreshnessNewerSource {
  return { raised: found.raised ?? ns?.raised ?? null };
}
