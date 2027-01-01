import { fnv1a } from "@/lib/journey/allocation";
import { QUESTION_LIMITS, type Question } from "@/lib/types/campaign";
import type { Answer } from "@/lib/types/signup";

/**
 * A sign-up form's questions and the answers to them (Work task 87): the one place that says which
 * answer belongs to which question, by its id and then by its words, so a question can be reworded and
 * keep its answers. Pure and client safe: journeys, the settings editor and the server all use it.
 */

/** Ours to make: `q_` for a question, `qw_` for one made from the words of a question older than ids. */
export const QUESTION_ID = /^qw?_[a-z0-9]{8,16}$/;

const base36 = (n: number) => n.toString(36).padStart(7, "0");

/**
 * A question's id. One that nobody has saved since ids came in has none, so its own words name it, the
 * same way each time: the editor can then reword it and a save still knows which question it was.
 */
export function questionId(q: Pick<Question, "id" | "question_value">): string {
  return q.id ?? `qw_${base36(fnv1a(q.question_value))}${base36(fnv1a(`question:${q.question_value}`))}`;
}

const newQuestionId = () => `q_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

/** What a question is asked as: in their own words, pick one, pick several or a price. */
export function askedAs(q: Pick<Question, "ask" | "answer_value">): "words" | "one" | "several" | "price" {
  return q.answer_value ? (q.ask ?? "one") : "words";
}

/** A question as a save sends it: no past wordings, which are ours to keep. */
export type SentQuestion = Omit<Question, "was">;

/**
 * The questions a save leads to. Each keeps its id, and the words it had before join `was`, so the
 * answers it already has still count. A page that knows nothing of ids sends only the words: a question
 * that still says the same is the same question, and keeps how it is answered. `on` is
 * IDEA_SIGNALS_ENABLED: off, no question gets an id or a new way to answer, and one that has them keeps them.
 */
export function keepQuestions(stored: readonly Question[], sent: readonly SentQuestion[], on: boolean): Question[] {
  const free = new Set(stored);
  const take = (match: (q: Question) => boolean) => {
    for (const q of free) if (match(q)) return free.delete(q), q;
    return undefined;
  };
  const byId = sent.map((s) => (s.id ? take((q) => questionId(q) === s.id) : undefined));
  const used = new Set<string>();
  return sent.map((s, i) => {
    const was = byId[i] ?? (s.id ? undefined : take((q) => q.question_value === s.question_value));
    const next: Question = { question_value: s.question_value, optional: s.optional, answer_value: s.answer_value };
    let id = was ? (on ? questionId(was) : was.id) : on ? (s.id ?? newQuestionId()) : undefined;
    if (id && used.has(id)) id = newQuestionId();
    if (id) {
      used.add(id);
      next.id = id;
    }
    const how = !byId[i] && was?.ask && !s.ask && sameChoices(was, s) ? was : on || (s.ask && s.ask === was?.ask) ? s : undefined;
    if (how?.ask) {
      next.ask = how.ask;
      if (how.ask === "price") Object.assign(next, { currency: how.currency, amounts: how.amounts });
    }
    const past = [...(was?.was ?? []), ...(was && id ? [was.question_value] : [])];
    const said = [...new Set(past)].filter((w) => w !== s.question_value);
    // Answers from before ids know it only by its first words, so those are never the ones to go.
    const kept = said.length > QUESTION_LIMITS.was ? [said[0]!, ...said.slice(1 - QUESTION_LIMITS.was)] : said;
    if (kept.length) next.was = kept;
    return next;
  });
}

/** Whether a page that knows nothing of ways to answer left a question's choices as they were. A price's labels are its amounts; choices can change. */
function sameChoices(was: Question, sent: SentQuestion): boolean {
  if (!sent.answer_value) return false;
  if (was.ask === "several") return sent.answer_value.length <= QUESTION_LIMITS.several;
  return JSON.stringify(was.answer_value) === JSON.stringify(sent.answer_value);
}

/** What the sign-up form is given of each question: never what it used to say. */
export type FormQuestion = Pick<Question, "id" | "question_value" | "optional" | "answer_value"> & { several?: true };

export function formQuestions(questions: readonly Question[]): FormQuestion[] {
  return questions.map((q) => ({
    question_value: q.question_value,
    optional: q.optional,
    answer_value: q.answer_value,
    ...(q.id ? { id: q.id } : {}),
    ...(askedAs(q) === "several" ? { several: true as const } : {}),
  }));
}

/** An answer as a form sends it. */
export interface SentAnswer {
  question_value: string;
  answer_value: string;
  question_id?: string;
}

/** The question these words name now, or named before: the ones it says today win. */
export function questionNamed<Q extends Question>(questions: readonly Q[], words: string): Q | undefined {
  return questions.find((q) => q.question_value === words) ?? questions.find((q) => q.was?.includes(words));
}

/** The question an answer just sent is to. A page opened before it was reworded sends the old words. */
export function questionAsked<Q extends Question>(questions: readonly Q[], sent: Pick<SentAnswer, "question_id" | "question_value">): Q | undefined {
  return (sent.question_id ? questions.find((q) => q.id === sent.question_id) : undefined) ?? questionNamed(questions, sent.question_value);
}

/**
 * The answers to keep on a sign-up, from what the form sent and after it was checked against the
 * questions: the words the visitor was asked, the question's id once it has one, and what a price came
 * to. The same answer sent twice is kept once.
 */
export function answersToKeep(questions: readonly Question[], sent: readonly SentAnswer[] | undefined): Answer[] | undefined {
  if (!sent?.length) return undefined;
  const seen = new Set<string>();
  const out: Answer[] = [];
  for (const a of sent) {
    const q = questionAsked(questions, a);
    const row: Answer = {
      // The id picks the question, so words sent beside it count only if it says them, or did.
      question_value: q && q.question_value !== a.question_value && !q.was?.includes(a.question_value) ? q.question_value : a.question_value,
      optional: q?.optional ?? true,
      answer_value: a.answer_value,
    };
    const key = JSON.stringify([q ? questions.indexOf(q) : row.question_value, a.answer_value]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (q?.id) row.question_id = q.id;
    const minor = q?.ask === "price" ? q.amounts?.[q.answer_value?.indexOf(a.answer_value) ?? -1] : undefined;
    if (minor !== undefined && q?.currency) Object.assign(row, { amount: minor, currency: q.currency });
    out.push(row);
  }
  return out;
}

/** As much of an answer as it takes to tell whose it is. */
type KeptAnswer = Pick<Answer, "question_value" | "answer_value" | "question_id">;

/**
 * One person's answers to a question, in the order they gave them. By its id; an answer with none, or
 * with the id of a question since taken off, goes by its words. Those were given before ids came in, so
 * a question that used to say them comes before one that says them today.
 */
export function answersTo<A extends KeptAnswer>(question: Question, questions: readonly Question[], answers: readonly A[] | undefined): A[] {
  return (answers ?? []).filter((a) => {
    const byId = a.question_id ? questions.find((q) => q.id === a.question_id) : undefined;
    return (byId ?? questions.find((q) => q.was?.includes(a.question_value)) ?? questions.find((q) => q.question_value === a.question_value)) === question;
  });
}

/** One person's answers to the question a journey or a filter names by its words. */
export function answersNamed<A extends KeptAnswer>(questions: readonly Question[], words: string, answers: readonly A[] | undefined): A[] {
  const question = questionNamed(questions, words);
  return question ? answersTo(question, questions, answers) : (answers ?? []).filter((a) => a.question_value === words);
}
