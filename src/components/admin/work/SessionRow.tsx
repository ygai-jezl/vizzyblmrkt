"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bot, Check, Clock, Cloud, Copy, ExternalLink, GitBranch, GitPullRequest, MessageSquare, Trash2 } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import { Chip } from "@/components/admin/people/Chip";
import { SESSION_COPY, type SessionNoteView, type SessionRowView } from "@/lib/work/sessions/view";
import { workCall, workErrorText } from "./api";
import { WorkDialog } from "./WorkDialog";

/**
 * One coding session on a task (K's Work slice, plan screen 8): its chat's name when it has one,
 * who ran it, its branch, pull requests and when it was last active, its newest summary and
 * closing note (quoted as written), the line to resume it, and Open in claude.ai, Open
 * transcript, Unlink and Remove for the people the sessions service allows
 * (src/lib/work/sessions/service.ts sessionCan). Remove and Remove this note's text ask first.
 */

const STATE_TONE = { active: "green", paused: "amber", closed: "neutral" } as const;
/** A note longer than this shows its start, with Read it all on the session's page. */
const NOTE_SHOWN = 1_200;

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The line to resume a session, with Copy. */
function ResumeLine({ line, label }: { line: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-2 py-1.5 dark:border-neutral-800 dark:bg-neutral-900">
      <span className="text-xs text-neutral-500">{SESSION_COPY.resume}</span>
      <code className="min-w-0 flex-1 truncate font-mono text-xs">{line}</code>
      <Button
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

/** One of a session's notes: its kind and when, its words (the start of a long one), or who removed them. */
function NoteBox({ note, href, canRemove, onRemove }: { note: SessionNoteView; href: string; canRemove: boolean; onRemove: () => void }) {
  const long = note.text !== null && note.text.length > NOTE_SHOWN;
  return (
    <details open={note.open} className="rounded-md border border-neutral-200 px-2.5 py-1.5 dark:border-neutral-800">
      <summary className="cursor-pointer text-xs">
        <span className="font-medium">{note.label}</span> <span className="text-neutral-500">{note.when}</span>
      </summary>
      {note.text !== null ? (
        <>
          <p className="mt-1.5 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{long ? `${note.text.slice(0, NOTE_SHOWN).trimEnd()}…` : note.text}</p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
            <span>{SESSION_COPY.writtenBy}</span>
            {long ? (
              <Link href={href} className="underline underline-offset-2">
                {SESSION_COPY.readAll}
              </Link>
            ) : null}
            {canRemove && note.canRemoveText ? (
              <button type="button" onClick={onRemove} className="underline underline-offset-2">
                {SESSION_COPY.removeNoteText}
              </button>
            ) : null}
          </p>
        </>
      ) : (
        <p className="mt-1.5 text-sm text-neutral-500">{note.removed}</p>
      )}
    </details>
  );
}

/** One coding session on a task: its line, notes, resume line and what the reader may do with it. */
export function SessionRow({ row, taskRef }: { row: SessionRowView; taskRef: number }) {
  const router = useRouter();
  const [asking, setAsking] = useState<{ kind: "remove" } | { kind: "note"; noteId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const call = async (path: string) => {
    setBusy(true);
    setError(null);
    const r = await workCall(path, "DELETE");
    setBusy(false);
    if (!r.ok) return setError(workErrorText(r.data));
    setAsking(null);
    router.refresh();
  };
  const notes = [...row.notes].reverse();
  return (
    <li className="space-y-2 rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
      <div className="flex flex-wrap items-center gap-2">
        {row.where === "cloud" ? <Cloud size={14} aria-hidden className="shrink-0 text-neutral-500" /> : <Bot size={14} aria-hidden className="shrink-0 text-neutral-500" />}
        <span className="font-medium">{row.title ?? row.who}</span>
        <Chip tone={STATE_TONE[row.state]}>{row.stateLabel}</Chip>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
        {row.title ? <span>{row.who}</span> : null}
        {row.branch ? (
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranch size={12} aria-hidden className="shrink-0" />
            <span className="truncate font-mono">{row.branch}</span>
          </span>
        ) : null}
        {row.prs.map((p) => (
          <span key={p} className="inline-flex items-center gap-1">
            <GitPullRequest size={12} aria-hidden />
            {p}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <Clock size={12} aria-hidden />
          {row.closedLine ?? row.status ?? upperFirst(row.lastActive)}
        </span>
      </p>
      {notes.length ? (
        <div role="group" aria-label={SESSION_COPY.notesLabel} className="space-y-1.5">
          {notes.map((n) => (
            <NoteBox key={n.id} note={n} href={row.href} canRemove={row.can.removeNoteText} onRemove={() => setAsking({ kind: "note", noteId: n.id })} />
          ))}
        </div>
      ) : null}
      {row.resume ? <ResumeLine line={row.resume.line} label={row.resume.label} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        {row.cloud ? (
          <a href={row.cloud.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 px-2.5 py-1 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900">
            <ExternalLink size={14} aria-hidden />
            {row.cloud.label}
          </a>
        ) : null}
        {row.transcript ? (
          <Link href={row.transcript.href} className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 px-2.5 py-1 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900">
            <MessageSquare size={14} aria-hidden />
            {row.transcript.label}
          </Link>
        ) : (
          <Link href={row.href} className="text-xs text-neutral-500 underline underline-offset-2">
            {SESSION_COPY.one}
          </Link>
        )}
        {row.can.unlink ? (
          <Button disabled={busy} onClick={() => void call(`/sessions/${row.id}/link?ref=${taskRef}`)}>
            {SESSION_COPY.unlink}
          </Button>
        ) : null}
        {row.can.remove ? (
          <Button tone="danger" onClick={() => setAsking({ kind: "remove" })}>
            <Trash2 size={14} aria-hidden />
            {SESSION_COPY.remove}
          </Button>
        ) : null}
      </div>
      {!row.transcript ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{row.transcriptLine}</p> : null}
      {error && !asking ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
      <WorkDialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={asking?.kind === "note" ? SESSION_COPY.removeNoteText : SESSION_COPY.removeTitle}
        about={asking?.kind === "note" ? SESSION_COPY.removeNoteTextAbout : SESSION_COPY.removeAbout}
        footer={
          <>
            <Button onClick={() => setAsking(null)}>Cancel</Button>
            <Button
              tone="danger"
              disabled={busy}
              onClick={() => void call(asking?.kind === "note" ? `/sessions/${row.id}/notes/${asking.noteId}/text` : `/sessions/${row.id}`)}
            >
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
    </li>
  );
}
