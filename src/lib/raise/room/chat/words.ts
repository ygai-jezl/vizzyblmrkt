import type { BrandLineKey, DeclineKind, RoomOutcome, SourceKind } from "./types";

/**
 * Every word Ask the room shows (ROOM_CHAT_ENABLED): on the investor's room page, in its replies and
 * on Room › Ask the room. Plain words, no dashes, none of the AI tells (words.test.ts checks). The
 * help page quotes these. Pure and client safe.
 */

/** The name a reply gives: the one the brand set, else "the <brand> team". */
export function handoffName(brand: string, name: string | null | undefined): string {
  return name?.trim() || `the ${brand.trim() || "company"} team`;
}

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** What the investor reads back, by how their question ended. */
export const ROOM_REPLY_WORDS = {
  handOff: (who: string) => `That's one for ${who} directly. I've passed your question on, and ${who} will come back to you.`,
  capped: (who: string) => `${capital(who)} will pick up from here. I've passed your question on.`,
  declined: {
    terms: (who: string) => `I can't talk about valuation or terms here. ${capital(who)} can, and I've let them know you asked.`,
    lending: (who: string) => `I can't talk about rates, security or repayment terms here. ${capital(who)} can, and I've let them know you asked.`,
    returns: (who: string) => `I can't talk about returns or exits here. ${capital(who)} can, and I've let them know you asked.`,
    other_investors: (who: string) => `I can't talk about other investors here. ${capital(who)} can, and I've let them know you asked.`,
    advice: (who: string) => `I can't give legal, tax or investment advice. Your own adviser is the right person for that, and I've let ${who} know you asked.`,
    future: (who: string) => `I can't make promises about what happens next. ${capital(who)} can talk you through the plan, and I've let them know you asked.`,
  } satisfies Record<DeclineKind, (who: string) => string>,
} as const;

/** The reply for a question code turned down. */
export function declinedReply(kind: DeclineKind, who: string): string {
  return ROOM_REPLY_WORDS.declined[kind](who);
}

/** Where an answer's words came from, as the page labels it. */
export function sourceLabel(kind: SourceKind, brand: string, slide?: number): string {
  switch (kind) {
    case "deck":
      return slide ? `From the deck, slide ${slide}` : "From the deck";
    case "faq":
      return `From ${brand}'s FAQ`;
    case "room":
      return "From the data room";
    case "brand":
      return `From ${brand}'s own description`;
  }
}

/** The box on the investor's room page. */
export const ROOM_ASK_WORDS = {
  title: (brand: string) => `Ask ${brand}`,
  line: (brand: string) => `Answers are ${brand}'s own words from its materials, shown as written, with where they come from. Not advice, not an offer.`,
  label: (brand: string) => `Ask a question about ${brand}`,
  ask: "Ask",
  notice: (brand: string, days: number = 180) => `Ask ${brand} is an AI. ${brand} keeps your questions and answers for ${days} days and reads them.`,
  privacy: (brand: string) => `${brand}'s privacy policy`,
  you: "You",
  notAnswered: "Passed on",
  turnedDown: "Not answered here",
  long: "Keep your question under 500 characters and ask again.",
  failed: "That question didn't send. Ask it again.",
} as const;

/** What the status after a question says on the page, by the code the page was sent back with. */
export const ROOM_ASK_NOTES: Readonly<Record<string, string>> = {
  long: ROOM_ASK_WORDS.long,
  failed: ROOM_ASK_WORDS.failed,
};

/** The note for a code from the page's address, or null: only the codes above, never one the object inherits. */
export function roomAskNote(code: string | null | undefined): string | null {
  return code && Object.hasOwn(ROOM_ASK_NOTES, code) ? ROOM_ASK_NOTES[code]! : null;
}

/** The brand map lines a founder may tick, as Ask the room names them. */
export const BRAND_LINE_WORDS: Readonly<Record<BrandLineKey, string>> = {
  statement: "What you do and who it is for",
  category: "Your category",
  audiences: "Who it is for",
  products: "Your products",
  use_cases: "What people use it for",
  is_not: "What it is not",
};

/** How a question ended, as Try it names it. */
export const OUTCOME_WORDS: Readonly<Record<RoomOutcome, string>> = {
  answered: "Answered",
  handed_off: "Passed on",
  declined: "Turned down",
  capped: "Over the cap",
};

/** Room › Ask the room, for the brand's team. */
export const ROOM_CHAT_WORDS = {
  title: "Ask the room",
  line: "Investors with a room link can ask a question on their page. It answers only from what you approved for investors, with its source, and passes everything else to you.",
  on: "On",
  off: "Off",
  planNeeded: "Ask the room comes with Ultra and Enterprise, and your plan doesn't include it.",
  privacyNeeded: "Add your privacy policy web address in Settings, Sending first. Your room page links to it under the box.",
  turnOn: "Turn on Ask the room",
  turnOff: "Turn off Ask the room",
  knowsTitle: "What it knows",
  deck: "The deck each investor was sent",
  deckLine: "The exact version their Deck sent names. Anyone not sent one, or sent a deck that has gone, gets the deck you choose below, or none.",
  deckChoice: "Deck for anyone not sent one",
  deckNone: "None",
  deckOf: (title: string, n: number) => `${title}, version ${n}`,
  noDeck: "No deck",
  slides: (n: number) => (n === 1 ? "1 slide" : `${n} slides`),
  faq: "FAQ answers you wrote or accepted",
  faqLine: (drafts: number) =>
    drafts === 0
      ? "Answers Vizzy drafted are used only once you accept them."
      : drafts === 1
        ? "1 answer Vizzy drafted waits for you, and isn't used until you accept it."
        : `${drafts} answers Vizzy drafted wait for you, and aren't used until you accept them.`,
  answers: (n: number) => (n === 1 ? "1 answer" : `${n} answers`),
  room: "The room's item names and status",
  roomLine: "Never a file or its link.",
  items: (n: number) => (n === 1 ? "1 item" : `${n} items`),
  brand: "Lines from your brand map",
  brandLine: "Tick the ones investors may be told.",
  ticked: (n: number, of: number) => `${n} of ${of}`,
  never: "Never: People, your board, other investors, notes, drafts, knowledge or files.",
  nameLabel: "Name in a hand off",
  nameHint: (brand: string) => `For example Alex. Empty: the ${brand} team.`,
  save: "Save",
  saved: "Saved.",
  capsTitle: "Caps",
  caps: (used: number) => `20 a day per investor · 300 a month for your brand · ${used} used this month`,
  linksTitle: "Investors with a room link",
  linksLine: "Turn it off for one investor here. The 50 newest links are listed.",
  noLinks: "No room links yet. Make one from Send the room on a person on your board.",
  linkOn: "On for them",
  linkOff: "Off for them",
  tryTitle: (who: string) => `Try it as ${who}`,
  tryLine: "Asks with exactly what their link would see. Not kept as their question. Uses credits.",
  tryAs: "Try it as",
  tryAsk: "Try it",
  outcome: (o: RoomOutcome) => OUTCOME_WORDS[o],
  deleteQuestions: "And delete their Ask the room questions",
} as const;

/** What the panel says when a step is refused. */
export const ROOM_CHAT_MESSAGES: Readonly<Record<string, string>> = {
  not_included: ROOM_CHAT_WORDS.planNeeded,
  no_privacy: ROOM_CHAT_WORDS.privacyNeeded,
  forbidden: "Only admins change Ask the room.",
  none: "This person has no room link any more. Reload the page.",
  deck_gone: "That deck isn't there any more. Reload the page and choose another.",
  off_full: "Ask the room is already off for 500 investors, as many as it keeps. Turn it back on for someone first, or turn it off for everyone.",
  room_unreadable: "Your data room can't be read right now, so nothing was changed. Try again later.",
  rate_limited: "Too many questions at once. Wait a minute and try again.",
  invalid_input: "That can't be saved. Reload the page and try again.",
  empty: "Type a question first.",
  long: ROOM_ASK_WORDS.long,
};

export function roomChatMessage(error: string | undefined): string {
  return (error && Object.hasOwn(ROOM_CHAT_MESSAGES, error) && ROOM_CHAT_MESSAGES[error]) || "Something went wrong. Try again.";
}

/** Every string Ask the room shows, for the house style test. */
export const ALL_ROOM_CHAT_STRINGS: readonly string[] = [
  ROOM_REPLY_WORDS.handOff("Alex"),
  ROOM_REPLY_WORDS.handOff(handoffName("Acme", null)),
  ROOM_REPLY_WORDS.capped("Alex"),
  ROOM_REPLY_WORDS.capped(handoffName("Acme", "")),
  ...Object.values(ROOM_REPLY_WORDS.declined).flatMap((f) => [f("Alex"), f(handoffName("Acme", null))]),
  ...(["deck", "faq", "room", "brand"] as const).map((k) => sourceLabel(k, "Acme", 6)),
  sourceLabel("deck", "Acme"),
  ...Object.values(ROOM_ASK_WORDS).flatMap((v) => (typeof v === "function" ? [v("Acme")] : [v])),
  ...Object.values(BRAND_LINE_WORDS),
  ...Object.values(OUTCOME_WORDS),
  ...Object.values(ROOM_CHAT_WORDS).flatMap((v) => (typeof v === "function" ? [] : [v])),
  ROOM_CHAT_WORDS.deckOf("Acme seed", 3),
  ROOM_CHAT_WORDS.slides(1),
  ROOM_CHAT_WORDS.slides(12),
  ROOM_CHAT_WORDS.faqLine(0),
  ROOM_CHAT_WORDS.faqLine(1),
  ROOM_CHAT_WORDS.faqLine(3),
  ROOM_CHAT_WORDS.answers(9),
  ROOM_CHAT_WORDS.items(14),
  ROOM_CHAT_WORDS.ticked(2, 6),
  ROOM_CHAT_WORDS.nameHint("Acme"),
  ROOM_CHAT_WORDS.caps(41),
  ROOM_CHAT_WORDS.tryTitle("Jo Example"),
  ...Object.values(ROOM_CHAT_MESSAGES),
];
