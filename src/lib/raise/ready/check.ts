import { deckChecks, uncheckedNotes, type CheckCode } from "@/lib/raise/docs/checks";
import type { DeckAudience, Slide } from "@/lib/raise/docs/types";
import { NEEDS_LEAD } from "@/lib/raise/docs/words";
import { readyForInvestors, type RoomKit, type RoomView } from "@/lib/raise/room/types";
import { approvedAnswer } from "@/lib/raise/said/approved";
import type { FaqQuestion } from "@/lib/raise/said/faq";

/**
 * Before you send (RAISE_SEND_CHECK_ENABLED): what to look at before the room goes to the next investor,
 * once a private link exists. It gathers what the deck, the room and the FAQ already say of themselves:
 * the deck's own Needs and checks, the files that aren't ready, and the questions with no answer. No
 * score and no model, nothing is stored, and nothing here stops anyone sending. Pure and client safe;
 * ./read.ts reads the facts.
 */

/** How many lines each part shows; the rest are counted, and the page it opens has them all. */
export const SEND_CHECK_SHOWN = 3;

/** One thing to look at on the deck: the slide it is on, from 1, or null for the whole deck. */
export interface DeckLine {
  slide: number | null;
  text: string;
}

export type DeckCheck =
  | { state: "unread" }
  /** `copies`: the only decks of this kind left are ones made for a fund, which aren't checked. */
  | { state: "none"; copies: boolean }
  /** `count`: every Need and check, of which `lines` are the first. `partly`: some checks read only English and didn't run on this deck. */
  | { state: "read"; id: string; title: string; version: number; count: number; lines: DeckLine[]; partly: boolean };

export type QuestionsCheck = { state: "unread" } | { state: "read"; kept: number; count: number; lines: Array<{ question: string; asked: number }> };

export interface SendCheck {
  kit: RoomKit;
  deck: DeckCheck;
  /** As an investor sees the room: `waiting` names each item that isn't ready for them, in the room's order. */
  room: { ready: number; counted: number; waiting: string[] };
  /** The FAQ's questions with no answer of the team's own; null on a copy without the FAQ. */
  questions: QuestionsCheck | null;
}

/** What a deck is missing altogether, which comes before how a slide reads. */
const MISSING: ReadonlySet<CheckCode> = new Set(["missing_ask", "missing_repayment", "missing_why_now", "missing_section"]);

/** The deck's own Needs first, then the slides it is missing, then the rest in the deck's order. */
export function deckCheck(d: { id: string; title: string; version: number; audience: DeckAudience; language?: string; slides: readonly Slide[] }): DeckCheck {
  const at = new Map(d.slides.map((s, i) => [s.id, i + 1] as const));
  const checks = deckChecks({ audience: d.audience, slides: d.slides, language: d.language });
  const line = (c: (typeof checks)[number]): DeckLine => ({ slide: c.slideId === null ? null : (at.get(c.slideId) ?? null), text: c.message });
  const all: DeckLine[] = [
    ...d.slides.flatMap((s, i) => s.needs.map((n) => ({ slide: i + 1, text: `${NEEDS_LEAD}${n.text}` }))),
    ...checks.filter((c) => MISSING.has(c.code)).map(line),
    ...checks.filter((c) => !MISSING.has(c.code)).map(line),
  ];
  return { state: "read", id: d.id, title: d.title, version: d.version, count: all.length, lines: all.slice(0, SEND_CHECK_SHOWN), partly: uncheckedNotes({ audience: d.audience, language: d.language }).length > 0 };
}

/** The room as its page tells an investor: Not needed never counts, and a file in Drive's trash isn't ready. */
export function roomCheck(view: Pick<RoomView, "items">): SendCheck["room"] {
  const counted = view.items.filter((i) => i.status !== "not_needed");
  return { ready: counted.filter(readyForInvestors).length, counted: counted.length, waiting: counted.filter((i) => !readyForInvestors(i)).map((i) => i.name) };
}

/** The questions nobody on the team has answered, most asked first, as the FAQ lists them: every one Ask the room wouldn't answer from, so a draft of Vizzy's or an answer with a gap is still open. */
export function questionsCheck(sorted: readonly Pick<FaqQuestion, "q" | "count" | "answer" | "answerBy">[] | null): QuestionsCheck {
  if (!sorted) return { state: "unread" };
  const open = sorted.filter((q) => !approvedAnswer(q));
  return { state: "read", kept: sorted.length, count: open.length, lines: open.slice(0, SEND_CHECK_SHOWN).map((q) => ({ question: q.q, asked: q.count })) };
}
