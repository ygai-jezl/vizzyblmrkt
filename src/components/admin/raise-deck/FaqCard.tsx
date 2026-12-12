"use client";

import { useState } from "react";
import { useShell } from "@/components/admin/nav/ShellProvider";
import { FAQ_WORDS as W, saidMessage } from "@/lib/raise/said/words";

/**
 * Your FAQ on Content › Raise kit (RAISE_REASONS_ENABLED): the questions investors asked, most asked
 * first, with the founder's answers or Vizzy's drafts. Ask the room's count and an answered room
 * question link here (RAISE_FAQ_HREF). An admin writes or clears an answer and
 * removes a question; members read it. Vizzy adds questions from pasted replies in the chat.
 */

export interface FaqRow {
  id: string;
  question: string;
  asked: number;
  answer: string | null;
  answerBy: string | null;
}

async function post(body: unknown): Promise<{ ok: boolean; data: { questions?: FaqRow[]; error?: string } }> {
  try {
    const res = await fetch("/api/admin/raise/said/faq", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, data: { error: "network" } };
  }
}

export function FaqCard({ initial, isAdmin, fromRoom = false }: { initial: FaqRow[]; isAdmin: boolean; fromRoom?: boolean }) {
  const shell = useShell();
  const [rows, setRows] = useState(initial);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function change(id: string, body: Record<string, unknown>) {
    setBusy(id);
    setError(null);
    const r = await post({ id, ...body });
    setBusy(null);
    if (r.ok && r.data.questions) {
      setRows(r.data.questions);
      setDrafts((d) => {
        const { [id]: _gone, ...rest } = d;
        return rest;
      });
    } else setError(saidMessage(r.data.error, "faq"));
  }

  return (
    <section aria-labelledby="faq-h" className="space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="faq-h" className="text-sm font-semibold">
          {W.title}
        </h2>
        {isAdmin && rows.length ? (
          <button type="button" className="text-sm text-blue-700 underline dark:text-blue-300" onClick={() => shell?.setVizzyOpen(true)}>
            {W.askVizzy}
          </button>
        ) : null}
      </div>
      <p className="text-xs text-neutral-500">{rows.length ? W.lineFor(fromRoom) : W.empty}</p>
      <ul className="space-y-3">
        {rows.map((q) => (
          <li key={q.id} className="space-y-1 border-t border-neutral-100 pt-2 text-sm first:border-0 first:pt-0 dark:border-neutral-900">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-xs text-neutral-500">{W.asked(q.asked)}</span>
              <b>{q.question}</b>
            </div>
            {isAdmin ? (
              <div className="space-y-1">
                <textarea
                  aria-label={W.answer}
                  rows={2}
                  value={drafts[q.id] ?? q.answer ?? ""}
                  placeholder={W.noAnswer}
                  onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: e.target.value }))}
                  className="w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
                />
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {q.answerBy === "Vizzy" && drafts[q.id] === undefined ? <span className="text-neutral-500">{W.byVizzy}</span> : null}
                  <button type="button" className="rounded-md border border-neutral-300 px-2 py-1 disabled:opacity-50 dark:border-neutral-700" disabled={busy !== null || drafts[q.id] === undefined} onClick={() => void change(q.id, { op: "answer", answer: drafts[q.id] ?? "" })}>
                    {W.save}
                  </button>
                  <button type="button" className="text-red-700 underline disabled:opacity-50 dark:text-red-400" disabled={busy !== null} onClick={() => void change(q.id, { op: "remove" })}>
                    {W.remove}
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-neutral-700 dark:text-neutral-300">{q.answer ?? W.noAnswer}</p>
            )}
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
