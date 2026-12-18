"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShell } from "@/components/admin/nav/ShellProvider";
import { APPLICATIONS_HREF, applicationApi, applicationCapTableApi } from "@/lib/raise/applications/paths";
import {
  RAISE_APPLICATION_LIMITS as L,
  STARTER_QUESTIONS,
  allAnswersText,
  answerLength,
  overLimit,
  type AnswerLimit,
  type ApplicationCapTable,
  type ApplicationView,
} from "@/lib/raise/applications/types";
import { APPLICATION_WORDS as W, WARNING_WORDS, applicationMessage, limitWords, shortDay } from "@/lib/raise/applications/words";

/**
 * One application (RAISE_APPLICATIONS_ENABLED): its questions, an answer to each with who wrote it,
 * its length against the question's limit and what to check, Copy for each answer and Copy all. An
 * admin edits the name, the questions and the answers and saves them together; a save from an older
 * version is refused, so nobody undoes anyone else's. Members read and copy. With Vizzy on (`vizzy`),
 * Ask Vizzy to answer them opens the chat, and the page reads the answers again when Vizzy saves.
 * With the cap table on (`capTable`), the page asks for its figures after it opens, and after a save
 * that couldn't read them in time, once for each version and once more if that fails, as the Room
 * tab does: one closed list, From your cap table, shows them for the whole application, and a figure
 * in any answer that is one of them is not flagged. Members get them too. YouGrow never submits
 * anything.
 */

/** How long the page waits before it asks for the cap table a second time. */
export const CAP_ASK_AGAIN_MS = 2_000;

/**
 * What the page shows of the cap table above the questions: the figures read, as a closed list, and
 * its line whenever there is one, such as why a read isn't whole, even with no figure to list.
 */
export function capBlockOf(c: ApplicationCapTable["capTable"] | undefined): { figures: readonly string[]; line: string | null } | null {
  if (c?.state === "read") return c.figures.length || c.line ? { figures: c.figures, line: c.line ?? null } : null;
  if (c?.state === "unread" && c.line) return { figures: [], line: c.line };
  return null;
}

/** What the page says after a save: Saved, then, when the save couldn't read the cap table whole, what that means (capNotice). Pure. */
export const savedNote = (capNotice?: string): string => (capNotice ? `${W.saved}. ${capNotice}` : W.saved);

/** Whether the page should ask for the cap table: not read yet, or not read in time with a chance that asking again helps. */
export const needsCapAsk = (v: { capTable?: ApplicationCapTable["capTable"] }) => v.capTable?.state === "later" || (v.capTable?.state === "unread" && v.capTable.again);

/**
 * Asks for the cap table once for each version that needs it (needsCapAsk), each ask with a ticket:
 * an answer is used only while its ticket is the newest, so one for a version the page has moved on
 * from is dropped, and the newer version's own ask answers instead. Pure.
 */
export function capAsker() {
  let asked: number | null = null;
  let ticket = 0;
  return {
    /** A ticket when this version should be asked for now, else null. */
    ask(v: Pick<ApplicationView, "version" | "capTable">): number | null {
      if (!needsCapAsk(v) || asked === v.version) return null;
      asked = v.version;
      ticket += 1;
      return ticket;
    },
    /** Whether an answer for this ticket is still the one the page wants. */
    current: (t: number) => t === ticket,
    /** Try again: the version the page shows may be asked for once more. */
    forget() {
      asked = null;
    },
  };
}

/**
 * Try again after neither ask got an answer: the version the page shows is asked for once more (its
 * ask forgotten), and the line that said so goes until that answer comes. Pure but for the page's
 * own setters.
 */
export function capTryAgain(asker: { forget(): void }, page: { setLost(v: null): void; setTries(next: (n: number) => number): void }) {
  return () => {
    asker.forget();
    page.setLost(null);
    page.setTries((n) => n + 1);
  };
}

/** Neither ask got an answer, for a 500 or the network: the page says the numbers couldn't be checked, and offers to try again. */
export const CAP_LOST = "lost" as const;

/**
 * The answers' checks when neither ask for the cap table got an answer: a figure flagged as made up
 * says it couldn't be checked against the cap table, as on a save that couldn't read it. Pure.
 */
export function lostWarnings<T extends { code: string; text: string }>(warnings: readonly T[]): T[] {
  const unchecked = WARNING_WORDS.capUnchecked("");
  return warnings.map((w) => (w.code === "figures" && !w.text.endsWith(unchecked) ? { ...w, text: `${w.text}${unchecked}` } : w));
}

/**
 * The cap table for an application, asked once more after a failure, or an answer that says asking
 * again may help. The last answer, or CAP_LOST when none came, so the page never stays silent.
 */
export async function loadCapTable(id: string, get: typeof fetch = fetch, pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<ApplicationCapTable | typeof CAP_LOST> {
  let last: ApplicationCapTable | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt) await pause(CAP_ASK_AGAIN_MS);
    try {
      const res = await get(applicationCapTableApi(id), { headers: { accept: "application/json" } });
      if (!res.ok) continue;
      last = (await res.json()) as ApplicationCapTable;
      if (!needsCapAsk(last)) return last;
    } catch {
      // Asked once more, then the answers stay checked as they were, and the page says so.
    }
  }
  return last ?? CAP_LOST;
}

/** What the page says when neither ask for the cap table got an answer, with a way to ask again. */
export function CapLostLine({ onTryAgain }: { onTryAgain: () => void }) {
  return (
    <p role="status" className="text-xs text-neutral-600 dark:text-neutral-400">
      {W.capLost}{" "}
      <button type="button" className="text-blue-700 underline dark:text-blue-300" onClick={onTryAgain}>
        {W.capTryAgain}
      </button>
    </p>
  );
}

type Row = { id?: string; q: string; limit: AnswerLimit | null; answer: string };
type Draft = { name: string; questions: Row[] };

const draftOf = (v: ApplicationView): Draft => ({ name: v.name, questions: v.questions.map((q) => ({ id: q.id, q: q.q, limit: q.limit, answer: q.answer })) });
const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

export function ApplicationEditor({
  initial,
  granted,
  isAdmin,
  vizzy = false,
  capTable = false,
}: {
  initial: ApplicationView;
  granted: boolean;
  isAdmin: boolean;
  vizzy?: boolean;
  capTable?: boolean;
}) {
  const shell = useShell();
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canEdit = isAdmin && granted;
  const dirty = !same(draft, draftOf(view));

  const show = useCallback((v: ApplicationView) => {
    setView(v);
    setDraft(draftOf(v));
  }, []);

  // The cap table's figures, and each answer checked against them for the version they were checked against.
  const [cap, setCap] = useState<ApplicationCapTable | null>(null);
  // The version neither ask got an answer for, if any; Try again asks once more.
  const [lost, setLost] = useState<number | null>(null);
  const [tries, setTries] = useState(0);
  const asker = useRef(capAsker()).current;
  useEffect(() => {
    if (!capTable) return;
    const ticket = asker.ask(view);
    if (ticket === null) return;
    const version = view.version;
    void loadCapTable(view.id).then((got) => {
      // Dropped when the page has asked again since, for a newer version; else used only while the
      // page shows the version the answers were checked against (capFor).
      if (!asker.current(ticket)) return;
      if (got === CAP_LOST) setLost(version);
      else {
        setLost(null);
        setCap(got);
      }
    });
  }, [asker, capTable, view, tries]);
  const tryAgain = capTryAgain(asker, { setLost, setTries });
  const capLost = capTable && lost === view.version && needsCapAsk(view);
  const capFor = (id: string | undefined) => (id && cap && cap.version === view.version ? cap.questions.find((q) => q.id === id) : undefined);
  // The figures don't depend on the version: a save that read the cap table brings its own.
  const capShown = needsCapAsk(view) && cap ? cap.capTable : view.capTable;
  const capBlock = capBlockOf(capShown);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(applicationApi(initial.id), { headers: { accept: "application/json" } });
      if (!res.ok) return;
      const data = (await res.json()) as { application?: ApplicationView };
      if (data.application) show(data.application);
    } catch {
      // The next save or reload shows it.
    }
  }, [initial.id, show]);

  // Vizzy saved answers in the chat: read them again, unless the person has changes not yet saved.
  const subscribe = shell?.onCanvasSaved ?? null;
  useEffect(() => {
    if (!subscribe || !vizzy) return;
    return subscribe((card) => {
      if (card.kind !== "raise_application" || card.id !== initial.id) return;
      if (dirty) setNote(W.vizzySavedWhileEditing);
      else void reload();
    });
  }, [subscribe, vizzy, reload, dirty, initial.id]);

  async function save(extra: { paste?: string } = {}) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch(applicationApi(view.id), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ baseVersion: view.version, name: draft.name, questions: draft.questions, ...(extra.paste ? { paste: extra.paste } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as { application?: ApplicationView; error?: string; capNotice?: string };
      if (res.ok && data.application) {
        show(data.application);
        setPaste("");
        setNote(savedNote(data.capNotice));
      } else setError(applicationMessage(data.error));
    } catch {
      setError(applicationMessage("network"));
    }
    setBusy(false);
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(applicationApi(view.id), { method: "DELETE" });
      if (res.ok) {
        router.push(APPLICATIONS_HREF);
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(applicationMessage(data.error));
    } catch {
      setError(applicationMessage("network"));
    }
    setBusy(false);
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((k) => (k === key ? null : k)), 2000);
    } catch {
      setCopied(null);
    }
  }

  const setRow = (i: number, row: Partial<Row>) => setDraft((d) => ({ ...d, questions: d.questions.map((r, j) => (j === i ? { ...r, ...row } : r)) }));
  const removeRow = (i: number) => setDraft((d) => ({ ...d, questions: d.questions.filter((_, j) => j !== i) }));
  const saved = new Map(view.questions.map((q) => [q.id, q]));

  return (
    <section aria-labelledby="application-h" className="max-w-4xl space-y-5">
      <Link href={APPLICATIONS_HREF} className="text-sm text-blue-700 hover:underline dark:text-blue-300">
        {W.back}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {canEdit ? (
          <label className="min-w-[240px] flex-1">
            <span className="sr-only">{W.nameLabel}</span>
            <input
              id="application-h"
              className="w-full rounded-md border border-transparent px-1 text-xl font-semibold hover:border-neutral-300 focus:border-neutral-300 dark:bg-transparent dark:hover:border-neutral-700"
              maxLength={L.name}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
        ) : (
          <h1 id="application-h" className="text-xl font-semibold">
            {view.name}
          </h1>
        )}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {vizzy && canEdit && shell && view.questions.length ? (
            <button type="button" className="rounded-md border border-violet-300 px-3 py-1 text-violet-800 dark:border-violet-700 dark:text-violet-300" onClick={() => shell.ask(W.askPrompt(view.name))}>
              {W.ask}
            </button>
          ) : null}
          {view.answered ? (
            <button type="button" className="inline-grid rounded-md border border-neutral-300 px-3 py-1 dark:border-neutral-700" onClick={() => void copy(allAnswersText(view.questions), "all")}>
              {/* Both labels share one cell, the one not shown hidden, so the button keeps its width when it says Copied. */}
              <span className={`col-start-1 row-start-1 ${copied === "all" ? "invisible" : ""}`}>{W.copyAll}</span>
              <span className={`col-start-1 row-start-1 ${copied === "all" ? "" : "invisible"}`}>{W.copied}</span>
            </button>
          ) : null}
        </div>
      </div>
      <p className="text-xs text-neutral-500">{W.neverSubmits}</p>

      {!draft.questions.length && canEdit ? (
        <div className="space-y-2 rounded-md border border-dashed border-neutral-300 p-4 text-sm dark:border-neutral-700">
          <p className="font-medium">{W.starterTitle}</p>
          <p className="text-neutral-600 dark:text-neutral-400">{W.starterLead}</p>
          <ol className="list-decimal pl-5 text-neutral-700 dark:text-neutral-300">
            {STARTER_QUESTIONS.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ol>
          <button type="button" className="rounded-md border border-neutral-300 px-3 py-1 disabled:opacity-50 dark:border-neutral-700" disabled={busy} onClick={() => void save({ paste: STARTER_QUESTIONS.join("\n") })}>
            {W.useStarter}
          </button>
        </div>
      ) : null}

      {capBlock?.figures.length ? (
        <details className="rounded-md border border-neutral-200 p-3 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
          <summary className="cursor-pointer">{W.capTable}</summary>
          <ul className="mt-1 space-y-0.5">
            {capBlock.figures.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          {capBlock.line ? <p className="mt-1">{capBlock.line}</p> : null}
        </details>
      ) : capBlock?.line ? (
        <p className="text-xs text-neutral-600 dark:text-neutral-400">{capBlock.line}</p>
      ) : null}
      {capLost ? <CapLostLine onTryAgain={tryAgain} /> : null}

      <ol className="space-y-4">
        {draft.questions.map((row, i) => {
          const savedRow = row.id ? saved.get(row.id) : undefined;
          const capRow = capFor(row.id);
          const checked = savedRow && capRow ? { ...savedRow, warnings: capRow.warnings } : savedRow;
          const kept = checked && capLost ? { ...checked, warnings: lostWarnings(checked.warnings) } : checked;
          const unchanged = !!kept && kept.answer === row.answer;
          const length = answerLength(row.answer, row.limit?.unit ?? "chars");
          const over = overLimit(row.answer, row.limit ?? undefined);
          return (
            <li key={row.id ?? `new-${i}`} className="rounded-md border border-neutral-200 p-4 text-sm dark:border-neutral-800">
              <div className="flex items-start gap-2">
                <span className="mt-1 text-neutral-500">{i + 1}.</span>
                {canEdit ? (
                  <label className="flex-1">
                    <span className="sr-only">{W.question}</span>
                    <input
                      className="w-full rounded-md border border-transparent px-1 py-0.5 font-medium hover:border-neutral-300 focus:border-neutral-300 dark:bg-transparent dark:hover:border-neutral-700"
                      maxLength={L.question}
                      value={row.q}
                      onChange={(e) => setRow(i, { q: e.target.value })}
                    />
                  </label>
                ) : (
                  <p className="flex-1 font-medium">{row.q}</p>
                )}
                {row.limit ? <span className="mt-1 whitespace-nowrap text-xs text-neutral-500">{limitWords(row.limit)}</span> : null}
                {kept?.by && unchanged ? (
                  <span className={`mt-1 whitespace-nowrap text-xs ${kept.by === "Vizzy" ? "text-violet-700 dark:text-violet-300" : "text-neutral-500"}`}>
                    {W.answeredBy(kept.by, shortDay(kept.at))}
                  </span>
                ) : null}
              </div>
              {canEdit ? (
                <label className="mt-2 block">
                  <span className="sr-only">{W.answer}</span>
                  <textarea
                    className="h-28 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950"
                    maxLength={L.answer}
                    placeholder={W.answerPlaceholder}
                    value={row.answer}
                    onChange={(e) => setRow(i, { answer: e.target.value })}
                  />
                </label>
              ) : row.answer ? (
                <p className="mt-2 whitespace-pre-wrap text-neutral-800 dark:text-neutral-200">{row.answer}</p>
              ) : null}
              <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
                <span className={over ? "font-medium text-red-700 dark:text-red-400" : "text-neutral-500"}>{W.length(length, row.limit)}</span>
                {row.answer.trim() ? (
                  <button type="button" className="text-blue-700 underline dark:text-blue-300" onClick={() => void copy(row.answer.trim(), row.id ?? `new-${i}`)}>
                    {copied === (row.id ?? `new-${i}`) ? W.copied : W.copy}
                  </button>
                ) : null}
                {canEdit ? (
                  <button type="button" className="ml-auto text-neutral-600 underline dark:text-neutral-400" onClick={() => removeRow(i)}>
                    {W.removeQuestion}
                  </button>
                ) : null}
              </div>
              {kept && unchanged && kept.warnings.length ? (
                <ul className="mt-2 space-y-1 text-xs text-amber-800 dark:text-amber-300">
                  {kept.warnings.map((w) => (
                    <li key={w.code}>⚠ {w.text}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>

      {canEdit ? (
        <div className="space-y-2 text-sm">
          <label className="block">
            <span className="text-xs text-neutral-500">{W.addQuestions}</span>
            <textarea
              className="mt-1 h-20 w-full rounded-md border border-neutral-300 px-2 py-1 font-mono text-xs dark:border-neutral-700 dark:bg-neutral-950"
              maxLength={L.paste}
              placeholder={W.pasteHint}
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="rounded-md bg-blue-600 px-3 py-1 font-medium text-white disabled:opacity-50" disabled={busy || (!dirty && !paste.trim())} onClick={() => void save({ paste })}>
              {W.save}
            </button>
            {confirmDelete ? (
              <span className="ml-auto flex items-center gap-2">
                <span>{W.deleteConfirm}</span>
                <button type="button" className="rounded-md bg-red-700 px-3 py-1 font-medium text-white disabled:opacity-50" disabled={busy} onClick={() => void remove()}>
                  {W.deleteYes}
                </button>
                <button type="button" className="rounded-md border border-neutral-300 px-3 py-1 dark:border-neutral-700" onClick={() => setConfirmDelete(false)}>
                  {W.cancel}
                </button>
              </span>
            ) : (
              <button type="button" className="ml-auto text-red-700 underline dark:text-red-400" onClick={() => setConfirmDelete(true)}>
                {W.deleteApplication}
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="text-xs text-neutral-500">{granted ? W.memberNote : W.notIncluded}</p>
      )}

      {note ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{note}</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
