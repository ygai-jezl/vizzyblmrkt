import { isRaiseRoomLinksEnabled } from "@/lib/raise/room/flags";

/**
 * Ask the room (ROOM_CHAT_ENABLED): on an investor's private room page, a box where they ask a
 * question and get an answer only from what the brand approved for investors, with its source, or a
 * polite hand off. Every question is kept for the brand for VIZZY_CHAT_DAYS (180 by default). Needs
 * data room links; each brand also needs the plan feature room_chat (Ultra and above) and the Raise
 * kit, and turns it on itself. Server only: pages pass what is on to their client components.
 *
 * Off, the box is gone from every room page, a question posted is refused, Ask the room is gone from
 * the Room tab and its help page is gone (404). Questions already kept stay until their time is up.
 */
export function isRoomChatEnabled(): boolean {
  return isRaiseRoomLinksEnabled() && process.env.ROOM_CHAT_ENABLED === "true";
}
