import { raiseDocHref } from "@/lib/raise/docs/paths";
import { ROOM_HREF, RAISE_FAQ_HREF } from "@/lib/raise/room/paths";
import type { RoomKit } from "@/lib/raise/room/types";
import { ROOM_WORDS } from "@/lib/raise/room/words";
import { FAQ_WORDS } from "@/lib/raise/said/words";
import { SEND_CHECK_SHOWN, type SendCheck } from "./check";

/**
 * Before you send's words (RAISE_SEND_CHECK_ENABLED), in house style: plain words, no dashes as
 * punctuation, none of the AI tells. The card, Send the room, Vizzy's read and the help page all say
 * these. Client safe.
 */

const things = (n: number) => (n === 1 ? "1 thing" : `${n} things`);

export const SEND_CHECK_WORDS = {
  title: "Before you send",
  line: "What to look at before your room goes to someone new. Nothing here stops you sending.",
  clear: "Nothing to look at",
  more: (n: number) => `And ${n} more.`,
  unread: "Can't be read just now. Reload the page to try again.",
  deck: {
    label: "Deck",
    none: { investor: "You have no pitch deck for an investor round.", funding: "You have no lender pack." } satisfies Record<RoomKit, string>,
    onlyCopies: "The only ones left are copies made for one fund, which aren't checked here.",
    named: (title: string, version: number) => `${title}, version ${version}`,
    count: (n: number) => `${n} to look at`,
    slide: (n: number, text: string) => `Slide ${n}: ${text}`,
    /** No check found anything, but not all of them ran: never "Nothing to look at". */
    clearSoFar: "Nothing found by the checks that ran",
    partly: "Some checks read only English, so they didn't run on this deck. Its Checks tab says which.",
    open: "Open the deck",
    openSlide: (n: number) => `Open slide ${n}`,
  },
  room: {
    label: "Data room",
    waiting: (names: readonly string[], more: number) => `Not ready: ${names.join(", ")}${more ? ` and ${more} more` : ""}.`,
    open: "Open the room",
  },
  questions: {
    label: "Questions",
    none: "No questions kept yet. Paste a reply into Ask Vizzy and it offers to add their questions to your FAQ.",
    clear: "Every question in your FAQ has an answer",
    count: (n: number) => `${n} without an answer`,
    asked: (question: string, n: number) => `"${question}" ${FAQ_WORDS.asked(n)}.`,
    draft: "A draft by Vizzy, or an answer with a gap still to fill, counts as no answer until one of you changes it and saves.",
    open: "Open your FAQ",
  },
  /** One line on Send the room; the room's own count is already beside its title. */
  send: {
    /** It names the deck, as this person may have been sent another. */
    deck: (title: string, version: number, n: number) => `Your newest deck, ${title}, version ${version}, has ${things(n)} to look at.`,
    deckPartly: (title: string, version: number) => `Some checks didn't run on your newest deck, ${title}, version ${version}.`,
    deckUnread: "Your newest deck can't be checked just now.",
    questions: (n: number) => (n === 1 ? "1 question in your FAQ still needs your answer." : `${n} questions in your FAQ still need your answer.`),
    questionsUnread: "Your FAQ can't be read just now.",
    see: "See Before you send",
  },
} as const;

const W = SEND_CHECK_WORDS;

export interface SendCheckRow {
  key: "deck" | "room" | "questions";
  label: string;
  /** What it read, or that it couldn't: "Investor deck, seed, version 6". */
  detail: string | null;
  count: string;
  /** Something is left to look at, or it couldn't be read, so this part never reads as fine. */
  look: boolean;
  lines: Array<{ text: string; href: string | null; action: string | null }>;
  note: string | null;
  /** Null when there is nothing to open: no deck, or one that can't be read. */
  href: string | null;
  action: string | null;
}

const moreLine = (count: number) => (count > SEND_CHECK_SHOWN ? [{ text: W.more(count - SEND_CHECK_SHOWN), href: null, action: null }] : []);

function deckRow(c: SendCheck): SendCheckRow {
  const base = { key: "deck" as const, label: W.deck.label, lines: [], note: null, href: null, action: null };
  if (c.deck.state === "unread") return { ...base, detail: null, count: W.unread, look: true };
  if (c.deck.state === "none") return { ...base, detail: null, count: W.deck.none[c.kit], look: true, note: c.deck.copies ? W.deck.onlyCopies : null };
  const { id, title, version, count, lines, partly } = c.deck;
  const href = raiseDocHref(id);
  return {
    ...base,
    detail: W.deck.named(title, version),
    count: count ? W.deck.count(count) : partly ? W.deck.clearSoFar : W.clear,
    look: count > 0 || partly,
    lines: [...lines.map((l) => (l.slide ? { text: W.deck.slide(l.slide, l.text), href: `${href}?slide=${l.slide}`, action: W.deck.openSlide(l.slide) } : { text: l.text, href: null, action: null })), ...moreLine(count)],
    note: partly ? W.deck.partly : null,
    href,
    action: W.deck.open,
  };
}

function roomRow(c: SendCheck): SendCheckRow {
  const { ready, counted, waiting } = c.room;
  const names = waiting.slice(0, SEND_CHECK_SHOWN);
  return {
    key: "room",
    label: W.room.label,
    detail: null,
    count: ROOM_WORDS.progress(ready, counted),
    look: waiting.length > 0,
    lines: names.length ? [{ text: W.room.waiting(names, waiting.length - names.length), href: null, action: null }] : [],
    note: null,
    href: ROOM_HREF,
    action: W.room.open,
  };
}

function questionsRow(q: NonNullable<SendCheck["questions"]>): SendCheckRow {
  const base = { key: "questions" as const, label: W.questions.label, detail: null, lines: [], note: null, href: RAISE_FAQ_HREF, action: W.questions.open };
  if (q.state === "unread") return { ...base, count: W.unread, look: true };
  if (!q.kept) return { ...base, count: W.questions.none, look: false };
  if (!q.count) return { ...base, count: W.questions.clear, look: false };
  return { ...base, count: W.questions.count(q.count), look: true, lines: [...q.lines.map((l) => ({ text: W.questions.asked(l.question, l.asked), href: null, action: null })), ...moreLine(q.count)], note: W.questions.draft };
}

/** The parts as the card shows them, in order. */
export const sendCheckRows = (c: SendCheck): SendCheckRow[] => [deckRow(c), roomRow(c), ...(c.questions ? [questionsRow(c.questions)] : [])];

/** What Send the room says above the note, or null when there is nothing to say. A deck that isn't there is for the card. */
export function sendCheckLine(c: Pick<SendCheck, "deck" | "questions">): string | null {
  const deck = c.deck.state === "read" ? c.deck : null;
  const said = [
    c.deck.state === "unread" ? W.send.deckUnread : deck?.count ? W.send.deck(deck.title, deck.version, deck.count) : deck?.partly ? W.send.deckPartly(deck.title, deck.version) : null,
    c.questions?.state === "unread" ? W.send.questionsUnread : c.questions?.state === "read" && c.questions.count ? W.send.questions(c.questions.count) : null,
  ].filter(Boolean);
  return said.length ? said.join(" ") : null;
}

/** Before you send as Vizzy reads it with the room. Never a link; the questions and the deck's words are the brand's data. */
export interface SendCheckForVizzy {
  parts: Array<{ part: string; reads: string | null; says: string; lines: string[] }>;
}

/** `deck` and `faq`: whether this copy lets Vizzy read each; the room part it already has. */
export const sendCheckForVizzy = (c: SendCheck, may: { deck: boolean; faq: boolean }): SendCheckForVizzy => ({
  parts: sendCheckRows(c)
    .filter((r) => (r.key === "deck" ? may.deck : r.key === "questions" ? may.faq : true))
    .map((r) => ({ part: r.label, reads: r.detail, says: r.count, lines: [...r.lines.map((l) => l.text), ...(r.note ? [r.note] : [])] })),
});
