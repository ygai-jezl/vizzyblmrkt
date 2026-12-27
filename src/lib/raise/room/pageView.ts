import type { ThreadItem } from "./chat/types";
import type { RoomStoryView } from "./story/view";
import { ROOM_GROUP_WORDS } from "./words";
import { pageOpens, readyForInvestors, roomLink, roomView, type RoomDoc, type RoomGroup } from "./types";

/**
 * What an investor's room page shows (RAISE_ROOM_LINKS_ENABLED), from the brand's room as it is now.
 * Pure and client safe.
 *
 * Shows: the brand, who it was shared with, the brand's own story while it is on, "N of M ready", and
 * each section's items. A Ready item
 * with a link shows Open (pageOpens); every other item that counts shows "On its way". With Drive on
 * (`files`), a Ready item whose picked file Drive last said is in the trash or gone shows no Open
 * and doesn't count as ready: the page reads the kept check and never calls Drive. Never: items marked Not needed, hidden items,
 * notes, where a file lives, a picked file's name or check, who changed what, or anything about other
 * investors or the board.
 */

export interface RoomPageItem {
  name: string;
  /** The file's own address in the brand's tool: only for a Ready item with a link. */
  link: string | null;
}

export interface RoomPageSection {
  group: RoomGroup;
  title: string;
  items: RoomPageItem[];
}

export interface RoomPageView {
  brand: string;
  /** A relative or absolute image address for the brand's logo, or null. */
  logo: string | null;
  name: string | null;
  firm: string | null;
  ready: number;
  counted: number;
  sections: RoomPageSection[];
  /** Ask the room's box (ROOM_CHAT_ENABLED), or null when this link doesn't offer it. */
  ask?: RoomAskView | null;
  /** The brand's own introduction above the files (RAISE_ROOM_STORY_ENABLED), or null when it has none on. */
  story?: RoomStoryView | null;
}

/** Ask the room on the page: the link's own questions and replies, and where the form posts. */
export interface RoomAskView {
  brand: string;
  /** The name a hand off gives. */
  who: string;
  /** The page's own address, which the form posts to. */
  action: string;
  /** The brand's privacy policy. */
  privacy: string;
  /** How long questions are kept (VIZZY_CHAT_DAYS). */
  days: number;
  /** What the last post said, when it was refused. */
  note: string | null;
  thread: ThreadItem[];
  /** The team reads the questions in YouGrow (ROOM_QUESTIONS_ENABLED), so the notice says so. */
  passOn?: boolean;
}

export function roomPageView(
  room: Pick<RoomDoc, "kit" | "items" | "custom" | "updatedAt"> | null,
  who: { brand: string; logo: string | null; name: string | null; firm: string | null },
  opts: { files?: boolean } = {},
): RoomPageView {
  const v = roomView(room, undefined, { files: opts.files === true });
  const sections: RoomPageSection[] = [];
  let ready = 0;
  for (const item of v.items) {
    if (readyForInvestors(item)) ready += 1;
    if (item.status === "not_needed") continue;
    // The link is checked again as it is shown: only an https address the room would keep now.
    const shown: RoomPageItem = { name: item.name, link: pageOpens(item) && item.link ? roomLink(item.link) : null };
    const last = sections[sections.length - 1];
    if (last && last.group === item.group) last.items.push(shown);
    else sections.push({ group: item.group, title: ROOM_GROUP_WORDS[item.group], items: [shown] });
  }
  return { brand: who.brand, logo: who.logo, name: who.name, firm: who.firm, ready, counted: v.counted, sections };
}
