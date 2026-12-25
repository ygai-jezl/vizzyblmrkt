/** Where the data room lives in the admin. Plain strings, shared by server and client code. */

/** Content › Raise kit, Room tab. */
export const ROOM_HREF = "/admin/raise?tab=room";

/** The room's admin API. */
export const ROOM_API = "/api/admin/raise/room";

/** A person's room link, and I sent it, on Send the room (RAISE_ROOM_LINKS_ENABLED). */
export const ROOM_LINKS_API = "/api/admin/raise/room/links";
export const ROOM_SENT_API = "/api/admin/raise/room/sent";

/** The cap table's lines under the room's items, read live for the team (RAISE_CAP_TABLE_ENABLED). */
export const ROOM_CAP_TABLE_API = "/api/admin/raise/room/cap-table";

/** Room › Your story (RAISE_ROOM_STORY_ENABLED): its API, and its card on the Room tab (its heading's id is room-story-h). */
export const ROOM_STORY_API = "/api/admin/raise/room/story";
export const ROOM_STORY_HREF = `${ROOM_HREF}#room-story-h`;

/** Room › Ask the room (ROOM_CHAT_ENABLED). */
export const ROOM_CHAT_API = "/api/admin/raise/room/chat";

/** Ask the room's questions for the team (ROOM_QUESTIONS_ENABLED): a person's, Answer it, Right or Wrong, Not now. */
export const ROOM_QUESTIONS_API = "/api/admin/raise/room/questions";

/** The FAQ, under the decks on Content › Raise kit (its heading's id is faq-h). */
export const RAISE_FAQ_HREF = "/admin/raise#faq-h";
