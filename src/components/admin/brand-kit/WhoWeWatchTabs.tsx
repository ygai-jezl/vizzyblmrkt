"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";

/**
 * Brand › Who we watch (PUBLISHERS_ENABLED): two tabs, Competitors and Publishers, kept in the
 * address bar (`?tab=publishers`) as People's tabs are (CrmClient.tsx), so a link opens the tab
 * it names and Back returns to it. Old links, and any tab this page doesn't have, open
 * Competitors. Publishers is mounted only once it is opened (it then reads its list), so opening
 * Competitors reads nothing of the publishers' days; once open, both stay mounted, so a setup
 * running on one carries on while the other shows.
 */

export const WATCH_TABS = ["competitors", "publishers"] as const;
export type WatchTab = (typeof WATCH_TABS)[number];

/** The tab an address asks for: Publishers only when it says so, Competitors otherwise. Pure. */
export function watchTabOf(raw: string | null | undefined): WatchTab {
  return raw === "publishers" ? "publishers" : "competitors";
}

const pill = (active: boolean) =>
  `rounded-md border px-3 py-1 text-sm ${
    active
      ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
      : "border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
  }`;

export function WhoWeWatchTabs({
  initialTab,
  counts,
  competitors,
  publishers,
}: {
  /** The tab the page arrived on (?tab=), as the server read it. */
  initialTab?: string;
  counts: Record<WatchTab, number | null>;
  competitors: ReactNode;
  publishers: ReactNode;
}) {
  // Read from the router, not only the page's props: Back restores the page with the address as it was left.
  const params = useSearchParams();
  const tab = watchTabOf(params?.get("tab") ?? initialTab);
  // Publishers mounts the first time it shows, and then stays.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (tab === "publishers") setOpened(true);
  }, [tab]);
  const mounted = opened || tab === "publishers";
  const setTab = (next: WatchTab) => {
    if (next === "publishers") setOpened(true);
    const url = new URL(window.location.href);
    if (next === "competitors") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    // `null`, not the router's own state object: that is how the router learns the new address.
    window.history.replaceState(null, "", url);
  };
  const label = (t: WatchTab, name: string) => (counts[t] === null ? name : `${name} ${counts[t]}`);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Who we watch">
        <button type="button" role="tab" aria-selected={tab === "competitors"} className={pill(tab === "competitors")} onClick={() => setTab("competitors")}>
          {label("competitors", "Competitors")}
        </button>
        <button type="button" role="tab" aria-selected={tab === "publishers"} className={pill(tab === "publishers")} onClick={() => setTab("publishers")}>
          {label("publishers", "Publishers")}
        </button>
      </div>
      <div hidden={tab !== "competitors"}>{competitors}</div>
      {mounted ? <div hidden={tab !== "publishers"}>{publishers}</div> : null}
    </div>
  );
}
