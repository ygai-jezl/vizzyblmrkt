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

/**
 * Data room links (RAISE_ROOM_LINKS_ENABLED, room PR 3): a private room page per investor at
 * /room/r-..., no sign in and kept out of search; Send the room on a person drafts a note the admin
 * sends; I sent it sets Room shared and Last touch; Review lists people in Diligence (Decision on a
 * loan or grant) while the room has gaps. Needs the room. Each link also needs the brand's Raise kit
 * grant when it is made and every time it is opened.
 *
 * Off, every room page says the room isn't available, Send the room and the Review item are gone,
 * and links already made stay kept for when it is on again.
 */
export function isRaiseRoomLinksEnabled(): boolean {
  return isRaiseRoomEnabled() && process.env.RAISE_ROOM_LINKS_ENABLED === "true";
}
