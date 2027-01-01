import Link from "next/link";
import type { AddedUp, IdeaAnswers } from "@/lib/ideas/answers";
import { ANSWERS_WORDS as W, answeredLine, OWN_WORDS_WHERE, ownWordsLine, pickedPriceLine } from "@/lib/ideas/signalWords";

/**
 * Answers to your questions, on an idea's Overview (IDEA_SIGNALS_ENABLED, Work task 87): each question
 * with how many people picked each choice. Everyone on the team sees it, because it says how many and
 * never who. `peopleHref` is where somebody's own words are, when this copy shows them there.
 */
export function AnswersCard({ answers, capped, peopleHref }: { answers: IdeaAnswers; capped: boolean; peopleHref: string | null }) {
  const inWords = answers.questions.some((q) => q.how === "words" && q.answered > 0);
  return (
    <section aria-labelledby="idea-answers-title" className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="idea-answers-title" className="text-sm font-semibold">
          {W.title}
        </h2>
        {answers.answered ? <span className="text-xs text-neutral-500">{answeredLine(answers.answered, answers.joined)}</span> : null}
      </div>
      {answers.answered ? (
        <div className="mt-3 space-y-5">
          {answers.questions.map((q) => (
            <Question key={q.id} question={q} />
          ))}
          {inWords && peopleHref ? (
            <p className="text-xs text-neutral-500">
              {OWN_WORDS_WHERE}{" "}
              <Link href={peopleHref} className="underline underline-offset-2">
                {W.openPeople}
              </Link>
            </p>
          ) : null}
          {capped ? <p className="text-xs text-neutral-500">{W.capped}</p> : null}
        </div>
      ) : (
        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">{W.nobody}</p>
      )}
    </section>
  );
}

function Question({ question: q }: { question: AddedUp }) {
  const many = q.choices.reduce((n, c) => n + c.picked, 0) > q.answered;
  return (
    <div>
      <h3 className="text-sm font-medium">{q.question}</h3>
      {!q.answered ? (
        <p className="mt-1 text-sm text-neutral-500">{W.nobody}</p>
      ) : q.how === "words" ? (
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-300">{ownWordsLine(q.answered)}</p>
      ) : (
        <>
          <ul className="mt-2 space-y-1.5">
            {q.choices.map((c, i) => (
              <li key={i} className="flex items-center gap-3 text-sm">
                <span className={`w-40 shrink-0 break-words sm:w-56 ${c.earlier ? "text-neutral-500" : ""}`}>{c.label}</span>
                <span aria-hidden className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                  <span className="block h-full rounded-full bg-blue-600 dark:bg-blue-400" style={{ width: `${Math.round((c.picked / q.answered) * 100)}%` }} />
                </span>
                <span className="w-12 shrink-0 text-right tabular-nums text-neutral-600 dark:text-neutral-300">{c.picked.toLocaleString("en-GB")}</span>
              </li>
            ))}
          </ul>
          {q.pay ? <p className="mt-2 text-sm">{pickedPriceLine(q.pay)}</p> : null}
          {many ? <p className="mt-2 text-xs text-neutral-500">{W.several}</p> : null}
        </>
      )}
    </div>
  );
}
