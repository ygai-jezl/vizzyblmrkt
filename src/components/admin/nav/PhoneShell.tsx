"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";

/**
 * The admin portal on a phone (PHONE_LAYOUT_ENABLED). Under 768px the page gets the whole width:
 * the sidebar waits behind a button in the header, and the sidebar, Vizzy and How to each open over
 * the page instead of beside it. The layout itself is `max-md:` classes in each component, so the
 * first paint is already right and a wider window is exactly as before. This holds what classes
 * can't: whether the menu is open, and a page that stays put, and out of reach, while something
 * covers it.
 */
export interface PhoneShellValue {
  /** The window is a phone's width now. False on the server and in the first paint. */
  narrow: boolean;
  /** The sidebar is open over the page. */
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  /** Something covers the page on a phone, so the page behind can't be scrolled, pressed or tabbed to. */
  covered: boolean;
  /** Something opened over the page; call what it returns when it closes. */
  cover: () => () => void;
}

const PhoneShellContext = createContext<PhoneShellValue | null>(null);

/** What the phone layout knows, or null while PHONE_LAYOUT_ENABLED is off. */
export function usePhoneShell(): PhoneShellValue | null {
  return useContext(PhoneShellContext);
}

/** The sidebar's id, which the header's menu button says it opens. */
export const PHONE_MENU_ID = "yg-menu";

/** Tailwind's `md`: from here up the sidebar sits beside the page. */
const WIDE = "(min-width: 768px)";

/**
 * Vizzy and How to on a phone: over the whole page. Above the page and its menus (z-30, and later in
 * the page), below dialogs and the full-screen editors, as beside the page. Paper is as narrow as a
 * phone, where they would cover every sheet.
 */
export const PHONE_COVER = "max-md:fixed max-md:inset-0 max-md:z-30 max-md:h-auto max-md:w-auto max-md:border-l-0 print:hidden";

/** A canvas that fills the page to its edges takes back the page's margins, which are 16px on a phone. */
export const PHONE_EDGE_TO_EDGE = "max-md:-mx-4 max-md:-my-4";

export function PhoneShell({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const pathname = usePathname() ?? "/admin";
  const [narrow, setNarrow] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [covers, setCovers] = useState(0);
  const open = useRef(0);
  const pressed = useRef<HTMLElement | null>(null);
  const cameFrom = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const wide = window.matchMedia(WIDE);
    const see = () => {
      setNarrow(!wide.matches);
      // The sidebar is back beside the page.
      if (wide.matches) setMenuOpen(false);
    };
    see();
    wide.addEventListener("change", see);
    return () => wide.removeEventListener("change", see);
  }, [enabled]);

  // Going to a page shows it, however you got there.
  useEffect(() => setMenuOpen(false), [pathname]);

  // What was pressed last, for the focus to go back to: Safari gives a pressed button no focus. After
  // a key it is what has the focus that counts.
  useEffect(() => {
    if (!enabled) return;
    const onPress = (e: Event) => {
      pressed.current = e.target instanceof Element ? e.target.closest<HTMLElement>("button, a[href]") : null;
    };
    const onKey = () => {
      pressed.current = null;
    };
    document.addEventListener("click", onPress, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("click", onPress, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [enabled]);

  const cover = useCallback(() => {
    if (open.current === 0) {
      const at = pressed.current ?? document.activeElement;
      cameFrom.current = at instanceof HTMLElement && at !== document.body ? at : null;
    }
    open.current += 1;
    setCovers(open.current);
    return () => {
      open.current -= 1;
      setCovers(open.current);
    };
  }, []);

  const covered = enabled && narrow && covers > 0;
  useEffect(() => {
    if (!covered) return;
    const root = document.documentElement.style;
    const before = root.overflow;
    root.overflow = "hidden";
    return () => {
      root.overflow = before;
      // Closed: the focus goes back to what opened it, unless it already went somewhere. Where that
      // is gone, or out of sight in the menu (Help), to the menu's button, which every page has.
      const back = cameFrom.current;
      const free = () => !document.activeElement || document.activeElement === document.body;
      if (!back || !free()) return;
      back.focus({ preventScroll: true });
      if (free()) document.querySelector<HTMLElement>("[data-yg-menu-button]")?.focus({ preventScroll: true });
    };
  }, [covered]);

  const value = useMemo<PhoneShellValue | null>(
    () => (enabled ? { narrow, menuOpen, setMenuOpen, covered, cover } : null),
    [enabled, narrow, menuOpen, covered, cover],
  );
  return <PhoneShellContext.Provider value={value}>{children}</PhoneShellContext.Provider>;
}

/** While `open`, this covers the page on a phone. Beside the page on a wider window, it changes nothing. */
export function useCover(open: boolean) {
  const cover = usePhoneShell()?.cover;
  useEffect(() => (open && cover ? cover() : undefined), [open, cover]);
}

/** On a phone, going to another page closes what covers it, so the page is in view. */
export function useCloseOnLeave(open: boolean, close: () => void) {
  const narrow = usePhoneShell()?.narrow ?? false;
  const pathname = usePathname() ?? "/admin";
  const last = useRef(pathname);
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    if (open && narrow) close();
  }, [pathname, open, narrow, close]);
}

/**
 * A press on a link that opens in this tab, for what closes when you follow one (the menu, Vizzy).
 * Not a new tab, nor a place further down the same page.
 */
export function followsLink(e: MouseEvent<HTMLElement>): boolean {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !(e.target instanceof Element)) return false;
  const a = e.target.closest("a[href]");
  return !!a && a.getAttribute("target") !== "_blank" && !a.getAttribute("href")!.startsWith("#");
}
