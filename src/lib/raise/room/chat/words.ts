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

/**
 * What the investor reads back, by how their question ended, while the team reads the questions in
 * YouGrow (ROOM_QUESTIONS_ENABLED): a hand off says it was passed on, and it was.
 */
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

/**
 * The same replies while nobody can read the questions in YouGrow (ROOM_QUESTIONS_ENABLED off): they
 * never say a question was passed on, and send the investor to the person instead.
 */
export const ROOM_DIRECT_WORDS = {
  handOff: (who: string) => `That's one for ${who} directly, so please ask them.`,
  capped: (who: string) => `I can't take more questions here right now. Please ask ${who} directly.`,
  declined: {
    terms: (who: string) => `I can't talk about valuation or terms here. ${capital(who)} can, so please ask them.`,
    lending: (who: string) => `I can't talk about rates, security or repayment terms here. ${capital(who)} can, so please ask them.`,
    returns: (who: string) => `I can't talk about returns or exits here. ${capital(who)} can, so please ask them.`,
    other_investors: (who: string) => `I can't talk about other investors here. ${capital(who)} can, so please ask them.`,
    advice: (_who: string) => "I can't give legal, tax or investment advice. Your own adviser is the right person for that.",
    future: (who: string) => `I can't make promises about what happens next. ${capital(who)} can talk you through the plan, so please ask them.`,
  } satisfies Record<DeclineKind, (who: string) => string>,
} as const;

/** The replies to use: passed on while the team reads the questions in YouGrow, else direct. */
export function replyWords(passOn: boolean): typeof ROOM_REPLY_WORDS | typeof ROOM_DIRECT_WORDS {
  return passOn ? ROOM_REPLY_WORDS : ROOM_DIRECT_WORDS;
}

/** The reply for a question code turned down. */
export function declinedReply(kind: DeclineKind, who: string, passOn = true): string {
  return replyWords(passOn).declined[kind](who);
}

/** The label over a person's own answer under a question on the investor's room page. */
export function answeredByLabel(who: string): string {
  return `${capital(who)} answered`;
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
    // True after the story is changed or turned off too, as an answer already given stays on their page.
    case "story":
      return `From ${brand}'s own introduction`;
    // A kind a later release kept, read by this one after a rollback.
    default:
      return `From ${brand}`;
  }
}

/** The box on the investor's room page. */
export const ROOM_ASK_WORDS = {
  title: (brand: string) => `Ask ${brand}`,
  line: (brand: string) => `Answers are ${brand}'s own words from its materials, shown as written, with where they come from. Not advice, not an offer.`,
  label: (brand: string) => `Ask a question about ${brand}`,
  ask: "Ask",
  notice: (brand: string, days: number = 180) => `Ask ${brand} is an AI. ${brand} keeps your questions and answers for ${days} days and reads them.`,
  /** The notice while nobody reads the questions in YouGrow (ROOM_QUESTIONS_ENABLED off). */
  noticeKept: (brand: string, days: number = 180) => `Ask ${brand} is an AI. ${brand} keeps your questions and answers for ${days} days.`,
  privacy: (brand: string) => `${brand}'s privacy policy`,
  you: "You",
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

/** How a question ended, as Try it names it, while the team reads the questions (ROOM_QUESTIONS_ENABLED). */
export const OUTCOME_WORDS: Readonly<Record<RoomOutcome, string>> = {
  answered: "Answered",
  handed_off: "Passed on",
  declined: "Turned down",
  capped: "Over the cap",
};

/** The same, while nobody reads them in YouGrow: nothing is passed on. */
export const OUTCOME_DIRECT_WORDS: Readonly<Record<RoomOutcome, string>> = { ...OUTCOME_WORDS, handed_off: "Sent to you directly" };

/** Room › Ask the room, for the brand's team. */
export const ROOM_CHAT_WORDS = {
  title: "Ask the room",
  line: "Investors with a room link can ask a question on their page. It answers only from what you approved for investors, with its source, and passes everything else to you.",
  /** The line while nobody reads the questions in YouGrow (ROOM_QUESTIONS_ENABLED off). */
  lineDirect: "Investors with a room link can ask a question on their page. It answers only from what you approved for investors, with its source, and asks them to put anything else to you directly.",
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
  /** Your story (RAISE_ROOM_STORY_ENABLED). Its card above turns it on, so this row never says whether it is. */
  story: "Your story",
  storyLine: "Its words and numbers, while it's on the room page.",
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
  outcome: (o: RoomOutcome, passOn = true) => (passOn ? OUTCOME_WORDS : OUTCOME_DIRECT_WORDS)[o],
  deleteQuestions: "And delete their Ask the room questions",
} as const;

/** A person's questions, on their page (ROOM_QUESTIONS_ENABLED). */
export const ROOM_QUESTIONS_WORDS = {
  title: (first: string | null) => (first ? `Questions from ${first}` : "Questions from their room page"),
  line: "What they asked Ask the room on their room page, newest first. Only your team sees this.",
  none: "No questions yet.",
  more: (n: number) => (n === 1 ? "1 older question isn't shown." : `${n} older questions aren't shown.`),
  moreCapped: "Only their newest questions are shown.",
  answered: "Answered",
  notAnswered: "Not answered",
  /** One Ask the room couldn't answer, that the team has answered on their page. */
  teamAnswered: "Answered by your team",
  turnedDown: (kind: string) => `Turned down: ${kind}`,
  overCap: "Over the cap",
  from: (labels: string) => `From ${labels}`,
  youAnswered: (who: string) => `${capital(who)} answered on their page`,
  right: "Right",
  wrong: "Wrong",
  markedRight: "You marked this right.",
  markedWrong: "You marked this wrong. Change the answer it came from so the next investor gets a better one.",
  fixFaq: "Change the FAQ answer",
  fixDeck: "Open the deck",
  /** An answer that came from Your story (RAISE_ROOM_STORY_ENABLED). */
  fixStory: "Change your story",
  undo: "Undo",
  answerIt: "Answer it",
  answerLabel: "Your answer",
  answerHint: "It shows under the question on their room page, as yours, while this link is theirs and Ask the room is on for them.",
  notOnPage: "Their room page doesn't show this question any more: their link was replaced or switched off, or Ask the room is off for them. Your answer still goes into your FAQ if you keep the question below.",
  faqLabel: "The question, as it goes into your FAQ",
  faqHint: "Check the words: take out anything that says who asked. Leave it empty to answer them only, not the FAQ.",
  faqJoined: (q: string) => `In your FAQ as "${q}".`,
  openFaq: "Open your FAQ",
  trickNote: "This looked like an attempt to give Ask the room orders, so it never goes into your FAQ. You can still answer them on their page.",
  vizzyDraft: "Vizzy drafted this from your decks and FAQ. Fill in any [Add: ] part it left, and check it before you send it.",
  faqNow: (answer: string) => `Your FAQ answers this now: "${answer}" Sending replaces it.`,
  changedSince: "Someone changed your FAQ answer since you answered them. Sending replaces it, and your answer on their page.",
  conflictStale: (answer: string | null) => (answer ? `Someone changed this FAQ answer since you opened it. It now says: "${answer}"` : "Someone changed this FAQ answer since you opened it."),
  conflictExists: (q: string, answer: string | null) => (answer ? `Your FAQ already answers "${q}": "${answer}"` : `Your FAQ already has "${q}".`),
  replaceIt: "Replace it with mine",
  keepIt: "Keep it, answer them only",
  send: "Send answer",
  sending: "Sending…",
  cancel: "Cancel",
  askVizzy: "Ask Vizzy to draft",
  notNow: "Not now",
  /** What Ask Vizzy to draft sends: the question's id only. Vizzy reads its words with get_room_questions, as data. */
  vizzyAsk: (id: string) => `Draft an answer to room question ${id} for me to check. Read it with get_room_questions first.`,
} as const;

/** The kinds of turned down question, as the team reads them. */
export const DECLINE_KIND_WORDS: Readonly<Record<DeclineKind, string>> = {
  terms: "valuation or terms",
  lending: "a lender's terms",
  returns: "returns or exits",
  other_investors: "other investors",
  advice: "advice",
  future: "promises about the future",
};

/** Review's rows for Ask the room (ROOM_QUESTIONS_ENABLED). */
export const ROOM_QUESTIONS_REVIEW_WORDS = {
  section: "Questions from investors",
  sectionLine: "Questions Ask the room couldn't answer on an investor's room page. Your answer goes to their page and into your FAQ.",
  title: "An investor asked something Ask the room couldn't answer",
  detail: (question: string, day: string) => `"${question}" ${day}.`,
  open: "Answer it",
  openMember: "Open",
  threeSection: "Asked by three",
  threeSectionLine: "The same question from three investors in 30 days, which your deck doesn't answer. A line in the deck answers it before they ask.",
  threeTitle: (n: number) => `${n} investors asked the same question in 30 days`,
  threeDetail: (question: string) => `"${question}" Your deck doesn't answer it.`,
  threeOpen: "Open the FAQ",
  threeAsk: "Ask Vizzy for a new version",
  threeAsked: (day: string) => `You asked Vizzy for a new version on ${day}.`,
  /** What Ask Vizzy for a new version sends: the newest question's id only. */
  vizzyThree: (id: string) =>
    `Three investors asked the same question on their room pages as room question ${id}, and the deck doesn't answer it. Read it with get_room_questions, then draft a new version of the main investor deck with a line that answers it.`,
} as const;

/** Ask the room's month, numbers only (ROOM_QUESTIONS_ENABLED). */
export const ROOM_COUNTS_WORDS = {
  title: "This month",
  asked: (n: number) => (n === 1 ? "1 question" : `${n} questions`),
  answered: (n: number) => `${n} answered`,
  notAnswered: (n: number) => `${n} not answered`,
  turnedDown: (n: number) => `${n} turned down`,
  overCap: (n: number) => `${n} over a cap`,
  byKind: (kind: string, n: number) => `${kind}: ${n}`,
  verdicts: (right: number, wrong: number) => `You marked ${right} right and ${wrong} wrong`,
  /** Of the ones it couldn't answer (not answered or over a cap), how many the team answered on their page. */
  teamAnswered: (n: number) => `Your team answered ${n} it couldn't.`,
  none: "No questions this month yet.",
} as const;

/** What the questions panel and Review say when a step is refused. */
export const ROOM_QUESTIONS_MESSAGES: Readonly<Record<string, string>> = {
  forbidden: "Only admins answer questions.",
  not_found: "That question isn't there any more. Reload the page.",
  not_included: ROOM_CHAT_WORDS.planNeeded,
  not_answered: "Only an answer it gave can be marked right or wrong.",
  answered: "Only a question Ask the room couldn't answer can be answered or set aside here.",
  faq_full: "Your FAQ has 40 questions, as many as it keeps. Remove one on Content › Raise kit, then answer this.",
  empty: "Type your answer first.",
  long: "Keep your answer under 1,200 characters.",
  stale: "Someone changed this FAQ answer since you opened it. Reload the page to see it, then answer again.",
  faq_exists: "Your FAQ already answers that question. Reload the page to see it, then answer again.",
  trick: "This question can't go into your FAQ. Leave the FAQ question empty to answer them on their page.",
  gap_left: "Fill in each [Add: ] part Vizzy left, or take it out, then send.",
  rate_limited: "Too many changes at once. Wait a minute and try again.",
  invalid_input: "That can't be saved. Reload the page and try again.",
};

export function roomQuestionsMessage(error: string | undefined): string {
  return (error && Object.hasOwn(ROOM_QUESTIONS_MESSAGES, error) && ROOM_QUESTIONS_MESSAGES[error]) || "Something went wrong. Try again.";
}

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
  ROOM_DIRECT_WORDS.handOff("Alex"),
  ROOM_DIRECT_WORDS.handOff(handoffName("Acme", null)),
  ROOM_DIRECT_WORDS.capped("Alex"),
  ROOM_DIRECT_WORDS.capped(handoffName("Acme", "")),
  ...Object.values(ROOM_DIRECT_WORDS.declined).flatMap((f) => [f("Alex"), f(handoffName("Acme", null))]),
  answeredByLabel("Alex"),
  answeredByLabel(handoffName("Acme", null)),
  ROOM_REPLY_WORDS.capped("Alex"),
  ROOM_REPLY_WORDS.capped(handoffName("Acme", "")),
  ...Object.values(ROOM_REPLY_WORDS.declined).flatMap((f) => [f("Alex"), f(handoffName("Acme", null))]),
  ...(["deck", "faq", "room", "brand", "story"] as const).map((k) => sourceLabel(k, "Acme", 6)),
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
  ...Object.values(ROOM_QUESTIONS_WORDS).flatMap((v) => (typeof v === "function" ? [] : [v])),
  ROOM_QUESTIONS_WORDS.faqJoined("What's your churn?"),
  ROOM_QUESTIONS_WORDS.faqNow("Two clinics left this year."),
  ROOM_QUESTIONS_WORDS.conflictStale("Two clinics left this year."),
  ROOM_QUESTIONS_WORDS.conflictStale(null),
  ROOM_QUESTIONS_WORDS.conflictExists("What is your churn?", "Two clinics left this year."),
  ROOM_QUESTIONS_WORDS.conflictExists("What is your churn?", null),
  ROOM_QUESTIONS_WORDS.vizzyAsk("rqn_abcdefgh12345678"),
  ROOM_QUESTIONS_REVIEW_WORDS.vizzyThree("rqn_abcdefgh12345678"),
  ...Object.values(OUTCOME_DIRECT_WORDS),
  ROOM_QUESTIONS_WORDS.title("Jo"),
  ROOM_QUESTIONS_WORDS.title(null),
  ROOM_QUESTIONS_WORDS.more(1),
  ROOM_QUESTIONS_WORDS.more(4),
  ROOM_QUESTIONS_WORDS.turnedDown(DECLINE_KIND_WORDS.terms),
  ROOM_QUESTIONS_WORDS.from("the deck, slide 6"),
  ROOM_QUESTIONS_WORDS.youAnswered("Alex"),
  ...Object.values(DECLINE_KIND_WORDS),
  ...Object.values(ROOM_QUESTIONS_REVIEW_WORDS).flatMap((v) => (typeof v === "function" ? [] : [v])),
  ROOM_QUESTIONS_REVIEW_WORDS.detail("How many clinics pay today?", "Tue 9 Dec"),
  ROOM_QUESTIONS_REVIEW_WORDS.threeTitle(3),
  ROOM_QUESTIONS_REVIEW_WORDS.threeDetail("What is your churn?"),
  ROOM_QUESTIONS_REVIEW_WORDS.threeAsked("Tue 15 Dec"),
  ROOM_COUNTS_WORDS.title,
  ROOM_COUNTS_WORDS.none,
  ROOM_COUNTS_WORDS.asked(1),
  ROOM_COUNTS_WORDS.asked(41),
  ROOM_COUNTS_WORDS.answered(30),
  ROOM_COUNTS_WORDS.notAnswered(6),
  ROOM_COUNTS_WORDS.turnedDown(5),
  ROOM_COUNTS_WORDS.overCap(0),
  ROOM_COUNTS_WORDS.byKind(DECLINE_KIND_WORDS.terms, 3),
  ROOM_COUNTS_WORDS.verdicts(12, 1),
  ROOM_COUNTS_WORDS.teamAnswered(1),
  ROOM_COUNTS_WORDS.teamAnswered(4),
  ...Object.values(ROOM_QUESTIONS_MESSAGES),
];
