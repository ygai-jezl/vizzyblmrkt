import type { RoomGroup, RoomKit, RoomStatus, RoomWhere } from "./types";

/**
 * The data room's words (RAISE_ROOM_ENABLED), in house style: plain words, no dashes as punctuation,
 * none of the AI tells. The help page quotes them, so the page says what the screen says. Client safe.
 */

export const ROOM_WORDS = {
  tab: "Room",
  title: "Data room",
  line: "What investors or lenders usually ask for in diligence. Point each item at the file in your own tool. YouGrow keeps the link, the status and your note, never the file.",
  kitLabel: "The list for",
  progress: (ready: number, counted: number) => `${ready} of ${counted} ready`,
  status: "Status",
  link: "Link",
  linkPlaceholder: "Paste the link from your own tool",
  where: "Where it lives",
  wherePick: "Pick one",
  note: "Note",
  notePlaceholder: "One line for your team. No personal details.",
  edit: "Edit",
  save: "Save",
  cancel: "Cancel",
  open: "Open",
  hide: "Hide",
  show: "Show again",
  remove: "Remove",
  hidden: (n: number) => (n === 1 ? "1 hidden item" : `${n} hidden items`),
  add: "Add an item",
  addName: "Item",
  addGroup: "Section",
  memberNote: "Only admins change the room.",
  notIncluded: "The data room is part of the Raise kit, which isn't on your plan.",
  filesStay: "Files stay in your own tool. Check each file's sharing lets the right people in.",
} as const;

export const ROOM_KIT_WORDS: Readonly<Record<RoomKit, string>> = {
  investor: "An investor round",
  funding: "A loan or a grant",
};

export const ROOM_STATUS_WORDS: Readonly<Record<RoomStatus, string>> = {
  ready: "Ready",
  missing: "Missing",
  not_needed: "Not needed",
};

export const ROOM_WHERE_WORDS: Readonly<Record<RoomWhere, string>> = {
  google_drive: "Google Drive",
  dropbox: "Dropbox",
  notion: "Notion",
  papermark: "Papermark",
  docsend: "DocSend",
  onedrive: "OneDrive",
  box: "Box",
  other: "Somewhere else",
};

export const ROOM_GROUP_WORDS: Readonly<Record<RoomGroup, string>> = {
  company: "Company",
  money: "Money",
  customers: "Customers and product",
  team: "Team",
  legal: "Legal",
  plan: "The plan",
  grant: "Grant only",
  other: "Other",
};

/** What the Room tab says when a change is refused. */
export const ROOM_MESSAGES: Readonly<Record<string, string>> = {
  bad_link: "That link can't be kept. Paste a full https link from your own tool, such as Google Drive or Dropbox.",
  room_full: "The room is full. Remove an item you added before adding another.",
  not_found: "That item isn't in the room any more. Reload the page.",
  not_included: ROOM_WORDS.notIncluded,
  forbidden: ROOM_WORDS.memberNote,
  rate_limited: "Too many changes at once. Wait a minute and try again.",
  room_unreadable: "The room couldn't be read, so nothing was changed. Ask whoever runs your YouGrow to look at it.",
  invalid_input: "That change can't be kept. Check the item's words and link, then try again.",
};

export function roomMessage(error: string | undefined): string {
  return (error && ROOM_MESSAGES[error]) || "Something went wrong. Try again.";
}

/** Every string the room shows, for the house style test. */
export const ALL_ROOM_STRINGS: readonly string[] = [
  ...Object.values(ROOM_WORDS).flatMap((v) => (typeof v === "function" ? [] : [v])),
  ROOM_WORDS.progress(9, 14),
  ROOM_WORDS.hidden(1),
  ROOM_WORDS.hidden(3),
  ...Object.values(ROOM_KIT_WORDS),
  ...Object.values(ROOM_STATUS_WORDS),
  ...Object.values(ROOM_WHERE_WORDS),
  ...Object.values(ROOM_GROUP_WORDS),
  ...Object.values(ROOM_MESSAGES),
];
