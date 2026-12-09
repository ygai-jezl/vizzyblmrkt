import { isRaiseKitEnabled } from "@/lib/raise/docs/flags";

/**
 * The data room (RAISE_ROOM_ENABLED): a checklist on Content › Raise kit of what investors or lenders
 * usually ask for in diligence, each item pointing at where the file already lives in the brand's own
 * tool. YouGrow keeps the item's name, status, link, where it lives and a one line note, never the
 * file. Needs the Raise kit; every call also needs the brand's Raise kit grant. Server only: pages
 * pass what is on to their client components.
 *
 * Off, the Room tab, its route and its help page are gone (404), and a room already kept stays as it
 * was.
 */
export function isRaiseRoomEnabled(): boolean {
  return isRaiseKitEnabled() && process.env.RAISE_ROOM_ENABLED === "true";
}
