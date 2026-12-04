import { isRaiseKitEnabled, isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";

/**
 * Investor updates (Content › Raise kit › Updates, needs RAISE_KIT_ENABLED): a private list people
 * join from a link, and a monthly update drafted from the brand's real numbers that an admin sends
 * to the people who confirmed. Off, no route answers but 404 and the tab and page are gone; a list
 * already made keeps its private page (the launch's own linkOnly), and queued emails wait.
 */
export function isRaiseUpdatesEnabled(): boolean {
  return isRaiseKitEnabled() && process.env.RAISE_UPDATES_ENABLED === "true";
}

/** Vizzy drafting and changing updates from chat (needs VIZZY_RAISE_ENABLED too). Never sending. */
export function isVizzyRaiseUpdatesEnabled(): boolean {
  return isRaiseUpdatesEnabled() && isVizzyRaiseEnabled();
}
