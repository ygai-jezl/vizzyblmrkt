"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { INERT } from "@/components/sites/blocks/inert";
import { usePhoneShell } from "./PhoneShell";
import { useShell } from "./ShellProvider";
import { panelCanShow } from "./vizzyPanelSize";

const COLUMN = "flex min-w-0 flex-1 flex-col";

/** On the server there is nothing to scroll, and useLayoutEffect would only warn. */
const useShowEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The admin header and page, beside the sidebar. While Vizzy is open in full screen
 * (VIZZY_PANEL_SIZES_ENABLED) it is hidden but stays mounted, so nothing typed or selected on the
 * page is lost. The window scrolls the page, and a hidden page leaves nothing to scroll, so the
 * scroll is kept while it shows and put back when it shows again on the same page (a new page
 * starts at its top, as any page does). The panel measures its room from this column. Outside the
 * shell, or with the switch off, it is the plain column it always was. While the menu, Vizzy or How
 * to covers it on a phone (PHONE_LAYOUT_ENABLED), nothing in it can be pressed or tabbed to, nor
 * can a dialog of its own stay on top of what covers it.
 */
export function ShellPageColumn({ children }: { children: ReactNode }) {
  const shell = useShell();
  const pathname = usePathname() ?? "/admin";
  const sized = !!shell?.vizzySizes;
  const full = sized && !!shell?.vizzyOpen && panelCanShow(pathname) && shell?.vizzySize.mode === "full";

  const scrollY = useRef(0);
  const hiddenOn = useRef<string | null>(null);
  useEffect(() => {
    if (!sized) return;
    const keep = () => {
      if (hiddenOn.current === null) scrollY.current = window.scrollY;
    };
    keep();
    window.addEventListener("scroll", keep, { passive: true });
    return () => window.removeEventListener("scroll", keep);
  }, [sized]);
  useShowEffect(() => {
    if (full) {
      hiddenOn.current ??= pathname;
      return;
    }
    if (hiddenOn.current === null) return;
    const samePage = hiddenOn.current === pathname;
    hiddenOn.current = null;
    if (samePage) window.scrollTo(0, scrollY.current);
  }, [full, pathname]);

  const covered = !!usePhoneShell()?.covered;
  const behind = covered ? INERT : undefined;
  const column = covered ? `${COLUMN} isolate` : COLUMN;
  if (!sized) return <div className={column} {...behind}>{children}</div>;
  return (
    <div data-yg-page-column="" className={full ? `${column} hidden` : column} {...behind}>
      {children}
    </div>
  );
}
