import { LINKEDIN_NOTE_MAX } from "./links";

/**
 * The words of What investors said (RAISE_REASONS_ENABLED): the Intro panel on a person, I sent it,
 * the FAQ card, and Three alike in Review. House style (src/lib/content/writingRules.ts): no dashes
 * as punctuation, none of the AI tells. The help page quotes some of them (/help/investor-intros).
 */

/** The privacy line on by default for people from a pasted list (decision 4). Wording for the brand's lawyer. */
export const PRIVACY_LINE = (brand: string) =>
  `I found your details in a list of investors. If you'd rather not hear from ${brand || "us"}, just say so and I won't contact you again.`;

export const INTRO_WORDS = {
  title: "Intro",
  deck: "Deck",
  noDeck: "No deck yet. Make one in the Raise kit first.",
  makeForFund: "Make one for this fund",
  madeForFund: (fund: string) => `Made a deck for ${fund}. Ask Vizzy to tune it to what they invest in, then send it.`,
  sendBy: "Send by",
  email: "Email",
  linkedin: "LinkedIn",
  linkedinOnly: "LinkedIn only: they have no email, so YouGrow never emails them.",
  noLinkedin: "No LinkedIn profile on this person.",
  privacy: "Add a line on where you found their details",
  draft: "Draft the intro",
  drafting: "Drafting…",
  redraft: "Draft it again",
  subject: "Subject",
  message: "Message",
  count: (n: number) => `${n} of ${LINKEDIN_NOTE_MAX} characters for a connection note`,
  tooLong: (n: number) => `${n} of ${LINKEDIN_NOTE_MAX} characters: shorten it to send with a connection request.`,
  gmail: "Open in Gmail",
  mailApp: "Open in your mail app",
  copy: "Copy",
  copyMessage: "Copy message",
  copied: "Copied.",
  openProfile: "Open their profile",
  sentIt: "I sent it",
  sent: (stage: string | null) => (stage ? `Saved: Stage is ${stage}, Last touch is today and Deck sent is filled in.` : "Saved: Last touch is today and Deck sent is filled in."),
  warm: (who: string) => `Route in names ${who}, so this draft asks them for the intro.`,
  never: "YouGrow never sends this. You send it yourself, so replies come to you.",
  deckSentNow: "Deck sent",
  outline: "Vizzy couldn't write it just now, so this is a short starting point. Change it before you send it.",
  askVizzy: "Ask Vizzy to change it",
} as const;

/** Errors the intro and I sent it routes answer with, in words. */
export const SAID_MESSAGES: Record<string, string> = {
  setup_needed: "Press Set up for raising in Settings › Data model first: it adds Deck sent.",
  no_email: "They have no email address. Send it on LinkedIn instead.",
  no_linkedin: "They have no LinkedIn profile. Send it by email instead.",
  not_included: "The Raise kit isn't included in your plan.",
  rate_limited: "Too many at once. Try again in a minute.",
  deck_not_found: "That deck is gone. Pick another.",
  version_not_kept: "That deck version isn't kept any more. Pick the deck again.",
  sent_full: "This deck has been sent in as many versions as it can keep. For the next funds, press Make one for this fund on a person's Intro, or ask Vizzy for a copy of this deck.",
  deck_full: "This deck is full: the versions you sent take all its room. For the next funds, press Make one for this fund on a person's Intro, or ask Vizzy for a copy of this deck.",
  deck_limit: "You have 20 decks, the most there can be. Delete one to make another.",
  not_found: "This person is gone.",
  stale: "Someone changed this person just now. Reload and try again.",
};

/** Where an error is shown changes what "not found" and "stale" are about. */
const FAQ_MESSAGES: Record<string, string> = {
  not_found: "That question is gone. Reload to see the FAQ as it is now.",
  stale: "Someone changed the FAQ just now. Reload and try again.",
};
const CARD_MESSAGES: Record<string, string> = {
  not_found: "This card is gone. Reload Review to see what is left.",
  stale: "Someone already decided this card. Reload Review to see what is left.",
  revise_failed: "Vizzy couldn't make that version just now. Try again.",
  deck_not_found: "That deck is gone, so there is nothing to fix. Choose Not now.",
};

export function saidMessage(error: string | undefined, where: "person" | "faq" | "card" = "person"): string {
  const own = where === "faq" ? FAQ_MESSAGES : where === "card" ? CARD_MESSAGES : {};
  return (error && (own[error] ?? SAID_MESSAGES[error])) || "Something went wrong. Try again.";
}

export const FAQ_WORDS = {
  title: "Questions investors asked",
  line: "From the replies and notes you paste into Ask Vizzy. No investor's name is on a question.",
  empty: "No questions yet. Paste an investor's reply into Ask Vizzy and it offers to add their questions here.",
  asked: (n: number) => (n === 1 ? "Asked once" : `Asked ${n} times`),
  noAnswer: "No answer yet. Write one here, or ask Vizzy to draft an answer.",
  byVizzy: "Drafted by Vizzy",
  answer: "Answer",
  save: "Save answer",
  remove: "Remove question",
  askVizzy: "Ask Vizzy to draft answers",
} as const;

export const THREE_ALIKE_WORDS = {
  section: "Your deck",
  sectionLine: "When three funds pass for the same reason on one version of a deck, or on fund copies made from it, the fix Vizzy would make. Nothing changes until an admin makes the next version.",
  title: (n: number, reason: string) => `Three funds passed on version ${n} for the same reason: ${reason}`,
  detail: (count: number, deck: string, n: number) => `${count} passes on ${deck} version ${n}, or on fund copies made from it, gave this reason.`,
  fixLabel: "The fix Vizzy would make",
  make: (next: number) => `Make version ${next} with this fix`,
  notNow: "Not now",
  open: "Open the deck",
  made: (n: number) => `Saved version ${n}. Check it before you send it.`,
  fixSlide: (section: string, reason: string) => `Rewrite the ${section} slide and its talk track so it answers "${reason}", using the deck's own numbers.`,
  addSlide: (section: string, reason: string) => `Add a ${section} slide that answers "${reason}", with its talk track, using the deck's own numbers.`,
  ask: (reason: string) => `Three investors passed on this version for this reason: "${reason}". Answer it plainly on this slide, using only the deck's own numbers and what YouGrow knows about the brand.`,
} as const;
