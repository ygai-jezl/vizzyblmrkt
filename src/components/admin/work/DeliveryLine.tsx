"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Circle, CircleDot, CircleSlash, Clock, GitPullRequest, RefreshCw } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import { Chip } from "@/components/admin/people/Chip";
import type { DeliveryRungState, DeliveryView } from "@/lib/work/delivery/view";
import { DELIVERY_WORDS } from "@/lib/work/delivery/words";
import { workCall, workErrorText } from "./api";

/**
 * A task's delivery line (WORK_DELIVERY_ENABLED, ADR-0038), on the task page and the open row on
 * the list, right after Links: for each pull request it links, the seven rungs from Planned to
 * Measured with the day each was reached, why the line waits, its checks and where its code is;
 * then the switches the task names as this copy reads them, this copy's repo and commit for owners
 * and admins, when it was last read, and Check now. Everything comes worked out from the server
 * (src/lib/work/delivery/view.ts). A pull request's title is GitHub's words, shown as text.
 */

const RUNG_ICON: Record<DeliveryRungState, typeof Circle> = {
  done: CheckCircle2,
  now: CircleDot,
  waiting: Clock,
  next: Circle,
  skip: CircleSlash,
};

const RUNG_TONE: Record<DeliveryRungState, string> = {
  done: "text-green-700 dark:text-green-400",
  now: "text-sky-700 dark:text-sky-300",
  waiting: "text-amber-700 dark:text-amber-400",
  next: "text-neutral-400 dark:text-neutral-500",
  skip: "text-neutral-300 dark:text-neutral-600",
};

/** How a screen reader hears each rung's state. */
const RUNG_SAID: Record<DeliveryRungState, string> = {
  done: "reached",
  now: "now",
  waiting: "waiting",
  next: "still to come",
  skip: "not on this line",
};

export function DeliveryLine({ view, taskRef }: { view: DeliveryView; taskRef: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    setBusy(true);
    setError(null);
    const r = await workCall("/delivery", "POST", { ref: taskRef });
    setBusy(false);
    if (!r.ok) return setError(workErrorText(r.data));
    router.refresh();
  };

  return (
    <section aria-labelledby="wk-dl-h" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="wk-dl-h" className="text-sm font-semibold">
          {DELIVERY_WORDS.title}
          {view.step ? <span className="ml-2 font-normal text-neutral-500">{view.step}</span> : null}
        </h2>
        <Button onClick={() => void check()} disabled={busy} title={DELIVERY_WORDS.checkNowHint}>
          <RefreshCw size={14} aria-hidden className={busy ? "animate-spin" : undefined} />
          {busy ? DELIVERY_WORDS.checking : DELIVERY_WORDS.checkNow}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-red-700 dark:text-red-400">
          <AlertTriangle size={12} aria-hidden className="mt-0.5 shrink-0" />
          {error}
        </p>
      ) : null}
      <ul className="space-y-3">
        {view.prs.map((pr) => (
          <li key={pr.key} className="space-y-2 rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="inline-flex items-center gap-1 font-medium">
                <GitPullRequest size={14} aria-hidden className="shrink-0 text-neutral-500" />
                {pr.label}
              </span>
              {pr.title ? <span className="min-w-0 break-words text-neutral-600 dark:text-neutral-300">“{pr.title}”</span> : null}
            </p>
            <ol aria-label={`Where ${pr.label} is`} className="flex flex-wrap gap-x-3 gap-y-1.5">
              {pr.rungs.map((r) => {
                const Icon = RUNG_ICON[r.state];
                return (
                  <li key={r.key} className={`inline-flex items-center gap-1 text-xs ${RUNG_TONE[r.state]}`}>
                    <Icon size={12} aria-hidden className="shrink-0" />
                    <span className={r.state === "now" || r.state === "waiting" ? "font-medium" : undefined}>{r.label}</span>
                    <span className="sr-only">, {RUNG_SAID[r.state]}</span>
                    {r.note ? <span className="text-neutral-500 dark:text-neutral-400">· {r.note}</span> : null}
                  </li>
                );
              })}
            </ol>
            {pr.notes.length ? (
              <ul className="space-y-1">
                {pr.notes.map((n) => (
                  <li key={n.text} className={`text-xs ${n.tone === "warn" ? "text-amber-800 dark:text-amber-300" : "text-neutral-600 dark:text-neutral-400"}`}>
                    {n.text}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      {view.switches.length ? (
        <div className="space-y-1">
          <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">{DELIVERY_WORDS.switchesTitle}</p>
          <ul className="flex flex-wrap gap-2">
            {view.switches.map((s) => (
              <li key={s.name} className="inline-flex items-center gap-1.5 text-xs">
                <code className="font-mono">{s.name}</code>
                <Chip tone={s.tone === "on" ? "green" : s.tone === "warn" ? "amber" : "neutral"}>{s.words}</Chip>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.copyLine ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{view.copyLine}</p> : null}
      {view.checked ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{view.checked}</p> : null}
    </section>
  );
}
