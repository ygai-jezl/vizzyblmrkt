"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useShell } from "@/components/admin/nav/ShellProvider";
import { ROOM_QUESTIONS_API } from "@/lib/raise/room/paths";
import { ROOM_QUESTIONS_REVIEW_WORDS as R, ROOM_QUESTIONS_WORDS as W, roomQuestionsMessage } from "@/lib/raise/room/chat/words";

/**
 * Review's buttons for Ask the room (ROOM_QUESTIONS_ENABLED), for admins. A question it couldn't
 * answer: Ask Vizzy to draft (by the question's id: Vizzy reads its words as data, and its draft waits
 * on the question for Answer it) and Not now, beside Answer it, which opens their page. Asked by three:
 * Ask Vizzy for a new version (by the newest question's id; the card stays, since nothing is made until
 * a person saves a version), and Not now, which takes the card out of Review.
 */

const BUTTON = "rounded-md px-3 py-1.5 text-sm text-shell-muted hover:bg-shell-hover hover:text-shell-ink disabled:opacity-50";

async function post(body: unknown): Promise<string | null> {
  try {
    const res = await fetch(ROOM_QUESTIONS_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return roomQuestionsMessage(data.error);
  } catch {
    return roomQuestionsMessage(undefined);
  }
}

function Buttons({ children, error }: { children: React.ReactNode; error: string | null }) {
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <span className="flex flex-wrap justify-end gap-1">{children}</span>
      {error ? <span className="text-xs text-red-600 dark:text-red-400">{error}</span> : null}
    </span>
  );
}

export function RoomQuestionButtons({ id }: { id: string }) {
  const router = useRouter();
  const shell = useShell();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function notNow() {
    setBusy(true);
    setError(null);
    const e = await post({ op: "not_now", id });
    setBusy(false);
    if (e) setError(e);
    else router.refresh();
  }
  return (
    <Buttons error={error}>
      {shell ? (
        <button type="button" disabled={busy} className={BUTTON} onClick={() => shell.ask(W.vizzyAsk(id))}>
          {W.askVizzy}
        </button>
      ) : null}
      <button type="button" disabled={busy} className={BUTTON} onClick={() => void notNow()}>
        {W.notNow}
      </button>
    </Buttons>
  );
}

export function RoomThreeButtons({ id, rev, questionId }: { id: string; rev: number; questionId: string | null }) {
  const router = useRouter();
  const shell = useShell();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function notNow() {
    setBusy(true);
    setError(null);
    const e = await post({ op: "three", actionId: id, rev, decision: "dismiss" });
    setBusy(false);
    if (e) setError(e);
    else router.refresh();
  }
  return (
    <Buttons error={error}>
      {shell && questionId ? (
        <button type="button" disabled={busy} className={BUTTON} onClick={() => shell.ask(R.vizzyThree(questionId))}>
          {R.threeAsk}
        </button>
      ) : null}
      <button type="button" disabled={busy} className={BUTTON} onClick={() => void notNow()}>
        {W.notNow}
      </button>
    </Buttons>
  );
}
