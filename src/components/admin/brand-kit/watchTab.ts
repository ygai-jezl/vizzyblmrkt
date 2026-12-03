/**
 * The tabs of Brand › Who we watch (PUBLISHERS_ENABLED), read by both the server page and the
 * client tabs. Kept out of WhoWeWatchTabs.tsx ("use client"): a server component that calls a
 * function from a client module gets a client reference, not the function, and the page fails.
 * Pure and client safe.
 */

export const WATCH_TABS = ["competitors", "publishers"] as const;
export type WatchTab = (typeof WATCH_TABS)[number];

/** The tab an address asks for: Publishers only when it says so, Competitors otherwise. Pure. */
export function watchTabOf(raw: string | null | undefined): WatchTab {
  return raw === "publishers" ? "publishers" : "competitors";
}
