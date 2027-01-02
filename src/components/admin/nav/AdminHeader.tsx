"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, ChevronRight, Menu, Sparkles } from "lucide-react";
import { openHowTo } from "@/components/help/openHowTo";
import { isSetupGuideEnabled } from "@/lib/help/flags";
import { helpFor } from "@/lib/help/places";
import { isInsightsHubEnabled, isNavV2Phase3Enabled, isThemeSwitchEnabled } from "@/lib/nav/flags";
import { breadcrumbsFor, type CrumbNames } from "@/lib/nav/model";
import { PHONE_WORDS } from "@/lib/nav/phoneWords";
import { isPlansUiEnabled } from "@/lib/plans/flags";
import { PHONE_MENU_ID, usePhoneShell } from "./PhoneShell";
import { useShell } from "./ShellProvider";
import { ThemeSwitch } from "./ThemeSwitch";
import { panelCanShow } from "./vizzyPanelSize";

/** The header's buttons on a phone: big enough for a thumb. */
const PHONE_BUTTON = "grid h-10 w-10 shrink-0 place-items-center rounded-md text-shell-muted hover:bg-shell-hover hover:text-shell-ink md:hidden";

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
 * On a phone (PHONE_LAYOUT_ENABLED) a menu button opens the sidebar, the crumbs keep the last two,
 * How to is its icon, a button opens Vizzy, and the theme switch is in the menu instead.
 * `people` (isPeopleNameEnabled(), from the server) names the Audience area People in the crumbs
 * and opens its How to on /help/your-audience. `ideas` (isIdeaWordsEnabled(), from the server)
 * calls launches ideas in the crumbs. `organisation: "brands"` (from the server: the join on,
 * sharing off) opens Settings › Organisation's How to on Brands in your organisation. `brandResult`
 * (isBrandResultEnabled(), from the server) opens Insights › Overview's on See what moved, and
 * `showProduct` (isShowProductOn(), from the server) Brand › Screenshots' on Show Vizzy your product.
 */
export function AdminHeader({
  names,
  people = false,
  ideas = false,
  watch = false,
  organisation,
  brandResult = false,
  showProduct = false,
}: {
  names: CrumbNames;
  people?: boolean;
  ideas?: boolean;
  /** Publishers are on (isPublishersEnabled(), from the server): Brand › Who we watch. */
  watch?: boolean;
  organisation?: "brands";
  brandResult?: boolean;
  showProduct?: boolean;
}) {
  useNextPageAtItsTop();
  const pathname = usePathname() ?? "/admin";
  const phone = usePhoneShell();
  const shell = useShell();
  const crumbs = breadcrumbsFor(pathname, names, {
    phase3: isNavV2Phase3Enabled(),
    insights: isInsightsHubEnabled(),
    plans: isPlansUiEnabled(),
    people,
    ideas,
    watch,
  });
  const howTo = helpFor(pathname, { people, organisation, brandResult, showProduct, pressReleases: shell?.pressReleases });
  return (
    <header
      className={`sticky top-0 z-20 flex h-12 shrink-0 items-center gap-4 border-b border-shell-line bg-shell-side px-6${phone ? " max-md:gap-1 max-md:px-2" : ""}`}
    >
      {phone ? (
        <button
          type="button"
          onClick={() => phone.setMenuOpen(true)}
          aria-label={PHONE_WORDS.menu}
          aria-expanded={phone.menuOpen}
          aria-controls={PHONE_MENU_ID}
          data-yg-menu-button=""
          className={PHONE_BUTTON}
        >
          <Menu size={20} aria-hidden />
        </button>
      ) : null}
      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex min-w-0 items-center gap-1.5 text-sm">
          {crumbs.map((crumb, i) => (
            <li key={`${i}:${crumb.label}`} className={`flex min-w-0 items-center gap-1.5${phone && i < crumbs.length - 2 ? " max-md:hidden" : ""}`}>
              {i > 0 && <ChevronRight size={13} aria-hidden className={`shrink-0 text-shell-faint${phone && i === crumbs.length - 2 ? " max-md:hidden" : ""}`} />}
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
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-sm text-shell-muted hover:bg-shell-hover hover:text-shell-ink${phone ? " max-md:h-10 max-md:w-10 max-md:justify-center" : ""}`}
        >
          <BookOpen size={15} aria-hidden />
          {phone ? <span className="max-md:sr-only">How to</span> : "How to"}
        </button>
      ) : null}
      {phone && shell && panelCanShow(pathname) ? (
        <button type="button" onClick={shell.toggleVizzy} aria-label={PHONE_WORDS.vizzy} data-yg-vizzy-button="" className={`${PHONE_BUTTON} !text-shell-accent`}>
          <Sparkles size={18} aria-hidden />
        </button>
      ) : null}
      {isThemeSwitchEnabled() && (phone ? <div className="contents max-md:hidden"><ThemeSwitch /></div> : <ThemeSwitch />)}
    </header>
  );
}
