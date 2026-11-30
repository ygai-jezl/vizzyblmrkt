"use client";

import { useState, type ReactNode } from "react";
import { Layers } from "lucide-react";
import { Button, inputClass } from "@/components/admin/connect/ui";
import type { TranscriptLineView, TranscriptPageView } from "@/lib/work/sessions/page";
import { TRANSCRIPT_COPY } from "@/lib/work/sessions/transcriptWords";
import { workCall, workErrorText } from "./api";

/**
 * A coding session's transcript, a page at a time (K's Work slice, plan screen 9): messages always,
 * tool calls and tool results when ticked, Find within the part, and Older and Newer across pages
 * and parts. Every line is the session's own words, drawn as text, never as HTML; what the scans
 * removed shows as its label, marked. Pages come from /api/admin/work/sessions/{id}/transcript,
 * which answers only the people who may open it.
 */

const REMOVED = /(\[removed: [^\]]{1,200}\])/g;

/** A line's words with each removal's label marked. */
export function markedText(text: string): ReactNode[] {
  return text.split(REMOVED).map((bit, i) =>
    i % 2 === 1 ? (
      <span key={i} className="whitespace-nowrap rounded bg-amber-100 px-1 font-mono text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
        {bit}
      </span>
    ) : (
      bit
    ),
  );
}

function Line({ l }: { l: TranscriptLineView }) {
  if (l.kind === "compaction") {
    return (
      <li className="flex flex-wrap items-center gap-2 bg-neutral-50 px-3 py-2.5 text-[13px] text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400">
        <Layers size={14} aria-hidden />
        <span>
          <strong className="font-semibold">{l.trigger === "manual" ? TRANSCRIPT_COPY.compactedByHand : TRANSCRIPT_COPY.compactedAuto}</strong>
          {l.time ? ` ${l.time}.` : "."} {l.text ? null : TRANSCRIPT_COPY.summaryKept}
        </span>
        {l.text ? <p className="w-full whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">{markedText(l.text)}</p> : null}
      </li>
    );
  }
  const code = l.kind === "tool_call" || l.kind === "tool_result" || l.kind === "cut";
  return (
    <li className="grid grid-cols-[96px_minmax(0,1fr)_auto] gap-3 border-b border-neutral-100 px-3 py-2.5 text-sm last:border-b-0 dark:border-neutral-900">
      <span className="text-xs font-semibold leading-5 text-neutral-500 dark:text-neutral-400">{l.who}</span>
      <div className="min-w-0">
        {code ? (
          <span className="block whitespace-pre-wrap rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1.5 font-mono text-xs leading-[18px] [overflow-wrap:anywhere] dark:border-neutral-800 dark:bg-neutral-900">
            {l.tool ? <span className="font-semibold text-neutral-900 dark:text-neutral-100">{l.tool} </span> : null}
            {markedText(l.text)}
          </span>
        ) : (
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{markedText(l.text)}</p>
        )}
      </div>
      <span className="text-right text-xs leading-5 tabular-nums text-neutral-400">{l.time}</span>
    </li>
  );
}

export function TranscriptView({ sessionId, first }: { sessionId: string; first: TranscriptPageView }) {
  const [view, setView] = useState<TranscriptPageView>(first);
  const [find, setFind] = useState(first.find ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (o: { part: number; page: number; include: string[]; find: string }) => {
    setBusy(true);
    setError(null);
    const q = new URLSearchParams({ part: String(o.part), page: String(o.page) });
    if (o.include.length) q.set("include", o.include.join(","));
    if (o.find.trim()) q.set("find", o.find.trim());
    const r = await workCall<TranscriptPageView>(`/sessions/${sessionId}/transcript?${q.toString()}`, "GET");
    setBusy(false);
    if (r.ok && Array.isArray(r.data.lines)) setView(r.data);
    else setError(workErrorText(r.data));
  };
  const toggle = (k: "tool_calls" | "tool_results") => {
    const include = view.include.includes(k) ? view.include.filter((x) => x !== k) : [...view.include, k];
    void load({ part: view.part, page: 1, include, find });
  };
  const older = view.page > 1 ? { part: view.part, page: view.page - 1 } : view.part > 1 ? { part: view.part - 1, page: 1 } : null;
  const newer = view.page < view.pages ? { part: view.part, page: view.page + 1 } : view.part < view.parts ? { part: view.part + 1, page: 1 } : null;
  const go = (to: { part: number; page: number }) => void load({ ...to, include: view.include, find });

  return (
    <section aria-labelledby="transcript-title" id="transcript" className="space-y-3">
      <h2 id="transcript-title" className="text-base font-semibold">
        {TRANSCRIPT_COPY.title}
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show" className="inline-flex gap-0.5 rounded-lg border border-neutral-200 bg-neutral-50 p-0.5 text-[13px] dark:border-neutral-800 dark:bg-neutral-900">
          <button type="button" aria-pressed disabled title={TRANSCRIPT_COPY.messagesAlways} className="rounded-md bg-white px-2.5 py-1 font-semibold dark:bg-neutral-950">
            {TRANSCRIPT_COPY.messages}
          </button>
          {(["tool_calls", "tool_results"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={view.include.includes(k)}
              disabled={busy}
              onClick={() => toggle(k)}
              className={`rounded-md px-2.5 py-1 ${view.include.includes(k) ? "bg-white font-semibold dark:bg-neutral-950" : "text-neutral-500"}`}
            >
              {k === "tool_calls" ? TRANSCRIPT_COPY.toolCalls : TRANSCRIPT_COPY.toolResults}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load({ part: view.part, page: 1, include: view.include, find });
          }}
        >
          <input type="search" className={`${inputClass} w-56`} placeholder={TRANSCRIPT_COPY.find} aria-label={TRANSCRIPT_COPY.find} value={find} maxLength={200} onChange={(e) => setFind(e.target.value)} />
        </form>
        <span className="ml-auto inline-flex items-center gap-2 text-xs text-neutral-500">
          {view.where}
          <Button disabled={!older || busy} onClick={() => older && go(older)}>
            {TRANSCRIPT_COPY.older}
          </Button>
          <Button disabled={!newer || busy} onClick={() => newer && go(newer)}>
            {TRANSCRIPT_COPY.newer}
          </Button>
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
      {view.gone ? (
        <p className="text-sm text-neutral-500">{TRANSCRIPT_COPY.gone}</p>
      ) : view.lines.length ? (
        <ol aria-label="Transcript lines" className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
          {view.lines.map((l) => (
            <Line key={l.key} l={l} />
          ))}
        </ol>
      ) : (
        <p className="text-sm text-neutral-500">{view.find ? TRANSCRIPT_COPY.noneFound : TRANSCRIPT_COPY.empty}</p>
      )}
    </section>
  );
}
