"use client";

import { TRANSCRIPT_COPY } from "@/lib/work/sessions/transcriptWords";
import { moreSessionsLine, SESSION_COPY } from "@/lib/work/sessions/view";
import type { TaskAgents } from "@/lib/work/taskAgents";
import { SessionRow } from "./SessionRow";

/**
 * A task's Sessions (K's Work slice, plan screen 8, decision S16): the coding sessions that worked
 * on it, open ones first, each with who ran it, its branch and pull requests, its newest summary
 * and closing note, the line to resume it, and Open transcript, Unlink and Remove for the people
 * the service allows. The task page and the open row on the list both draw it through
 * TaskSections, from the rows src/lib/work/sessions/view.ts makes. A task with no session shows
 * nothing, so a bakery with no repo and no key sees no new section.
 */

export function SessionsSection({ sessions, taskRef }: { sessions: TaskAgents["sessions"]; taskRef: number }) {
  if (!sessions || !sessions.rows.length) return null;
  return (
    <section aria-labelledby="wk-sess-h" className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="wk-sess-h" className="text-sm font-semibold">
          {SESSION_COPY.title} <span className="font-normal text-neutral-500">{sessions.rows.length + sessions.more}</span>
        </h2>
        <span className="text-xs text-neutral-500">{SESSION_COPY.sectionHint}</span>
      </div>
      <ol className="space-y-3">
        {sessions.rows.map((r) => (
          <SessionRow key={r.id} row={r} taskRef={taskRef} />
        ))}
      </ol>
      {sessions.more ? <p className="text-xs text-neutral-500">{moreSessionsLine(sessions.more)}</p> : null}
      {sessions.rows.some((r) => r.can.remove) ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{TRANSCRIPT_COPY.removeSessionHint}</p> : null}
    </section>
  );
}
