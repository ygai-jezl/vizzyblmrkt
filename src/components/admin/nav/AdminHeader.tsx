"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, ChevronRight } from "lucide-react";
import { openHowTo } from "@/components/help/openHowTo";
import { isSetupGuideEnabled } from "@/lib/help/flags";
import { helpFor } from "@/lib/help/places";
import { isInsightsHubEnabled, isNavV2Phase3Enabled, isThemeSwitchEnabled } from "@/lib/nav/flags";
import { breadcrumbsFor, type CrumbNames } from "@/lib/nav/model";
import { isPlansUiEnabled } from "@/lib/plans/flags";
import { ThemeSwitch } from "./ThemeSwitch";

/** Where a page's own words start: this header's 48px and the page's margin of 24. */
const PAGE_TOP = 72;

/**
 * Next leaves the window where it is when the new page's top is still in it. After a small scroll
 * that top is behind the header, so the page starts at its very top instead.
 */
function useNextPageAtItsTop() {
  const pathname = usePathname();
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    if (window.scrollY > 0 && window.scrollY <= PAGE_TOP) window.scrollTo(0, 0);
  }, [pathname]);
}

/**
 * The slim bar above every admin page: where you are on the left, the theme switch on the right.
 * `people` (isPeopleNameEnabled(), from the server) names the Audience area People in the crumbs
 * and opens its How to on /help/your-audience. `ideas` (isIdeaWordsEnabled(), from the server)
 * calls launches ideas in the crumbs. `organisation: "brands"` (from the server: the join on,
 * sharing off) opens Settings › Organisation's How to on Brands in your organisation.
 */
export function AdminHeader({
  names,
  people = false,
  ideas = false,
  watch = false,
  organisation,
}: {
  names: CrumbNames;
  people?: boolean;
  ideas?: boolean;
  /** Publishers are on (isPublishersEnabled(), from the server): Brand › Who we watch. */
  watch?: boolean;
  organisation?: "brands";
}) {
  useNextPageAtItsTop();
  const pathname = usePathname() ?? "/admin";
  const crumbs = breadcrumbsFor(pathname, names, {
    phase3: isNavV2Phase3Enabled(),
    insights: isInsightsHubEnabled(),
    plans: isPlansUiEnabled(),
    people,
    ideas,
    watch,
  });
  const howTo = helpFor(pathname, { people, organisation });
  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-4 border-b border-shell-line bg-shell-side px-6">
      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex min-w-0 items-center gap-1.5 text-sm">
          {crumbs.map((crumb, i) => (
            <li key={`${i}:${crumb.label}`} className="flex min-w-0 items-center gap-1.5">
              {i > 0 && <ChevronRight size={13} aria-hidden className="shrink-0 text-shell-faint" />}
              {crumb.href ? (
                <Link
                  href={crumb.href}
                  className="truncate text-shell-muted hover:text-shell-ink"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current="page" className="truncate font-medium text-shell-ink">
                  {crumb.label}
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>
      {isSetupGuideEnabled() ? (
        <button
          type="button"
          onClick={() => openHowTo(howTo) || window.open(howTo, "_blank", "noopener")}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-sm text-shell-muted hover:bg-shell-hover hover:text-shell-ink"
        >
          <BookOpen size={15} aria-hidden />
          How to
        </button>
      ) : null}
      {isThemeSwitchEnabled() && <ThemeSwitch />}
    </header>
  );
}
