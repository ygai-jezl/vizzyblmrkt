"use client";

import { useState } from "react";
import { useShell } from "@/components/admin/nav/ShellProvider";
import { day } from "@/components/admin/people/format";
import { RAISE_KIT_HREF } from "@/lib/raise/docs/paths";
import { RAISE_FAQ_HREF, ROOM_QUESTIONS_API } from "@/lib/raise/room/paths";
import type { PersonQuestionRow, PersonQuestionsRead } from "@/lib/raise/room/chat/questionsApi";
import { answerFormStart } from "@/lib/raise/room/chat/answerForm";
import { DECLINE_KIND_WORDS, OUTCOME_WORDS, ROOM_QUESTIONS_WORDS as W, roomQuestionsMessage } from "@/lib/raise/room/chat/words";

/**
 * Questions from <first name> (ROOM_QUESTIONS_ENABLED), on a person's page: what they asked Ask the
 * room on their room page, newest first. An admin marks an answer Right or Wrong, answers a question it
 * couldn't (on their room page while it still shows the question, and into the FAQ only in words they
 * confirm, offered without the person's name or firm, always seeing the FAQ answer it would replace,
 * and choosing when the FAQ already answers it), or asks Vizzy to draft an answer by the question's id. A question that tried to give orders never goes into the FAQ and has no Ask Vizzy.
 * Members read it. Review's Answer it opens it here (#room-questions).
 */

const BUTTON = "rounded-md border border-neutral-300 px-2.5 py-1 text-xs disabled:opacity-50 dark:border-neutral-700";
const ON = "rounded-md border border-blue-700 bg-blue-700 px-2.5 py-1 text-xs text-white disabled:opacity-50";
const PRIMARY = "rounded-md border border-blue-700 bg-blue-700 px-3 py-1.5 text-sm text-white disabled:opacity-50";
const INPUT = "mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950";

type FaqNow = { id: string; q: string; answer: string | null };

async function change(body: unknown): Promise<{ ok: true; row: PersonQuestionRow } | { ok: false; error?: string; faq?: FaqNow }> {
  try {
    const res = await fetch(ROOM_QUESTIONS_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { row?: PersonQuestionRow; error?: string; faq?: FaqNow };
    return res.ok && data.row ? { ok: true, row: data.row } : { ok: false, error: data.error, faq: data.faq };
  } catch {
    return { ok: false };
  }
}

function status(r: PersonQuestionRow): string {
  if (r.outcome === "answered") return r.labels.length ? `${W.answered} · ${W.from(r.labels.map((l) => l.replace(/^From /, "")).join(", "))}` : W.answered;
  if (r.outcome === "declined") return r.declineKind ? W.turnedDown(DECLINE_KIND_WORDS[r.declineKind]) : OUTCOME_WORDS.declined;
  if (r.outcome === "capped") return W.overCap;
  return W.notAnswered;
}

function Row({ row: initial, who, isAdmin }: { row: PersonQuestionRow; who: string; isAdmin: boolean }) {
  const shell = useShell();
  const [row, setRow] = useState(initial);
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");
  const [faqWords, setFaqWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The FAQ question it would change, as shown: the start's, or the one a refusal handed back. */
  const [shown, setShown] = useState<FaqNow | null>(null);
  const [conflict, setConflict] = useState<{ kind: "stale" | "faq_exists"; faq: FaqNow } | null>(null);
  const unanswered = row.outcome === "handed_off" || row.outcome === "capped";
  const start = answerFormStart(row);

  async function run(body: unknown) {
    setBusy(true);
    setError(null);
    const r = await change(body);
    setBusy(false);
    if (!r.ok) {
      // The FAQ answer changed, or the words land on one that already answers it: show it and offer the way out.
      if ((r.error === "stale" || r.error === "faq_exists") && r.faq) return setConflict({ kind: r.error, faq: r.faq });
      return setError(roomQuestionsMessage(r.error));
    }
    setRow(r.row);
    setWriting(false);
    setConflict(null);
  }

  function startAnswer() {
    setText(start.text);
    setFaqWords(row.trick ? "" : row.suggested);
    setShown(start.faqNow);
    setConflict(null);
    setWriting(true);
  }

  const wording = () => (row.trick ? "" : row.joined && row.faq ? row.faq.q : faqWords);
  const send = () => void run({ op: "answer", id: row.id, answer: text, faqQuestion: wording(), faqSeen: shown ? { id: shown.id, answer: shown.answer } : null });
  /** Replace the FAQ answer they were just shown. */
  const replace = (faq: FaqNow) => {
    setShown(faq);
    void run({ op: "answer", id: row.id, answer: text, faqQuestion: wording() || faq.q, faqSeen: { id: faq.id, answer: faq.answer } });
  };
  /** Keep the FAQ as it is and answer this investor only. */
  const keep = () => void run({ op: "answer", id: row.id, answer: text, faqQuestion: "", faqSeen: null });

  return (
    <li className="space-y-1.5 border-t border-neutral-200 pt-2 first:border-t-0 first:pt-0 dark:border-neutral-800">
      <p className="text-sm font-medium text-pretty">{row.question}</p>
      <p className="text-xs text-neutral-500">
        {status(row)} · {day(row.at)}
      </p>
      {row.trick ? <p className="text-xs text-neutral-500">{W.trickNote}</p> : null}

      {row.outcome === "answered" ? (
        <div className="space-y-1">
          {isAdmin ? (
            <div className="flex flex-wrap gap-1.5">
              <button type="button" disabled={busy} aria-pressed={row.verdict === "right"} className={row.verdict === "right" ? ON : BUTTON} onClick={() => void run({ op: "verdict", id: row.id, verdict: row.verdict === "right" ? null : "right" })}>
                {W.right}
              </button>
              <button type="button" disabled={busy} aria-pressed={row.verdict === "wrong"} className={row.verdict === "wrong" ? ON : BUTTON} onClick={() => void run({ op: "verdict", id: row.id, verdict: row.verdict === "wrong" ? null : "wrong" })}>
                {W.wrong}
              </button>
            </div>
          ) : null}
          {row.verdict === "right" ? <p className="text-xs text-neutral-500">{W.markedRight}</p> : null}
          {row.verdict === "wrong" ? (
            <p className="text-xs text-neutral-500">
              {W.markedWrong}{" "}
              {row.fix === "faq" ? (
                <a href={RAISE_FAQ_HREF} className="text-blue-700 underline dark:text-blue-300">
                  {W.fixFaq}
                </a>
              ) : row.fix === "deck" ? (
                <a href={RAISE_KIT_HREF} className="text-blue-700 underline dark:text-blue-300">
                  {W.fixDeck}
                </a>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}

      {unanswered && row.answer && !writing ? (
        <div className="rounded-md bg-neutral-50 px-2.5 py-1.5 dark:bg-neutral-900">
          <p className="text-xs text-neutral-500">
            {W.youAnswered(who)} · {day(row.answer.at)}
          </p>
          <p className="whitespace-pre-line text-sm">{row.answer.text}</p>
        </div>
      ) : null}
      {unanswered && !row.onPage ? <p className="text-xs text-neutral-500">{W.notOnPage}</p> : null}

      {unanswered && isAdmin && !writing ? (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={BUTTON} disabled={busy} onClick={startAnswer}>
            {W.answerIt}
          </button>
          {!row.answer && !row.trick && shell ? (
            <button type="button" className={BUTTON} disabled={busy} onClick={() => shell.ask(W.vizzyAsk(row.id))}>
              {W.askVizzy}
            </button>
          ) : null}
        </div>
      ) : null}

      {writing ? (
        <div className="space-y-1.5">
          <label className="block text-sm">
            <span className="text-xs text-neutral-500">{W.answerLabel}</span>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={2400} className={INPUT} />
          </label>
          {shown?.answer ? <p className="text-xs text-neutral-500">{start.changedSince ? W.changedSince : W.faqNow(shown.answer)}</p> : !row.answer && row.draft ? <p className="text-xs text-neutral-500">{W.vizzyDraft}</p> : null}
          {row.onPage ? <p className="text-xs text-neutral-500">{W.answerHint}</p> : null}
          {row.trick ? null : row.joined && row.faq ? (
            <p className="text-xs text-neutral-500">{W.faqJoined(row.faq.q)}</p>
          ) : (
            <label className="block text-sm">
              <span className="text-xs text-neutral-500">{W.faqLabel}</span>
              <input value={faqWords} onChange={(e) => setFaqWords(e.target.value)} maxLength={200} className={INPUT} />
              <span className="mt-1 block text-xs text-neutral-500">{W.faqHint}</span>
            </label>
          )}
          {conflict ? (
            <div role="alert" className="space-y-1.5 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <p>{conflict.kind === "stale" ? W.conflictStale(conflict.faq.answer) : W.conflictExists(conflict.faq.q, conflict.faq.answer)}</p>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={BUTTON} disabled={busy || !text.trim()} onClick={() => replace(conflict.faq)}>
                  {W.replaceIt}
                </button>
                <button type="button" className={BUTTON} disabled={busy || !text.trim()} onClick={keep}>
                  {W.keepIt}
                </button>
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={PRIMARY} disabled={busy || !text.trim() || !!conflict} onClick={send}>
              {busy ? W.sending : W.send}
            </button>
            <button type="button" className={BUTTON} disabled={busy} onClick={() => setWriting(false)}>
              {W.cancel}
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export function RoomQuestionsPanel({ initial, isAdmin }: { initial: PersonQuestionsRead; isAdmin: boolean }) {
  return (
    <section id="room-questions" aria-labelledby="room-questions-h" className="scroll-mt-16 space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <h2 id="room-questions-h" className="text-sm font-semibold">
        {W.title(initial.first)}
      </h2>
      <p className="text-xs text-neutral-500">{W.line}</p>
      {initial.rows.length ? (
        <ol className="space-y-2">
          {initial.rows.map((r) => (
            <Row key={r.id} row={r} who={initial.who} isAdmin={isAdmin} />
          ))}
        </ol>
      ) : (
        <p className="text-sm text-neutral-500">{W.none}</p>
      )}
      {initial.capped ? <p className="text-xs text-neutral-500">{W.moreCapped}</p> : initial.more ? <p className="text-xs text-neutral-500">{W.more(initial.more)}</p> : null}
    </section>
  );
}
