"use client";

import { useId } from "react";
import type { UiQuestion } from "@/lib/admin/campaignSettingsPayload";
import { isPriceCurrency, PRICE_CURRENCIES } from "@/lib/waitlist/price";
import { ANSWER_KINDS, QUESTION_COPY as W } from "@/lib/waitlist/questionWords";

const BOX = "w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900";

/**
 * How people answer a sign-up question, and what they pick from (IDEA_SIGNALS_ENABLED, Work task 87).
 * `more` is false with the switch off, for a question asked this way while it was on: it can stay as it
 * is or go back to one of the old ways, which is all that would be saved.
 */
export function QuestionAnswers({ question: q, more, onChange }: { question: UiQuestion; more: boolean; onChange: (patch: Partial<UiQuestion>) => void }) {
  const id = useId();
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <label htmlFor={`${id}-how`} className="block text-xs font-medium text-neutral-500">
          {W.how}
        </label>
        <select id={`${id}-how`} value={q.how} onChange={(e) => onChange({ how: e.target.value as UiQuestion["how"] })} className={BOX}>
          {ANSWER_KINDS.filter((k) => more || k.value === q.how || k.value === "words" || k.value === "one").map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      </div>
      {q.how === "one" || q.how === "several" ? (
        <div className="space-y-1">
          <label htmlFor={`${id}-choices`} className="block text-xs font-medium text-neutral-500">
            {W.choices}
          </label>
          <textarea id={`${id}-choices`} value={q.optionsText} onChange={(e) => onChange({ optionsText: e.target.value })} rows={3} placeholder={"Option A\nOption B"} className={BOX} />
        </div>
      ) : null}
      {q.how === "price" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor={`${id}-currency`} className="block text-xs font-medium text-neutral-500">
              {W.currency}
            </label>
            <select id={`${id}-currency`} value={q.currency} onChange={(e) => onChange({ currency: e.target.value })} className={BOX}>
              {isPriceCurrency(q.currency) ? null : <option value={q.currency}>{q.currency}</option>}
              {PRICE_CURRENCIES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name} ({code})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${id}-prices`} className="block text-xs font-medium text-neutral-500">
              {W.prices}
            </label>
            <textarea
              id={`${id}-prices`}
              value={q.pricesText}
              onChange={(e) => onChange({ pricesText: e.target.value })}
              rows={4}
              placeholder={"8\n10\n12"}
              aria-describedby={`${id}-prices-hint`}
              className={BOX}
            />
          </div>
          <p id={`${id}-prices-hint`} className="text-xs text-neutral-500 sm:col-span-2">
            {W.pricesHint}
          </p>
        </div>
      ) : null}
    </div>
  );
}
