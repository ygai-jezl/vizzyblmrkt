import { isConnectorPersonalDataEnabled, isGoogleDriveConnectorEnabled, isMcpConnectorsEnabled, isPapermarkConnectorEnabled } from "@/lib/connectors/flags";
import { isRaiseKitEnabled } from "@/lib/raise/docs/flags";
import { isRaisePipelineEnabled } from "@/lib/raise/pipeline/flags";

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

/**
 * Your story (RAISE_ROOM_STORY_ENABLED): a short introduction above the files on every investor's room
 * page, filled from a deck's own headlines and numbers and changed by an admin, with no AI. One per
 * brand, off until an admin turns it on. Needs data room links, as only their pages show it.
 *
 * Off, the Room tab has no story card, every room page is as it was, Ask the room and Vizzy don't
 * read it, and a story already written stays kept for when it is on again.
 */
export function isRoomStoryEnabled(): boolean {
  return isRaiseRoomLinksEnabled() && process.env.RAISE_ROOM_STORY_ENABLED === "true";
}

/**
 * Get your room ready (RAISE_ROOM_PATH_ENABLED): one card at the top of Raise kit's Decks tab that says
 * what comes next, from the deck to the first investor's private link, each step ticked from what is
 * there. Needs data room links and the board, as a link is made only for someone on it.
 *
 * Off, there is no card and Vizzy's read of the room says nothing of it. Nothing is stored either way.
 */
export function isRoomPathEnabled(): boolean {
  return isRaiseRoomLinksEnabled() && isRaisePipelineEnabled() && process.env.RAISE_ROOM_PATH_ENABLED === "true";
}

/**
 * Before you send (RAISE_SEND_CHECK_ENABLED): once a private link exists, the same card says what to look
 * at before the room goes to someone new: the deck's own Needs and checks, the files that aren't ready
 * and the FAQ's unanswered questions. One line of it shows on Send the room, and Vizzy reads it with the
 * room. Needs Get your room ready, whose card it takes over.
 *
 * Off, the card goes once a link exists, as before. Nothing is stored either way.
 */
export function isSendCheckEnabled(): boolean {
  return isRoomPathEnabled() && process.env.RAISE_SEND_CHECK_ENABLED === "true";
}

/**
 * Vizzy and the data room (RAISE_ROOM_VIZZY_ENABLED, room PR 2): Vizzy's get_raise_room reads the room
 * (names, statuses, where each file lives and notes, never a link or a file) and room_propose
 * suggests Missing or Not needed with a note for one item. A suggestion waits under its item on the
 * Room tab and in Review until an admin confirms or dismisses it. Needs the room; every call also
 * needs the brand's Raise kit grant.
 *
 * Off, Vizzy's room tools answer that they aren't switched on, the waiting lines and the Review rows
 * are gone, and suggestions already made stay until they run out of time.
 */
export function isRaiseRoomVizzyEnabled(): boolean {
  return isRaiseRoomEnabled() && process.env.RAISE_ROOM_VIZZY_ENABLED === "true";
}

/**
 * Pick from Drive in the data room (CONNECTOR_GOOGLE_DRIVE_ENABLED, with the room): an admin who
 * signed in to a Google Drive and Slides connection picks a file for an item in Google's Picker, and
 * the room keeps what Drive says about it and checks it again (on pick, on Check again, and in the
 * background for items not checked for 6 hours when the Room tab opens). No switch of its own.
 *
 * Off, the room is as it was before Drive: no Pick from Drive, no file lines, no checks, Vizzy and
 * the investor page as before, and picked files stay kept for when it is on again.
 */
export function isRoomDriveEnabled(): boolean {
  return isRaiseRoomEnabled() && isGoogleDriveConnectorEnabled();
}

/**
 * Who opened the room's Papermark links (RAISE_ROOM_VIEWS_ENABLED): an item whose link is one of the
 * brand's Papermark links shows how often and by how many people it was opened. Needs the room, the
 * Papermark connector and MCP connectors (CONNECTOR_MCP_ENABLED), since Papermark is read through its
 * own MCP server.
 */
export function isRoomViewsEnabled(): boolean {
  return isRaiseRoomEnabled() && isPapermarkConnectorEnabled() && isMcpConnectorsEnabled() && process.env.RAISE_ROOM_VIEWS_ENABLED === "true";
}

/** The brand's own people who opened a link, by name: only while this copy reads personal data from connectors too. */
export function isRoomViewsPeopleEnabled(): boolean {
  return isRoomViewsEnabled() && isConnectorPersonalDataEnabled();
}
