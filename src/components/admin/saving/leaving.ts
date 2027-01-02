import { useEffect } from "react";

/**
 * Asking somebody to stay while something they wrote would be lost. Anything on a page can have a
 * reason to ask (useAskToStay), and it is asked whichever way they go: by a link, by Back or Forward,
 * and by what takes them somewhere with neither, such as ⌘K, which asks first (mayLeave). So do
 * signing out and going to another brand (mayLeaveBrand).
 */

/** Two addresses of one page, wherever on it. */
const isSamePage = (a: string, b: string): boolean => a.split("#")[0] === b.split("#")[0];

/** What there is to ask just now, each answered with whether they go all the same. */
type Reasons = Set<() => boolean>;
const reasons: Reasons = new Set();
/** The same before they leave the brand: nothing typed here can be saved after that, not even by a save on its way. */
const brandReasons: Reasons = new Set();
/** The page that asks, as the browser's history has it. */
let page: { state: unknown; url: string } = { state: null, url: "" };

/** A page can have two reasons to ask, and one no is enough. */
const goAnyway = (asked = reasons): boolean => [...asked].every((ask) => ask());

/** Whether somebody may be taken to `to`, for anything that does it without a link. */
export const mayLeave = (to: string): boolean => !reasons.size || isSamePage(new URL(to, location.href).href, location.href) || goAnyway();

/** Whether somebody may sign out, or go to another brand. */
export const mayLeaveBrand = (): boolean => goAnyway(brandReasons);

/** Whether a click follows a link that leaves this page in this tab. */
export function leaves(e: Pick<MouseEvent, "target" | "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">, here: string): boolean {
  if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
  if (!link || link.hasAttribute("download") || !["", "_self"].includes(link.target) || !/^https?:/.test(link.href)) return false;
  return !isSamePage(link.href, here);
}

/** The How to drawer opens these itself, beside the page or in a tab of their own (help/HowToDrawer.tsx). It hears of the click first and may have drawn the next page by now, so this goes by where the click came from. */
const opensBeside = (e: MouseEvent): boolean => ['aside[aria-label="How to"]', 'a[href^="/help"], a[href^="/developers"]'].every((one) => e.composedPath().some((at) => at instanceof Element && at.matches(one)));

/** They said yes to the last link they followed, so the browser needn't ask the same when that loads a whole page. */
let agreed = false;

function onLink(e: MouseEvent): void {
  agreed = false;
  if (!reasons.size || !leaves(e, location.href) || opensBeside(e) || (agreed = goAnyway())) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

/** The address has changed by the time anybody hears of Back or Forward, and the router draws that page at once. So after a no the router doesn't hear of it, and the address comes back. */
function onBack(e: PopStateEvent): void {
  if (!reasons.size || isSamePage(location.href, page.url) || goAnyway()) return;
  e.stopImmediatePropagation();
  history.pushState(page.state, "", page.url);
  // The browser goes on to scroll to where they were on that other page.
  const { scrollX: left, scrollY: top } = window;
  requestAnimationFrame(() => window.scrollTo({ left, top, behavior: "instant" }));
}

// The router starts to listen once the first page is drawn, and whoever listened first hears of Back first. So the root layout loads this file, with its page (AsksFirst.tsx).
if (typeof window !== "undefined") {
  document.addEventListener("click", onLink, true);
  window.addEventListener("popstate", onBack, true);
}

/** A reason to ask, for as long as there is something to say. */
function useReason(asked: Reasons, say: string | null): void {
  useEffect(() => {
    if (!say) return;
    const ask = () => window.confirm(say);
    page = { state: history.state, url: location.href };
    asked.add(ask);
    return () => void asked.delete(ask);
  }, [asked, say]);
}

/** Asks before somebody leaves: for another site, or this page again, in the browser's own words, and for another page of the app, or another brand, in ours. */
export function useAskToStay(unloading: boolean, going: string | null, leavingBrand = going): void {
  useEffect(() => {
    if (!unloading) return;
    agreed = false;
    const ask = (e: BeforeUnloadEvent) => void (agreed || e.preventDefault());
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unloading]);
  useReason(reasons, going);
  useReason(brandReasons, leavingBrand);
}
