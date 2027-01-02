import { EDITOR_WORDS } from "@/lib/carousel/words";
import { RELEASE_LIMITS } from "./types";

/**
 * The words people read about press releases (PRESS_RELEASES_ENABLED, Work task 116). Kept in one
 * place so words.test.ts checks the house style of them all. Client-safe.
 */

/** Create, the drafts list and Review, for a workflow that is one press release. */
export const RELEASE_KIND_WORDS = {
  /** Under Hub channel, once a press release is one of the choices, beside a LinkedIn post or not. */
  hubHint: (withPost: boolean) => `The comprehensive centerpiece, or one ${withPost ? "LinkedIn post or " : ""}press release on its own.`,
  /** In the Scope step, where the hub's kind is chosen against an eBook. */
  kindHint: "A hub with social spokes, or one piece on its own",
  /** Under the choice, in place of the spoke channels. */
  note: "You get one press release, with nothing else around it. YouGrow writes it from your news, you check every word, and an admin approves it. Then you can copy it into any press release service.",
  notWritten: "not written yet",
  /** Said of a half written one too, so it never claims more than that. */
  written: "not approved yet",
  approved: "approved",
  /** In Review, where only an admin sees it. */
  waiting: "press release, not approved yet",
  notIncluded: "This brand can't write press releases yet.",
} as const;

/**
 * What a release still needs before an admin can approve it, as its card says it. The same words in
 * square brackets stand where the part is missing, so nobody can take an unfinished release for a
 * finished one: "[Add the date]".
 */
export const RELEASE_MISSING_WORDS = {
  headline: "Add a headline.",
  place: "Add the place.",
  date: "Add the date.",
  opening: "Write the first paragraph.",
  quote: "Write this quote, or take it out.",
  person: "Add who said this.",
  agreed: (person: string) => `${person} hasn't agreed to this quote yet.`,
  /** Words left in square brackets, by the AI or by somebody: "[Add the price]". */
  fill: (gap: string) => `Fill in “${gap}”, or take out its square brackets.`,
} as const;

/** What stands in for something an AI wrote and nobody gave it (write.ts). Like any gap, each keeps Approve off until somebody has seen to it. */
export const RELEASE_GAPS = {
  web: "[Add the web address]",
  email: "[Add the email address]",
  /** After a paragraph with somebody's words in it, which no box asks them to agree to. */
  said: "[Check they said this]",
} as const;

/** Over a quote nobody has agreed to yet, wherever its words are read outside its page. */
export const SUGGESTED_QUOTE = "Suggested quote, not agreed yet:";

/** Saving says the same here as in the carousel's editor. */
const { undo, redo, saved, notSavedYet, saving, useTheirs, keepMine, tookTheirs, notSaved, tryAgain, leave } = EDITOR_WORDS;

/** The page a release is written on. */
export const RELEASE_PAGE_WORDS = {
  back: "Content",
  undo,
  redo,
  saved,
  notSavedYet,
  saving,
  useTheirs,
  keepMine,
  tookTheirs,
  notSaved,
  tryAgain,
  leave,
  changed: "Someone else changed this release while you were working on it. Nothing more is saved until you choose which one to keep.",
  /** The same, when what came in between is an admin's approval. */
  approvedWhile: "An admin approved this release while you were changing it. Nothing more is saved until you choose. Press Use theirs to keep the approved one, or Keep mine to keep your changes, which then need approving again.",
  newest: "This release has just been changed, and this is the newest one. Undo brings back the one you had.",
  /** Why Write wrote nothing: another release came in first. */
  already: "This release is already written, so nothing was written over it. To write it from your own news, press Write it again.",
  changedFirst: "This release was changed in the meantime, so nothing was written over it, and this is the newest one. Undo brings back the one you had.",
  approvedFirst: "An admin approved this release in the meantime, so nothing was written over it. If you still want a new one, press Write it again.",
  noRoom: "There's no room for more in this release. Take something out.",
  /** Beside one field that is full. */
  noMore: "There's no room for more here.",
  notYours: "This release isn't here any more, or you can't change it. Go back to Content to check.",

  news: "What's the news?",
  newsHint:
    "Say what happened, where and when, and who can speak about it, with any numbers it should give. YouGrow writes from this and from what it knows about your brand. What it doesn't know, it leaves as a gap for you to fill in.",
  write: "Write it with AI",
  writing: "Writing it. This can take a minute.",
  byHand: "Write it yourself",
  again: "Write it again",
  againHint: "This writes the whole release again from your news. Quotes people agreed to, any About text and your press contact stay as they are. Undo brings your words back.",
  written: "It's written. Check every word, then do what's listed under Before it goes out.",
  notWritten: "That didn't work, and nothing was changed. Try again.",
  noAnswer: "No answer came back. It may still be on its way, so press Look again in a minute.",
  lookAgain: "Look again",
  notYet: "Nothing new has come yet. Press Look again in a minute, or start it once more.",
  leaveWriting: "YouGrow is still writing. If you leave now, you can't get back the words it writes over. Leave anyway?",
  leaveNews: "What you typed under What's the news? isn't kept until YouGrow writes from it. Leave without it?",
  ideasUnread: "Your ideas couldn't be read just now, so this was written without what they are, what they cost and which claims have no proof yet. Press Write it again, or check those yourself.",

  inPlace: "Click any words to change them.",
  headline: "Headline",
  characters: (n: number) => `${n} of ${RELEASE_LIMITS.headline} characters`,
  place: "Place",
  placeHint: "The place is where the news comes from, such as your town.",
  date: "Date",
  dateHint: "The date is the day it goes out.",
  opening: "First paragraph",
  openingHint: "The first paragraph tells the whole story in a few lines: who, what, where, when and why.",
  paragraph: "Paragraph",
  paragraphHint: "Type a paragraph here.",
  suggested: "Suggested quote",
  agreed: "Agreed quote",
  said: "What they say",
  person: "Their full name",
  role: "What they do",
  roleHint: "[Add what they do]",
  hasAgreed: (person: string) => `${person || "This person"} has agreed to these words`,
  /** Read out before each one: "Paragraph, 2 of 5". */
  at: (what: string, n: number, of: number) => `${what}, ${n} of ${of}`,
  addParagraph: "Add a paragraph",
  addQuote: "Add a quote",
  full: `A release can have up to ${RELEASE_LIMITS.blocks} paragraphs and quotes.`,
  up: "Move it up",
  down: "Move it down",
  remove: "Take it out",
  about: (company: string) => `About ${company}`,
  aboutHint: "A few lines about you. Once an admin approves this release, your next one starts with them.",

  contact: "Press contact",
  contactHint: "Every copy of every press release ends with this, so anyone who gets one can see it.",
  contactNone: "Nobody yet.",
  contactAdmin: "An admin can change this.",
  contactAdd: "Add somebody",
  contactChange: "Change",
  contactRemove: "Take out of every release",
  contactName: "Name",
  contactEmail: "Email address",
  contactPhone: "Phone number",
  contactSave: "Save",
  contactCancel: "Cancel",
  contactNeeds: "Give a name, and an email address or a phone number.",
  contactEmailWrong: "Check the email address.",
  contactNotSaved: "Couldn't save that. Try again.",
  contactNotYours: "Nothing was changed. If you're in another brand now, switch back to this one and try again.",
  leaveContact: "The press contact you typed isn't saved. Leave without it?",

  checks: "Before it goes out",
  toDo: "To do",
  look: "Worth a look",
  fine: "Checked",
  right: "It's right",

  approve: "Approve",
  approveWait: "First do what's listed under Before it goes out.",
  onlyAdmin: "An admin approves it.",
  approved: "Approved",
  approvedNote: "These words are approved. Change any of them and they need approving again.",
  takeBack: "Take the approval back",
  notApproved: "Couldn't save that. Try again.",

  off: "Press releases aren't on for this brand, so this one can't be changed. You can still copy it.",
  offEmpty: "Press releases aren't on for this brand, so nobody can write this one.",
  unreadable: "This release was written in a newer version of YouGrow, so here you can only read it.",
} as const;

/** What Vizzy is told about a press release, to pass on in the chat (vizzy.ts). */
export const RELEASE_CHAT_WORDS = {
  open: "Open press release",
  note: "Draft: an admin approves it on its page.",
  drafted: (name: string, programme: string) => `Drafted “${name}” in ${programme}: one press release.`,
  notWritten: (name: string, programme: string) => `Made “${name}” in ${programme}: one press release, which still needs writing. Open it and press ${RELEASE_PAGE_WORDS.write}.`,
  parts: { headline: "the headline", place: "the place", date: "the day", opening: "the first paragraph", about: "the lines about the company" },
  paragraphs: (n: number) => (n === 1 ? "1 paragraph" : `${n} paragraphs`),
  quotes: (n: number) => (n === 1 ? "1 quote" : `${n} quotes`),
  changed: (what: string) => `Changed ${what}.`,
  added: (what: string) => `Added ${what}.`,
  removed: (what: string) => `Took out ${what}.`,
  moved: "Changed the order.",
  rest: "Everything else stays word for word.",
  same: "Nothing in this press release changed.",
  stays: "Quotes people have agreed to, and the lines about the company, only change on its page.",
  again: "It was approved, so it needs approving again.",
  toDo: (list: readonly string[]) => `Before an admin can approve it: ${list.join(" ")}`,
  ready: "An admin can approve it on its page.",
  look: (list: readonly string[]) => `Worth a look: ${list.join(" ")}`,
  end: "Nothing is published.",
  notIncluded: "this brand can't write press releases right now",
  meanwhile: "somebody else changed this press release just now, so theirs stays. Read it again, then ask for the change again",
  unreadable: "this press release was written in a newer version of YouGrow, so here it can only be read",
  full: "there's no room for more in this press release",
} as const;

/** Copying a release, to paste it into another service (copy.ts). */
export const RELEASE_COPY_WORDS = {
  /** The first line of a copy nobody has approved. */
  draft: "Draft, not approved yet",
  open: "Copy for another service",
  as: "Copy it as",
  kinds: {
    text: { name: "Text", hint: "For a form or an email. Each link shows its whole address." },
    markdown: { name: "Markdown", hint: "For a tool that reads Markdown." },
    html: { name: "HTML", hint: "Keeps the headings and links. Paste it into an editor, or into a page's code." },
  },
  preview: "What gets copied",
  notApproved: "Nobody has approved this yet, so the copy starts by saying so.",
  withContact: (contact: string) => `It ends with your press contact: ${contact}. Anyone who gets it can see that.`,
  noContact: "It has no press contact, so a journalist can't reach anybody.",
  copy: "Copy",
  copied: "Copied.",
  failed: "Your browser didn't let YouGrow copy it. Select the words above and copy them yourself.",
} as const;

/** What to look at before a release goes out (checks.ts). None of it stops anybody. */
export const RELEASE_CHECK_WORDS = {
  numbers: "Every number came from you",
  /** In a language whose words for a number YouGrow can't read. */
  figures: "Every number in figures came from you",
  number: (said: string) => `Check “${said}”. The AI wrote it, and YouGrow can't tell where it came from.`,
  news: "Reads as news, not an advert",
  advert: (word: string) => `“${word}” reads like an advert. Say what happened instead.`,
  loud: "News has no exclamation marks. Take them out.",
  links: "Links are plain",
  link: (on: string) => `The link on “${on}” can count as spam. Put it on your name, or show its plain address.`,
  passed: (day: string) => `The first line says ${day}, which has passed.`,
  long: (characters: number) => `The headline is ${characters} characters. Some services refuse one over ${RELEASE_LIMITS.headline}.`,
  about: (company: string) => `Add a few lines about ${company}, so a journalist knows who you are.`,
  contact: "Add somebody the press can reach.",
  raise: "If this is about raising money from investors, check with a lawyer first. In the UK and the US, announcing it can count as advertising an investment.",
  unread: (language: string) => `In ${language}, YouGrow can't check for advert words, numbers in words or news about raising money yet. Read it through for all three.`,
} as const;
