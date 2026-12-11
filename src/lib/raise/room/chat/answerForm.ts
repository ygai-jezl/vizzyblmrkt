import type { PersonQuestionRow } from "./questionsApi";
import { DECLINE_KIND_WORDS, OUTCOME_WORDS, ROOM_QUESTIONS_WORDS as W } from "./words";

/**
 * Where Answer it starts on a person's page (ROOM_QUESTIONS_ENABLED). Pure and client safe.
 *
 * The FAQ question it would change, with its answer as it is now, is always shown and is what the
 * panel sends back as seen, so an FAQ answer is never written over unseen. A question already in the
 * FAQ starts from the FAQ's answer as it is now (someone may have changed it since the team answered
 * this investor); otherwise from the team's own answer, the FAQ's person answer, Vizzy's draft, then
 * the FAQ's draft.
 */
export interface AnswerFormStart {
  text: string;
  /** The FAQ question it would change and its answer now, or null. */
  faqNow: { id: string; q: string; answer: string | null } | null;
  /** In the FAQ already, and the FAQ's answer is no longer the one this investor was given. */
  changedSince: boolean;
}

export function answerFormStart(row: Pick<PersonQuestionRow, "answer" | "faq" | "joined" | "draft">): AnswerFormStart {
  const faqAnswer = row.faq?.answer?.trim() ? row.faq.answer : null;
  const personFaq = faqAnswer && !row.faq?.byVizzy ? faqAnswer : null;
  const text = (row.joined ? faqAnswer : null) ?? row.answer?.text ?? personFaq ?? row.draft ?? faqAnswer ?? "";
  return {
    text,
    faqNow: row.faq ? { id: row.faq.id, q: row.faq.q, answer: faqAnswer } : null,
    changedSince: row.joined && !!faqAnswer && !!row.answer && row.answer.text.trim() !== faqAnswer.trim(),
  };
}

/**
 * A question's status on the person page: how Ask the room ended it, or "Answered by your team" once
 * a team member answered one it couldn't, never "Not answered" beside their answer. Pure.
 */
export function questionStatus(r: Pick<PersonQuestionRow, "outcome" | "declineKind" | "labels" | "answer">): string {
  if (r.outcome === "answered") return r.labels.length ? `${W.answered} · ${W.from(r.labels.map((l) => l.replace(/^From /, "")).join(", "))}` : W.answered;
  if (r.outcome === "declined") return r.declineKind ? W.turnedDown(DECLINE_KIND_WORDS[r.declineKind]) : OUTCOME_WORDS.declined;
  if (r.answer) return W.teamAnswered;
  if (r.outcome === "capped") return W.overCap;
  return W.notAnswered;
}

/** A gap Vizzy left for the team to fill: "[Add: whether you have a pilot in Japan]", any spacing or case. */
const GAP = /\[\s*add\s*:/gi;

/** How many [Add: ...] gaps a draft or an answer still has. An answer with one never reaches an investor or the FAQ. Pure. */
export function gapsIn(text: string): number {
  return (text.match(GAP) ?? []).length;
}
