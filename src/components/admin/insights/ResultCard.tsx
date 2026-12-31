import Link from "next/link";
import type { ReactNode } from "react";
import type { WeekItem } from "@/lib/results/cameFrom";
import { changeInWords, countedFromInWords, countNotes, dayInWords, howTraced, itemInWords, itemNotes, missingInWords, nextInWords, TOO_FEW, untraced, valueInWords, weekInWords } from "@/lib/results/say";
import type { ResultView, WeekBefore } from "@/lib/results/view";
import { RESULT_WORDS as W } from "@/lib/results/words";
import type { ResultWeekDoc } from "@/lib/types/resultWeek";
import { AskWhatNext } from "./AskWhatNext";
import { Card } from "./parts";

const LINK = "font-medium text-blue-700 hover:underline dark:text-blue-300";
const SMALL = "text-xs text-neutral-600 dark:text-neutral-400";
/** How much of what went out is in view. The rest opens below it. */
const IN_VIEW = 8;

/**
 * The weeks so far, one bar each. One series, so the number's name above says what it is; a hover on
 * each week and a table say the figures; a week with no number has no bar, and one of 0 has a line. Nor
 * has one in other money, whose height would say something that isn't so.
 */
function Weeks({ view }: { view: ResultView }) {
  const { weeks, pick, currency } = view;
  // One week beside nothing says no more than the number does. With no number to say, one before it says something.
  if (weeks.filter((w) => w.value !== null).length < (weeks.at(-1)?.value == null ? 1 : 2)) return null;
  const tall = (w: WeekBefore) => ((w.currency ?? null) === currency ? (w.value ?? 0) : 0);
  const max = Math.max(1, ...weeks.map(tall));
  const said = (w: WeekBefore) => {
    if (w.value === null) return W.noNumber;
    const value = valueInWords(w.value, w.currency);
    return w.inexact ? W.about(value) : value;
  };
  const inFull = (w: WeekBefore) => [`${W.weekOf} ${dayInWords(w.from)}: ${said(w)}`, countedFromInWords(w)].filter(Boolean).join(". ");
  return (
    <figure className="mt-4 max-w-md space-y-1">
      <div role="img" aria-label={`${pick.name}, ${dayInWords(weeks[0]!.from)} to ${dayInWords(weeks.at(-1)!.from)}`} className="flex h-20 items-end gap-0.5 border-b border-neutral-200 dark:border-neutral-800">
        {weeks.map((w) => (
          <span key={w.week} title={inFull(w)} className="flex h-full flex-1 items-end">
            {tall(w) ? <span className="block w-full rounded-t bg-blue-600 dark:bg-blue-500" style={{ height: `${Math.max(3, (tall(w) / max) * 100)}%` }} /> : w.value === 0 ? <span className="block h-px w-full bg-blue-600 dark:bg-blue-500" /> : null}
          </span>
        ))}
      </div>
      <div className={`flex justify-between gap-4 ${SMALL}`}>
        <span>{dayInWords(weeks[0]!.from)}</span>
        <span>{dayInWords(weeks.at(-1)!.from)}</span>
      </div>
      <details className={SMALL}>
        <summary className="cursor-pointer select-none">{W.showTable}</summary>
        <table className="mt-2 w-full">
          <thead>
            <tr className="text-left">
              <th className="py-1 font-medium">{W.weekOf}</th>
              <th className="py-1 pl-4 text-right font-medium [overflow-wrap:anywhere]">{pick.name}</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.week} className="border-t border-neutral-100 dark:border-neutral-900">
                <td className="py-1">{[dayInWords(w.from), countedFromInWords(w)].filter(Boolean).join(". ")}</td>
                <td className="py-1 text-right tabular-nums">{said(w)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

function Line({ title, notes, count }: { title: string; notes: string; count: number | null }) {
  return (
    <li className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <span className="min-w-0 break-words">
        <span className="block font-medium">{title}</span>
        {notes ? <span className={`block ${SMALL}`}>{notes}</span> : null}
      </span>
      {count === null ? null : <span className={`shrink-0 tabular-nums ${count ? "font-medium" : "text-neutral-500"}`}>{count ? valueInWords(count) : W.noneTraced}</span>}
    </li>
  );
}

/** What went out, with what came from each, and how many can't be traced. */
function WhatWentOut({ week, name }: { week: ResultWeekDoc; name: string }) {
  const { items, more } = week;
  const line = (i: WeekItem) => <Line key={`${i.kind}|${i.id}`} title={itemInWords(i)} notes={itemNotes(i, week).join(". ")} count={i.came} />;
  // In a long week what brought most stays in view, in the order it all went out.
  const first = new Set([...items].sort((a, b) => (b.came ?? 0) - (a.came ?? 0)).slice(0, IN_VIEW));
  const rest = items.filter((i) => !first.has(i));
  // With nobody traced there is no rest: all of it is said in words below.
  const left = week.traced ? untraced(week) : null;
  return (
    <div>
      <div className={`flex justify-between gap-4 pb-1 ${SMALL}`}>
        <h3 className="font-medium">{W.wentOut}</h3>
        {left || items.some((i) => i.came !== null) ? <span className="min-w-0 break-words text-right">{name}</span> : null}
      </div>
      <ul className="divide-y divide-neutral-100 border-t border-neutral-100 dark:divide-neutral-900 dark:border-neutral-900">
        {items.length ? items.filter((i) => first.has(i)).map(line) : <li className={`py-2 ${SMALL}`}>{W.nothingOut}</li>}
        {rest.length ? (
          <li>
            <details>
              <summary className={`cursor-pointer select-none py-2 ${SMALL}`}>{W.showMore(valueInWords(rest.length))}</summary>
              <ul className="divide-y divide-neutral-100 dark:divide-neutral-900">{rest.map(line)}</ul>
            </details>
          </li>
        ) : null}
        {more ? <Line title={W.leftOut(valueInWords(more.things))} notes="" count={more.came || null} /> : null}
        {left ? <Line title={W.rest} notes={week.number.kind === "event" ? W.restWhyApp : W.restWhy} count={left} /> : null}
      </ul>
    </div>
  );
}

/** Where the counts beside each thing come from, and how far to lean on them. */
function HowTraced({ week }: { week: ResultWeekDoc }) {
  if (week.value === null || !week.items.length) return null;
  if (week.traced === null) return <p>{howTraced(week)}</p>;
  // With nobody traced, that is said in words in place of a total.
  const total = week.traced > 0 || week.value === 0;
  return (
    <p>
      {total ? <strong className="mr-1.5 font-medium text-neutral-900 dark:text-neutral-100">{W.cameFromIt(valueInWords(week.traced))}</strong> : null}
      {howTraced(week)}
      {week.traced < TOO_FEW ? ` ${W.tooFew}` : ""}
      {total && week.items.some((i) => i.came === null) ? ` ${W.cantTell}` : ""}
    </p>
  );
}

/**
 * What we did, what moved (BRAND_RESULT_ENABLED), at the top of Insights: a brand's one number in the
 * newest week that is in, what went out in it, and what came from each. `children` is the tick for
 * tagging links, while it is off and would add to this.
 */
export function ResultCard({ view, isAdmin, children }: { view: ResultView; isAdmin: boolean; children?: ReactNode }) {
  const { pick, week, next, timeZone } = view;
  const change = isAdmin ? (
    <Link href="/admin/analytics?number=change" className={`text-sm ${LINK}`}>
      {W.change}
    </Link>
  ) : null;
  const toCome = next ? <p className={SMALL}>{nextInWords(next, timeZone)}</p> : null;
  if (!week) {
    return (
      <Card title={W.cardTitle}>
        <p className="break-words text-sm font-semibold">{pick.name}</p>
        {toCome}
        {children}
        {change}
      </Card>
    );
  }
  return (
    <Card title={W.cardTitle} note={weekInWords(week)}>
      {toCome}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <div>
          {week.value === null ? null : <p className="text-4xl font-semibold tabular-nums">{valueInWords(week.value, week.currency)}</p>}
          <p className="mt-1 break-words text-sm font-semibold">{pick.name}</p>
          {view.change === null ? null : <p className={SMALL}>{changeInWords(view.change, week.currency)}</p>}
          {week.missing ? (
            <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
              {W.noNumber}. {missingInWords(week.missing, timeZone)}{" "}
              {week.missing.href ? (
                <Link href={week.missing.href} className={LINK}>
                  {W.checkTool}
                </Link>
              ) : null}
            </p>
          ) : null}
          {countNotes(week).map((note) => (
            <p key={note} className={SMALL}>
              {note}
            </p>
          ))}
          <Weeks view={view} />
        </div>
        <WhatWentOut week={week} name={pick.name} />
      </div>
      <div className={`space-y-1 ${SMALL}`}>
        <HowTraced week={week} />
        {week.capped ? <p>{W.capped}</p> : null}
        {week.inexactTrace ? <p>{W.inexactTrace(week.source)}</p> : null}
      </div>
      {children}
      <div className="flex flex-wrap items-center gap-4">
        <AskWhatNext />
        {change}
      </div>
    </Card>
  );
}
