import { LINKEDIN_NOTE_MAX } from "./links";

/**
 * The words of What investors said (RAISE_REASONS_ENABLED): the Intro panel on a person, I sent it,
 * the FAQ card, and Three alike in Review. House style (src/lib/content/writingRules.ts): no dashes
 * as punctuation, none of the AI tells. The help page quotes some of them (/help/investor-intros).
 */

/** Someone typed in by hand at a firm a tool found (RAISE_FOUND_FIRMS_ENABLED) or a list named (RAISE_BRIEF_ENABLED): only they have where the firm came from. */
export const typedAtFirm = (addedBy: { via?: unknown; source?: unknown } | null | undefined): boolean => addedBy?.via === "form" && !!addedBy.source;

/** The privacy line on by default for people from a pasted list (decision 4), and for someone typed in at a firm, who was on no list. Wording for the brand's lawyer. */
export const PRIVACY_LINE = (brand: string, atFirm = false) =>
  `I found your details ${atFirm ? "while looking for investors" : "in a list of investors"}. If you'd rather not hear from ${brand || "us"}, just say so and I won't contact you again.`;

/** The most an admin can type as new for a follow-up (RAISE_FOLLOWUP_DRAFTS_ENABLED). */
export const FOLLOW_UP_NEWS_MAX = 300;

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
  /** Follow-ups drafted for you (RAISE_FOLLOWUP_DRAFTS_ENABLED), once a message to them is kept. */
  draftFollowUp: "Draft a follow-up",
  newIntro: "Write a new intro instead",
  backToFollowUp: "Write a follow-up instead",
  news: "Anything new to tell them? (optional)",
  sameThread: "This reads best as a reply to your last email. Copy it, then find that email.",
  findEmail: "Find your email in Gmail",
  linkedinMessage: "Send this as a message once they've accepted your request. It has no 300 character limit.",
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
  sent: (stage: string | null, deck = true) =>
    deck
      ? stage
        ? `Saved: Stage is ${stage}, Last touch is today and Deck sent is filled in.`
        : "Saved: Last touch is today and Deck sent is filled in."
      : stage
        ? `Saved: Stage is ${stage} and Last touch is today.`
        : "Saved: Last touch is today.",
  /** Keeping intros (RAISE_INTRO_KEEP_ENABLED): I sent it saved the rest but not the words. */
  notKept: "The message itself wasn't kept, so keep a copy of it yourself.",
  saving: "Saving…",
  saved: "Draft saved",
  notSaved: "Couldn't save the draft just now. It tries again when you type.",
  draftReplaced: "This draft was changed or sent somewhere else. Reload the page to see it.",
  draftNotKept: "This draft couldn't be kept, so it is only in this tab. Copy it before you leave.",
  sentList: "Sent",
  sentOn: (day: string, channel: "email" | "linkedin" | null) => (channel ? `${day}, ${channel === "email" ? "by email" : "on LinkedIn"}` : day),
  sentEdited: "You changed Vizzy's draft",
  sentAsDrafted: "As Vizzy drafted it",
  /** The person's timeline (AUDIENCE_TIMELINE_ENABLED): an intro I sent it kept. */
  sentTimeline: (channel: "email" | "linkedin") => (channel === "email" ? "Intro sent by email" : "Intro sent on LinkedIn"),
  /** Messages to a person (RAISE_MESSAGE_HISTORY_ENABLED): their first message and the follow-ups after it. */
  firstMessage: "First message",
  followUp: "Follow-up",
  /** Beside a message that asked whoever Route in named for the intro. */
  toIntroducer: "Sent to the person introducing you",
  noWords: "Only that it went was kept: there was no draft on this panel.",
  summary: (day: string, channel: "email" | "linkedin" | null, followUps: number) =>
    `First message ${day}${channel ? (channel === "email" ? " by email" : " on LinkedIn") : ""}${followUps ? `, then ${followUps} ${followUps === 1 ? "follow-up" : "follow-ups"}` : ""}.`,
  /** Their record shows a touch before the first message kept, so none is called the first. */
  summaryPartial: (day: string, count: number) =>
    `${count} ${count === 1 ? "message" : "messages"} kept since ${day}. Earlier contact may not be kept here, so none is marked as the first.`,
  /** I sent it with no draft: the channel it records, which Send by sets. */
  recordedAs: (channel: "email" | "linkedin") => `I sent it records this as sent ${channel === "email" ? "by email" : "on LinkedIn"}. Change Send by if it went the other way.`,
  /** The timeline: a message I sent it kept, as the first, a follow-up, or one of a history that starts later. */
  messageTimeline: (kind: "first" | "followUp" | "sent", channel: "email" | "linkedin" | null) =>
    `${kind === "first" ? "First message sent" : kind === "followUp" ? "Follow-up sent" : "Message sent"}${channel ? (channel === "email" ? " by email" : " on LinkedIn") : ""}`,
  warm: (who: string) => `Route in names ${who}, so this draft asks them for the intro.`,
  /** The draft on screen is written to someone else than a new one would be: Route in changed after it. `choose` when they can't be reached the way it was drafted. */
  writtenTo: (person: string, asked: string | null, now: string | null, choose: "email" | "linkedin" | null = null) =>
    !asked
      ? `This draft is written to ${person}. Route in names ${now} now, so draft it again to ask them for the intro.`
      : now
        ? `This draft asks for an intro, because Route in named ${asked}. Route in names ${now} now: draft it again if that's someone else.`
        : `This draft asks for an intro, because Route in named ${asked}. Route in is empty now, so ${choose ? `choose ${choose === "email" ? "Email" : "LinkedIn"} and draft one to ${person}` : `draft it again to write to ${person}`}.`,
  /** Their Firm names another firm than the company they're linked to, as after they move. */
  otherCompany: (firm: string, company: string) => `Their Firm says ${firm}, and Companies has them at ${company}. A new draft goes by their Firm and leaves out what Companies has on ${company}.`,
  /** The draft on screen still names that company: kept from before they moved, or made with that fund's deck. */
  namesOther: (company: string) => `This draft names ${company}. Check it before you send it.`,
  /** Intros written before the numbers changed (RAISE_STALE_INTROS_ENABLED): one line for each figure the draft still says. */
  oldNumber: (name: string, was: string, now: string | null, deck: string | null = null) => (now ? `${name}: this says ${was}, and ${deck ? `"${deck}"` : "your deck"} says ${now} now.` : `${name}: this says ${was}, and ${deck ? `"${deck}"` : "your deck"} doesn't show it any more.`),
  oldNumbersFix: "Change it here, or draft it again.",
  /** The deck it was written from, or their fund's own copy, is gone or can't be read just now. */
  numbersUnchecked: "The deck this goes with couldn't be read, so its numbers weren't checked. Check them yourself before you send it.",
  /** The investor board, for admins: whose drafts say an old figure. Their names follow. */
  oldNumbersBoard: (n: number) => (n === 1 ? "1 draft says a number your deck has changed since:" : `${n} drafts say a number your deck has changed since:`),
  /** The board: whose drafts were written from a deck that was deleted since. Their names follow. */
  goneBoard: (n: number) => (n === 1 ? "1 draft has numbers from a deck you deleted, so check them yourself:" : `${n} drafts have numbers from a deck you deleted, so check them yourself:`),
  oldNumbersMore: (n: number) => `Show ${n} more`,
  oldNumbersFewer: "Show fewer",
  boardUnchecked: "Some drafts couldn't be checked against your decks just now. Reload the page to try again.",
  never: "YouGrow never sends this. You send it yourself, so replies come to you.",
  deckSentNow: "Deck sent",
  outline: "Vizzy couldn't write it just now, so this is a short starting point. Change it before you send it.",
  /** The same when a draft written with the brand's skills failed a check. */
  skillStopped: (skills: string) =>
    `Vizzy wrote one with your skill ${skills}, but it had something YouGrow keeps out of a first intro: a figure your deck doesn't have, terms, a dash or a stock phrase. This is a short starting point instead. Change it, or draft it again. To leave the skill out of the next one, press Not for this.`,
  askVizzy: "Ask Vizzy to change it",
} as const;

/** Errors the intro and I sent it routes answer with, in words. */
export const SAID_MESSAGES: Record<string, string> = {
  gap_left: "Fill in each [Add: ] part Vizzy left, or take it out, then save.",
  setup_needed: "Press Set up for raising in Settings › Data model first: it adds Deck sent.",
  no_email: "They have no email address. Send it on LinkedIn instead.",
  no_linkedin: "They have no LinkedIn profile. Send it by email instead.",
  follow_up_route: "Route in names someone, so YouGrow can't tell who your last message went to. Clear Route in to draft a follow-up to them, or draft the intro.",
  follow_up_closed: "They're in Passed, or the money is in, so there's no follow-up to draft. Reload the page to see their stage.",
  nothing_sent: "No message to them is kept. One recorded while Route in named someone counts as sent to that person. Reload the page, then draft the intro.",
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
  cap_table: "Vizzy's fix had a number that matches a figure in your cap table, so it wasn't saved. Try again, or choose Not now and change the deck yourself.",
  cap_unchecked: "Vizzy's fix couldn't be checked against your cap table, so it wasn't saved. Try again later, or choose Not now and change the deck yourself.",
  cap_readers_only: "Vizzy's fix had a number only someone who can read your cap table can check, so it wasn't saved. Ask an admin, or choose Not now and change the deck yourself.",
};

export function saidMessage(error: string | undefined, where: "person" | "faq" | "card" = "person"): string {
  const own = where === "faq" ? FAQ_MESSAGES : where === "card" ? CARD_MESSAGES : {};
  return (error && (own[error] ?? SAID_MESSAGES[error])) || "Something went wrong. Try again.";
}

export const FAQ_WORDS = {
  title: "Your FAQ",
  line: "Questions investors asked, most asked first, from the replies and notes you paste into Ask Vizzy. No investor's name is on a question.",
  /** The line, naming Ask the room too when the team answers room questions into the FAQ (ROOM_QUESTIONS_ENABLED). */
  lineFor: (fromRoom: boolean) =>
    fromRoom
      ? "Questions investors asked, most asked first, from the replies and notes you paste into Ask Vizzy and the room questions you answer. No investor's name is on a question."
      : "Questions investors asked, most asked first, from the replies and notes you paste into Ask Vizzy. No investor's name is on a question.",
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

const times = (n: number) => (n === 1 ? "time" : "times");

/** Which looks land (RAISE_LOOK_RESULTS_ENABLED): the Raise kit card, each look's line in the Look panel and Vizzy's note. */
export const LOOK_RESULTS_WORDS = {
  title: "Which looks land",
  intro: "Where the people you sent each look to are now, counted from Deck sent and your board when this page opens. No names here, and none kept.",
  rule: "A look is called better only once every look you compare was sent 10 times and their ranges don't overlap. Until then it says too few to tell.",
  /** The columns: the raising board's milestones, or the funding board's. */
  columns: {
    raising: { look: "Look", sent: "Sent", replied: "Replied", meetings: "First meeting", passed: "Passed", rate: "First meeting rate, with its range" },
    funding: { look: "Look", sent: "Sent", replied: "Decision", meetings: "Funds in", passed: "Passed", rate: "Funds in rate, with its range" },
  },
  none: "No deck sent yet. Press I sent it on an investor, and the look of the deck they were sent counts here.",
  setUp: "Press Set up for raising in Settings › Data model to count looks: it adds Deck sent.",
  notCounted: (n: number) => `${n} Deck sent ${n === 1 ? "value isn't" : "values aren't"} counted: typed by hand, or naming a deck or version that is gone.`,
  unreadable: (n: number) => `${n} ${n === 1 ? "send names" : "sends name"} a deck that couldn't be read just now, so ${n === 1 ? "it isn't" : "they aren't"} counted. Reload to try again.`,
  beforeFirstSent: (n: number) => `${n} ${n === 1 ? "person was" : "people were"} sent a deck before YouGrow kept each first send, so ${n === 1 ? "they count" : "they count"} under the deck they were sent last.`,
  firstSend: "Each person counts under the deck they were sent first: the one that opened the door.",
  capped: "A stage holds more than 500 people, so this counts the first 500 of each.",
  topReason: (reason: string, n: number) => `${reason} (${n})`,
  calls: {
    notSent: "Not sent yet",
    tooFew: (need: number) => `Too few to tell: ${need} more to send`,
    alone: "Nothing to compare with yet",
    same: "No difference yet",
    better: "Does better than the others",
    behind: (look: string) => `Behind ${look}`,
  },
  /** The Look panel's line under a look. */
  panel: {
    notSent: "Not sent yet",
    raising: (sent: number, meetings: number) => `Sent ${sent} ${times(sent)} · ${meetings} first ${meetings === 1 ? "meeting" : "meetings"}`,
    funding: (sent: number, won: number) => `Sent ${sent} ${times(sent)} · ${won} funds in`,
  },
  range: (low: number, high: number) => `range ${low}% to ${high}%`,
  vizzyNote:
    "Per look: sent, replied or further, a first meeting or further (for a loan or grant board, a decision and funds in), passed and why, counted from Deck sent and each person's Stage now. `call` is the only claim you may make: \"better\" only when it says so, and \"behind\" means another look did better; \"not_sent\", \"too_few\", \"alone\" and \"same\" mean no look is better yet. Numbers only, never who.",
} as const;
