"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Copy, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import { Chip } from "@/components/admin/people/Chip";
import type { SessionPageView } from "@/lib/work/sessions/page";
import { TRANSCRIPT_COPY } from "@/lib/work/sessions/transcriptWords";
import { SESSION_COPY } from "@/lib/work/sessions/view";
import { SIGNAL_COPY } from "@/lib/work/words";
import { workCall, workErrorText } from "./api";
import { markedText, TranscriptView } from "./TranscriptView";
import { WorkDialog } from "./WorkDialog";

/**
 * A coding session's own page (K's Work slice, plan screen 9): its chat's name over its line (or
 * who ran it, with no name), who may open its transcript, what the scans removed and how long it
 * is kept, the transcript itself for the people decision S13 allows, its summaries and notes,
 * what it worked on, the line to resume it, and Remove for its person, its key brand's admins and
 * the organisation's owners. Admins and owners can remove any note's text here (decision S9), the
 * older summaries and progress notes included.
 */

const STATE_TONE = { active: "green", paused: "amber", closed: "neutral" } as const;

function CopyLine({ line, label }: { line: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1.5 dark:border-neutral-800 dark:bg-neutral-900">
      <code className="min-w-0 flex-1 truncate font-mono text-xs">{line}</code>
      <Button
        aria-label={label}
        onClick={() => {
          void navigator.clipboard?.writeText(line).then(() => setDone(true));
        }}
      >
        {done ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
        {label}
      </Button>
    </div>
  );
}

export function SessionPage({ view }: { view: SessionPageView }) {
  const router = useRouter();
  const [asking, setAsking] = useState<{ kind: "remove" } | { kind: "note"; noteId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const row = view.row;
  const remove = async () => {
    setBusy(true);
    setError(null);
    const r = await workCall(`/sessions/${view.id}`, "DELETE");
    setBusy(false);
    if (r.ok) return router.push(view.tasks[0]?.href ?? "/admin/work");
    setError(workErrorText(r.data));
  };
  const removeNoteText = async (noteId: string) => {
    setBusy(true);
    setError(null);
    const r = await workCall(`/sessions/${view.id}/notes/${noteId}/text`, "DELETE");
    setBusy(false);
    if (!r.ok) return setError(workErrorText(r.data));
    setAsking(null);
    router.refresh();
  };
  return (
    <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-4">
        <div>
          <p className="text-xs text-neutral-500">
            {TRANSCRIPT_COPY.kind} · {view.id}
          </p>
          <h1 className="text-xl font-semibold">{row.title ?? row.who}</h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-neutral-600 dark:text-neutral-400">
            {row.title ? <span>{row.who}</span> : null}
            {view.tasks.map((t) => (
              <Link key={t.ref} href={t.href} className="underline underline-offset-2">
                #{t.ref} {t.title}
              </Link>
            ))}
            {row.branch ? <span className="font-mono">{row.branch}</span> : null}
            {row.prs.map((p) => (
              <span key={p}>{p}</span>
            ))}
            <span>{row.status ?? row.lastActive}</span>
            <Chip tone={STATE_TONE[row.state]}>{row.stateLabel}</Chip>
          </p>
        </div>
        {/* Who may open the transcript, only when there is one: with none kept (transcripts off, or none sent), the line under it says why. */}
        {view.transcript.kind !== "none" ? (
          <p className="flex items-start gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
            <Lock size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              {view.openers} {TRANSCRIPT_COPY.asData}
            </span>
          </p>
        ) : null}
        {view.transcript.kind === "open" ? (
          <>
            <p className="flex items-start gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
              <ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                {view.transcript.removed} {view.transcript.kept}
              </span>
            </p>
            <TranscriptView sessionId={view.id} first={view.transcript.page} />
          </>
        ) : view.transcript.kind === "none" ? (
          <p className="text-sm text-neutral-500">{view.transcript.line}</p>
        ) : null}
        {row.notes.length ? (
          <section aria-labelledby="session-notes" className="space-y-2">
            <h2 id="session-notes" className="text-base font-semibold">
              {TRANSCRIPT_COPY.notes}
            </h2>
            <ol className="space-y-2">
              {row.notes.map((n) => (
                <li key={n.id} className="rounded-lg border border-neutral-200 px-3 py-2 dark:border-neutral-800">
                  <details open={n.open}>
                    <summary className="cursor-pointer text-sm">
                      <span className="font-medium">{n.label}</span> <span className="text-xs text-neutral-500">{n.when}</span>
                    </summary>
                    {n.text !== null ? (
                      <>
                        <p className="mt-2 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{markedText(n.text)}</p>
                        {n.found !== undefined ? (
                          <div className="mt-2 space-y-1 text-sm">
                            <p className="font-medium">{SIGNAL_COPY.found}</p>
                            {n.found?.length ? (
                              <ul className="list-disc space-y-0.5 pl-5">
                                {n.found.map((f, i) => (
                                  <li key={i} className="[overflow-wrap:anywhere]">
                                    {markedText(f)}
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-neutral-500">{n.found ? SIGNAL_COPY.foundNone : SIGNAL_COPY.foundSkipped}</p>
                            )}
                          </div>
                        ) : null}
                        {row.can.removeNoteText && n.canRemoveText ? (
                          <p className="mt-1.5 text-xs text-neutral-500">
                            <button type="button" onClick={() => setAsking({ kind: "note", noteId: n.id })} className="underline underline-offset-2">
                              {SESSION_COPY.removeNoteText}
                            </button>
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <p className="mt-2 text-sm text-neutral-500">{n.removed}</p>
                    )}
                  </details>
                </li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>
      <aside className="space-y-4">
        <section aria-labelledby="session-about" className="space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 id="session-about" className="text-sm font-semibold">
            {TRANSCRIPT_COPY.about}
          </h2>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
            {view.facts.map((f) => (
              <div key={f.label} className="contents">
                <dt className="text-neutral-500">{f.label}</dt>
                <dd className="min-w-0 [overflow-wrap:anywhere]">{f.value}</dd>
              </div>
            ))}
          </dl>
          {row.resume ? <CopyLine line={row.resume.line} label={row.resume.label} /> : null}
          {row.cloud ? (
            <a href={row.cloud.href} target="_blank" rel="noreferrer" className="text-sm underline underline-offset-2">
              {row.cloud.label}
            </a>
          ) : null}
        </section>
        {row.can.remove ? (
          <div className="space-y-1.5">
            <Button tone="danger" onClick={() => setAsking({ kind: "remove" })}>
              {TRANSCRIPT_COPY.removeSession}
            </Button>
            <p className="text-xs text-neutral-500">{TRANSCRIPT_COPY.removeSessionHint}</p>
          </div>
        ) : null}
      </aside>
      <WorkDialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={asking?.kind === "note" ? SESSION_COPY.removeNoteText : SESSION_COPY.removeTitle}
        about={asking?.kind === "note" ? SESSION_COPY.removeNoteTextAbout : SESSION_COPY.removeAbout}
        footer={
          <>
            <Button onClick={() => setAsking(null)}>Cancel</Button>
            <Button tone="danger" disabled={busy} onClick={() => void (asking?.kind === "note" ? removeNoteText(asking.noteId) : remove())}>
              {SESSION_COPY.remove}
            </Button>
          </>
        }
      >
        {error ? (
          <p role="alert" className="text-xs text-red-700 dark:text-red-400">
            {error}
          </p>
        ) : null}
      </WorkDialog>
    </div>
  );
}
