"use client";

import Link from "next/link";
import { useId } from "react";
import type { IdeaOffer, StepCounts } from "@/lib/types/campaign";
import { actionKey, countsOf, type StepChoices } from "@/lib/ideas/stepCounts";
import { actionLine, alsoCountsLine, noEventsLine, STEP_WORDS as W } from "@/lib/ideas/signalWords";
import { inputClass } from "../connect/ui";

const labelClass = "text-xs font-medium text-neutral-600 dark:text-neutral-400";

/** A choice as the list's value, and back. */
const valueOf = (c: StepCounts | null) => (!c ? "" : c.kind === "app" ? c.stage : (actionKey(c) ?? ""));

/**
 * What one step counts (IDEA_SIGNALS_ENABLED, Work task 87): something the brand's own shop or app
 * sends, once or twice and more, or for an app the people it invited. Nothing here is typed.
 */
export function StepPicker({
  step,
  n,
  run,
  choices,
  disabled,
  yes,
  before,
  onCounts,
}: {
  step: { label: string; counts?: StepCounts | null };
  /** The step's place, from 1. */
  n: number;
  run: IdeaOffer["run"];
  choices: StepChoices;
  disabled: boolean;
  /** Whether this step is the yes, and how to make it so. Null when there is nothing to choose between. */
  yes: { on: boolean; name: string; onPick: () => void } | null;
  /** What the steps above count: picked again, it starts as the people who came back. */
  before: ReadonlyArray<StepCounts | null | undefined>;
  onCounts: (counts: StepCounts | null) => void;
}) {
  const id = useId();
  const label = step.label.trim();
  const counts = countsOf({ label, counts: step.counts ?? undefined }, run);
  // An app's own two words say what they count, so there is always something picked for them.
  const says = countsOf({ label }, run);
  const actions = choices.state === "ready" ? choices.actions : [];
  const value = valueOf(counts);
  const picked = actions.find((a) => `${a.connectionId}|${a.event}` === value);
  const app = run === "app" || counts?.kind === "app";
  if (!app && !actions.length && !counts) return null;

  function pick(next: string) {
    if (next === "signedUp" || next === "activated") return onCounts({ kind: "app", stage: next });
    const a = actions.find((x) => `${x.connectionId}|${x.event}` === next);
    onCounts(a ? { kind: "event", connectionId: a.connectionId, event: a.event, times: counts?.kind === "event" ? counts.times : before.some((b) => b && actionKey(b) === next) ? 2 : 1 } : null);
  }

  return (
    <div className="space-y-1.5 border-l-2 border-neutral-200 pl-3 dark:border-neutral-800">
      <div className="grid gap-2 sm:grid-cols-[1fr_10rem]">
        <div className="space-y-1">
          <label htmlFor={`${id}-counts`} className={labelClass}>
            {W.counts}
            <span className="sr-only">, step {n}</span>
          </label>
          <select id={`${id}-counts`} value={value} disabled={disabled} onChange={(e) => pick(e.target.value)} className={inputClass}>
            {says ? null : <option value="">{W.nothing}</option>}
            {app ? (
              <>
                <option value="signedUp">{W.signedUp}</option>
                <option value="activated">{W.activated}</option>
              </>
            ) : null}
            {actions.map((a) => (
              <option key={`${a.connectionId}|${a.event}`} value={`${a.connectionId}|${a.event}`}>
                {actionLine(a)}
              </option>
            ))}
            {counts?.kind === "event" && !picked ? <option value={value}>{choices.state === "unread" ? counts.event : W.gone(counts.event)}</option> : null}
          </select>
        </div>
        {counts?.kind === "event" ? (
          <div className="space-y-1">
            <label htmlFor={`${id}-times`} className={labelClass}>
              {W.howOften}
              <span className="sr-only">, step {n}</span>
            </label>
            <select id={`${id}-times`} value={counts.times} disabled={disabled} onChange={(e) => onCounts({ ...counts, times: e.target.value === "2" ? 2 : 1 })} className={inputClass}>
              <option value={1}>{W.once}</option>
              <option value={2}>{W.twice}</option>
            </select>
          </div>
        ) : null}
      </div>
      {yes ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={yes.name} checked={yes.on} disabled={disabled} onChange={yes.onPick} />
          {W.isYes}
          <span className="sr-only">, step {n}</span>
        </label>
      ) : null}
      {picked?.alsoIn.length ? <p className="text-xs text-amber-700 dark:text-amber-400">{alsoCountsLine(picked.alsoIn, picked.name)}</p> : null}
    </div>
  );
}

/** What is in the way while there is nothing to pick from. Nothing at all where this copy connects no shops or apps. */
export function NoActions({ choices }: { choices: StepChoices }) {
  const why = choices.state === "no_product" ? W.noProduct : choices.state === "no_events" ? noEventsLine(choices.product) : choices.state === "unread" ? W.unread : null;
  if (!why) return null;
  return (
    <p className="text-xs text-neutral-600 dark:text-neutral-400">
      {why}
      {"href" in choices ? (
        <>
          {" "}
          <Link href={choices.href} className="underline underline-offset-2">
            {W.openProducts}
          </Link>
        </>
      ) : null}
    </p>
  );
}
