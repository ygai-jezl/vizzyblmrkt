import { isOneViewEnabled } from "@/lib/audience/flags";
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

/**
 * Ask the room's questions for the team (ROOM_QUESTIONS_ENABLED, needs ROOM_CHAT_ENABLED): each
 * investor's questions on their page, with Right or Wrong on an answer and Answer it on one it
 * couldn't answer (shown on their room page, and added to the FAQ), Review's rows for a question it
 * couldn't answer and for the same question from three investors, the month's counts on Ask the room,
 * and Vizzy reading them and drafting an answer. It needs the one view too (AUDIENCE_ONE_VIEW_ENABLED),
 * where a person's page lives, so the replies, the panel, Review and Vizzy always agree. Off, none of
 * that shows, and the replies an investor reads never say their question was passed on, since nobody
 * can read it in YouGrow.
 */
export function isRoomQuestionsEnabled(): boolean {
  return isRoomChatEnabled() && isOneViewEnabled() && process.env.ROOM_QUESTIONS_ENABLED === "true";
}
