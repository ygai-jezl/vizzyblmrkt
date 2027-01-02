import type { Campaign, Question } from "@/lib/types/campaign";
import type { Answer, Signup } from "@/lib/types/signup";
import { priceIn, priceLabel } from "@/lib/waitlist/price";
import { answersTo, askedAs, questionId } from "@/lib/waitlist/questions";

/**
 * Every answer to a sign-up form's questions, added up (IDEA_SIGNALS_ENABLED, Work task 87). Pure: the
 * caller reads the sign-ups. It counts people, each once for a choice however often they sent it, and
 * never says who. What somebody wrote in their own words is only counted, never repeated here: it is
 * on their own page in People.
 */

export interface AnswerChoice {
  label: string;
  /** People who picked it. */
  picked: number;
  /** No longer on the form: a price since changed, or everything else that isn't a choice now. */
  earlier?: true;
}

export interface AddedUp {
  id: string;
  question: string;
  how: ReturnType<typeof askedAs>;
  /** People who answered this question. */
  answered: number;
  /** What they picked, in the order the form offers it. None for a question answered in their own words. */
  choices: AnswerChoice[];
  /** How many picked what the idea costs, or more. Only when both are in one currency and it sits among the prices offered. */
  pay: { price: string; picked: number; gavePrice: number; /** Somebody here picked a price nobody is offered now, so may not have been offered this one. */ changed: boolean } | null;
}

export interface IdeaAnswers {
  /** People who joined, and how many of them answered anything at all. */
  joined: number;
  answered: number;
  questions: AddedUp[];
}

/** What unnamed answers are called: they may be somebody's own words, so they are never shown. */
export const EARLIER_ANSWERS = "Answers from before this question changed";

type Given = Pick<Answer, "question_value" | "answer_value" | "question_id" | "amount" | "currency">;

/** A price nobody is offered now, as people read it, with its currency's code when the question asks in another. */
const earlierPrice = (amount: number, currency: string, asked: string | undefined) => `${priceLabel(amount, currency)}${currency === asked ? "" : ` (${currency})`}`;

function addUp(q: Question, questions: readonly Question[], people: ReadonlyArray<readonly Given[]>, price: string | null | undefined): AddedUp {
  const how = askedAs(q);
  const offered = how === "words" ? [] : (q.answer_value ?? []);
  const picked = offered.map(() => 0);
  const earlier = new Map<string, { amount: number; currency: string; picked: number }>();
  let unnamed = 0;
  let answered = 0;
  const gave: number[] = [];
  for (const answers of people) {
    const all = answersTo(q, questions, answers).filter((a) => a.answer_value.trim());
    // A price is one answer: the first, if a form ever sent more.
    const mine = how === "price" ? all.slice(0, 1) : all;
    if (!mine.length) continue;
    answered++;
    if (how === "words") continue;
    const at = new Set<number>();
    const old = new Map<string, { amount: number; currency: string }>();
    let other = false;
    for (const a of mine) {
      const priced = a.amount !== undefined && a.currency !== undefined ? { amount: a.amount, currency: a.currency } : null;
      // A price counts by what it came to, never by reading its label: two currencies can share a sign.
      const i = how === "price" && priced ? (priced.currency === q.currency ? (q.amounts ?? []).indexOf(priced.amount) : -1) : offered.indexOf(a.answer_value);
      if (i >= 0) at.add(i);
      else if (priced) old.set(`${priced.currency}:${priced.amount}`, priced);
      else other = true;
      if (how === "price") {
        const amount = i >= 0 ? q.amounts?.[i] : priced?.currency === q.currency ? priced?.amount : undefined;
        if (amount !== undefined) gave.push(amount);
      }
    }
    for (const i of at) picked[i]!++;
    for (const [key, p] of old) earlier.set(key, { ...p, picked: (earlier.get(key)?.picked ?? 0) + 1 });
    if (other) unnamed++;
  }
  const asked = how === "price" ? q.currency : undefined;
  return {
    id: questionId(q),
    question: q.question_value,
    how,
    answered,
    choices: [
      ...offered.map((label, i) => ({ label, picked: picked[i]! })),
      ...[...earlier.values()]
        .sort((a, b) => Number(b.currency === asked) - Number(a.currency === asked) || a.currency.localeCompare(b.currency) || a.amount - b.amount)
        .map((p) => ({ label: earlierPrice(p.amount, p.currency, asked), picked: p.picked, earlier: true as const })),
      ...(unnamed ? [{ label: EARLIER_ANSWERS, picked: unnamed, earlier: true as const }] : []),
    ],
    pay: how === "price" ? payOf(q, gave, price, [...earlier.values()].some((p) => p.currency === q.currency)) : null,
  };
}

/** Everyone who picked the idea's own price or more. Past either end of the prices offered nobody was asked, so it says nothing. */
function payOf(q: Question, gave: readonly number[], price: string | null | undefined, changed: boolean): AddedUp["pay"] {
  const costs = q.currency ? priceIn(price, q.currency) : null;
  const amounts = q.amounts ?? [];
  if (costs === null || !gave.length || !amounts.length || costs < Math.min(...amounts) || costs > Math.max(...amounts)) return null;
  return { price: priceLabel(costs, q.currency!), picked: gave.filter((a) => a >= costs).length, gavePrice: gave.length, changed };
}

/**
 * The answers on one idea. `signups` are the people on its list, whether or not they have come off it
 * since, less anyone deleted. `price` is what the idea says it costs, in the founder's own words.
 */
export function addUpAnswers(campaign: Pick<Campaign, "questions">, signups: ReadonlyArray<Pick<Signup, "answers">>, price?: string | null): IdeaAnswers {
  const people = signups.map((s) => s.answers ?? []);
  return {
    joined: people.length,
    answered: people.filter((answers) => campaign.questions.some((q) => answersTo(q, campaign.questions, answers).some((a) => a.answer_value.trim()))).length,
    questions: campaign.questions.map((q) => addUp(q, campaign.questions, people, price)),
  };
}
