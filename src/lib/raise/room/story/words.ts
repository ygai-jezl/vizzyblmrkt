import type { MeasureKey } from "@/lib/metrics/measures";
import type { RoomKit } from "../types";
import type { StoryPartKey } from "./types";

/**
 * Your story's words (RAISE_ROOM_STORY_ENABLED), in house style: plain words, no dashes as
 * punctuation, none of the AI tells. The help page quotes them, so the page says what the screen
 * says. Client safe.
 */

/** Each part's label for the team on the Room tab. */
export const STORY_PART_WORDS: Readonly<Record<StoryPartKey, string>> = {
  what: "What you do",
  problem: "The problem",
  solution: "What you do about it",
  ask: "The ask",
  money_for: "What the money is for",
  repays: "How it repays",
};

/** Each part's heading as an investor or a lender reads it. The first part has none: it is the opening line. */
export const STORY_PAGE_HEADS: Readonly<Record<StoryPartKey, string>> = {
  what: "",
  problem: "The problem",
  solution: "What we do",
  ask: "The ask",
  money_for: "What the money is for",
  repays: "How it repays",
};

export const STORY_PAGE_WORDS = {
  numbers: "Where we are",
  about: (brand: string) => `About ${brand}`,
  /** Under a number a person typed into the deck: whose figure it is. */
  own: (brand: string) => `${brand}'s own figure`,
  seen: "Seen by YouGrow",
  from: (tool: string) => `From ${tool}`,
} as const;

/**
 * YouGrow's own numbers as an investor reads them. A slide's names speak to the team ("Visits to your
 * website"), so on the page they say "our"; every other name is the deck's.
 */
export const STORY_NUMBER_NAMES: Partial<Record<MeasureKey, string>> = {
  waitlistSignups: "Sign-ups to our launches",
  waitlistPeople: "People on our list",
  reachablePeople: "People on our list we may email",
  siteSignups: "People who joined on our site",
  inviteSignupRate: "People we invited who signed up",
  ga4Sessions: "Visits to our website",
  cfVisits: "Visits to our website",
  ga4KeyEvents: "Key actions on our website",
  monthlyRevenue: "Revenue",
};

export const STORY_WORDS = {
  title: "Your story",
  line: "A short introduction at the top of every investor's room page, above the files. It starts from your deck's own headlines and you change the words.",
  on: "On",
  off: "Off",
  write: "Write your story",
  change: "Change it",
  /** Opens the whole story on the card, which shows its first line until then. */
  readAll: "Read it all",
  startFrom: "Start from",
  deckOption: (title: string, n: number) => `${title}, version ${n}`,
  fill: "Fill from this deck",
  fillAgain: "Fill again",
  /** Beside Fill while the boxes hold words. */
  fillReplaces: "It replaces what's in the boxes.",
  noDecks: { investor: "Make an investor deck on the Decks tab and its headlines can start this for you.", funding: "Make a lender pack on the Decks tab and its headlines can start this for you." } satisfies Record<RoomKit, string>,
  numbers: "Where you are",
  numbersLine: (max: number) => `Up to ${max}, as they stood in that version of your deck.`,
  numbersFull: (max: number) => `That's ${max}. Untick one to pick another.`,
  noNumbers: "There are no numbers to pick from this deck.",
  filledFrom: (title: string, n: number) => `From ${title}, version ${n}.`,
  stale: (n: number, now: number) => `Filled from version ${n}. The deck is now at version ${now}.`,
  deckGone: "The deck it was filled from isn't there any more. The words stay as they are.",
  filled: "Filled from your deck. Check the words, then save. Investors see nothing new until you do.",
  emptyParts: (names: string) => `Your deck has nothing to use for: ${names}. Write it yourself, or leave it empty and it won't show.`,
  /** The story was written for the other list. */
  otherKit: {
    investor: "Your story was written for an investor round, so it isn't on this room. Saving one for a loan or a grant replaces it.",
    funding: "Your story was written for a loan or a grant, so it isn't on this room. Saving one for an investor round replaces it.",
  } satisfies Record<RoomKit, string>,
  save: "Save",
  saved: "Saved. Investors don't see it until you turn it on.",
  savedLive: "Saved. Investors see it now.",
  savedEmpty: "Saved with nothing in it, so nothing shows on the room page.",
  liveNote: "It's on every investor's page, so they see a change as soon as you save.",
  preview: "See it as an investor does",
  previewTitle: "Your room page, as an investor sees it",
  previewNote: "Links don't open here, and Ask the room isn't shown.",
  closePreview: "Close",
  turnOn: "Turn on",
  turnOff: "Turn off",
  confirmTitle: "Before you turn it on",
  confirmLinks: (n: number) => (n === 0 ? "It shows on every room link you make from now on." : n === 1 ? "The room link you've already made shows it from now on too." : `The ${n} room links you've already made show it from now on too.`),
  confirm: "Turn it on",
  cancel: "Cancel",
  /** The deck's own check on the ask, said of the story (docs/checks.ts TERMS_RE). */
  terms: "It names a valuation or terms. Leave them out and talk them through in the meeting.",
  /** A story from a deck in another language: the check above reads English only. */
  termsUnread: "YouGrow only spots a valuation or terms in English, so read this story for them yourself.",
  memberNote: "Only admins change your story.",
  /** While the card reads the story again for the list just picked above. */
  reading: "Reading your story for this list.",
  boxesClosed: "The room's list changed, so the boxes closed. What you typed wasn't saved.",
  empty: "Nothing written yet.",
} as const;

/**
 * Shown before a story for an investor round is turned on: the reminder shown before an investor deck
 * is saved as a PDF (UK_PROMOTION_REMINDER), said of the page. A lawyer to confirm, as that one.
 */
export const STORY_UK_REMINDER =
  "Inviting investment on this page is a financial promotion in the UK. Send room links only to people an exemption covers. Ask your lawyer which one applies.";

/** What the card says when a change is refused. */
export const STORY_MESSAGES: Readonly<Record<string, string>> = {
  not_included: "The data room is part of the Raise kit, which isn't on your plan.",
  forbidden: STORY_WORDS.memberNote,
  rate_limited: "Too many changes at once. Wait a minute and try again.",
  room_unreadable: "The room couldn't be read, so nothing was changed. Ask whoever runs your YouGrow to look at it.",
  deck_gone: "That deck, or that version of it, isn't there any more. Pick another deck and fill it again.",
  wrong_kit: "Your room's list changed since this page loaded. Reload the page.",
  changed: "Someone changed your story since this page loaded, so nothing was done. Copy any words you want to keep, then reload the page.",
  unread: "That couldn't be read just now, so nothing was changed. Try again in a minute.",
  empty: "Write at least one part before you turn it on.",
  invalid_input: "That can't be saved. Check the words and try again.",
};

export function storyMessage(error: string | undefined): string {
  return (error && STORY_MESSAGES[error]) || "Something went wrong. Try again.";
}

/** Every string the story shows, for the house style test. */
export const ALL_STORY_STRINGS: readonly string[] = [
  ...Object.values(STORY_PART_WORDS),
  ...Object.values(STORY_PAGE_HEADS).filter(Boolean),
  ...Object.values(STORY_PAGE_WORDS).flatMap((v) => (typeof v === "function" ? [v("Acme")] : [v])),
  ...Object.values(STORY_NUMBER_NAMES),
  ...Object.values(STORY_WORDS).flatMap((v) => (typeof v === "string" ? [v] : [])),
  ...Object.values(STORY_WORDS.noDecks),
  ...Object.values(STORY_WORDS.otherKit),
  STORY_WORDS.deckOption("Acme seed", 4),
  STORY_WORDS.numbersLine(3),
  STORY_WORDS.numbersFull(3),
  STORY_WORDS.filledFrom("Acme seed", 4),
  STORY_WORDS.stale(4, 6),
  STORY_WORDS.emptyParts("The problem"),
  STORY_WORDS.confirmLinks(0),
  STORY_WORDS.confirmLinks(1),
  STORY_WORDS.confirmLinks(4),
  STORY_UK_REMINDER,
  ...Object.values(STORY_MESSAGES),
];
