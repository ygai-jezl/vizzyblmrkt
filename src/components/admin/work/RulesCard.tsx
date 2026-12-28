"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal, Pause, Play, ScrollText } from "lucide-react";
import { Button, inputClass } from "@/components/admin/connect/ui";
import { MENU, MENU_ITEM, useMenu } from "@/components/admin/learned/useMenu";
import { Chip } from "@/components/admin/people/Chip";
import type { RuleChangeBody, RulesLearningBody } from "@/lib/work/rules/body";
import type { RuleRow, RulesView } from "@/lib/work/rules/service";
import { RULE_LIMITS } from "@/lib/work/rules/types";
import { foldedWords, RULES_COPY, toRepoHref, typedAgain } from "@/lib/work/rules/words";
import { workCall, workErrorText } from "./api";
import { useFocusSwap } from "./useFocusSwap";
import { WorkDialog } from "./WorkDialog";

/** Every row the card holds, in the order the server gave them. One that is dropped, or in the repo now, stays in its place, with Undo, until the page is read again. */
type Held = RuleRow & { was: "suggested" | "kept" };
const heldFrom = (view: RulesView): Held[] => [...view.suggested.map((r) => ({ ...r, was: "suggested" as const })), ...view.kept.map((r) => ({ ...r, was: "kept" as const }))];

const hasLeft = (r: RuleRow): boolean => r.state === "dropped" || r.state === "in_repo";

/** A fresh read of the page over what the card holds: the server's rows, and any that left and can still be put back. */
export function heldAfterRead(held: readonly Held[], view: RulesView): Held[] {
  const read = heldFrom(view);
  return [...read, ...held.filter((h) => hasLeft(h) && !read.some((r) => r.id === h.id))];
}

/** One changed row over what the card holds. One that left keeps its place; anything else sits where its new state puts it. */
export function heldAfterChange(held: readonly Held[], row: RuleRow): Held[] {
  return held.map((h) => (h.id === row.id ? { ...row, was: row.state === "suggested" || row.state === "kept" ? row.state : h.was } : h));
}

/** What the card says after a change. `take`: the button that was pressed is gone, so focus goes to these words. */
interface Note {
  text: string;
  alert: boolean;
  take: boolean;
}

/** Change a rule's words, in place of the rule. `typed`: the words a save lost to someone else's change, offered back beside the rule as it is now. */
function EditForm({ row, typed, busy, onSave, onClose }: { row: RuleRow; typed: string | null; busy: boolean; onSave: (words: string) => void; onClose: () => void }) {
  const [words, setWords] = useState(typed ?? row.words);
  const id = `wk-rule-${row.id}`;
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(words);
      }}
    >
      <label htmlFor={id} className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
        {RULES_COPY.editLabel}
      </label>
      <textarea id={id} rows={2} maxLength={RULE_LIMITS.chars} aria-describedby={`${id}-help`} className={inputClass} value={words} onChange={(e) => setWords(e.target.value.replace(/\s*\n\s*/g, " "))} />
      <p id={`${id}-help`} className="break-words text-xs text-neutral-500 dark:text-neutral-400">
        {typed !== null && typed !== row.words ? `${typedAgain(row.words)} ` : ""}
        {RULES_COPY.editHelp}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" tone="primary" disabled={busy || !words.trim()}>
          {RULES_COPY.save}
        </Button>
        <Button onClick={onClose}>{RULES_COPY.cancel}</Button>
      </div>
    </form>
  );
}

/** One rule: its words, where it came from, and for those who may, what they can do with it. */
function Rule({ row, decides, learns, typed, onTyped, onSaid, onStale }: { row: Held; decides: boolean; learns: boolean; typed: string | null; onTyped: (words: string | null) => void; onSaid: (row: RuleRow, note: Note) => void; onStale: (note: Note) => void }) {
  // The rule as it was when its form opened, which is what a save is about: a page read again meanwhile never moves it on.
  const [editing, setEditing] = useState<RuleRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the confirm is about, and the change it sends once the person says yes.
  const [asking, setAsking] = useState<{ asks: string; words: string; body: RuleChangeBody } | null>(null);
  const focus = useFocusSwap(editing !== null);

  const change = async (body: RuleChangeBody, said: string): Promise<void> => {
    setBusy(true);
    setError(null);
    const r = await workCall<{ rule: RuleRow }>(`/rules/${encodeURIComponent(row.id)}`, "POST", body);
    setBusy(false);
    if (r.ok) {
      setAsking(null);
      setEditing(null);
      // An edit goes back to its own Edit button; every other change takes the pressed button away.
      onSaid(r.data.rule, { text: said, alert: false, take: body.op !== "edit" });
      return;
    }
    const refused = r.data as { error?: string };
    if (refused.error === "rule_confirm" && (body.op === "keep" || body.op === "edit") && !body.confirm) {
      setAsking({ asks: workErrorText(r.data), words: body.op === "edit" ? body.words.trim() : row.words, body: { ...body, confirm: true } });
      return;
    }
    // Someone else changed it, or it's gone: said by the card, since this row may leave with the next read.
    if (refused.error === "rule_changed" || refused.error === "rule_missing") {
      setAsking(null);
      setEditing(null);
      if (body.op === "edit") onTyped(body.words);
      onStale({ text: workErrorText(r.data), alert: true, take: true });
      return;
    }
    setError(workErrorText(r.data));
  };
  const keep = () => (row.asks ? setAsking({ asks: row.asks, words: row.words, body: { op: "keep", rev: row.rev, confirm: true } }) : void change({ op: "keep", rev: row.rev }, RULES_COPY.saidKept));

  if (hasLeft(row)) {
    const dropped = row.state === "dropped";
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm text-neutral-500 dark:text-neutral-400">
        <span className={`min-w-0 break-words ${dropped ? "line-through" : ""}`}>{row.words}</span>
        <span>{dropped ? RULES_COPY.dropped : RULES_COPY.movedToRepo}</span>
        <Button disabled={busy} onClick={() => void change({ op: "undo", rev: row.rev }, RULES_COPY.saidUndone)}>
          {RULES_COPY.undo}
        </Button>
        {error ? <ErrorLine text={error} /> : null}
      </li>
    );
  }
  return (
    <li className="space-y-1.5 py-2.5 text-sm">
      {editing ? (
        <div ref={focus.form}>
          <EditForm row={editing} typed={typed} busy={busy} onClose={() => (setEditing(null), onTyped(null))} onSave={(words) => void change({ op: "edit", rev: editing.rev, words }, RULES_COPY.saidSaved)} />
        </div>
      ) : (
        <>
          <p className="break-words">
            {row.words} {row.asks ? <Chip tone="amber">{RULES_COPY.acts}</Chip> : null}
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">{row.about}</p>
          {decides ? (
            <div className="flex flex-wrap gap-2 pt-0.5">
              {row.state === "suggested" ? (
                <Button tone={row.asks ? "secondary" : "primary"} disabled={busy} onClick={keep}>
                  {row.asks ? RULES_COPY.keepAsk : RULES_COPY.keep}
                </Button>
              ) : null}
              <span ref={focus.opener}>
                <Button disabled={busy} onClick={() => setEditing(row)}>
                  {RULES_COPY.edit}
                </Button>
              </span>
              <Button disabled={busy} onClick={() => void change({ op: "drop", rev: row.rev }, RULES_COPY.saidDropped)}>
                {RULES_COPY.drop}
              </Button>
              {learns && row.state === "kept" ? (
                <Button disabled={busy} onClick={() => void change({ op: "in_repo", rev: row.rev }, RULES_COPY.saidInRepo)}>
                  {RULES_COPY.inRepo}
                </Button>
              ) : null}
              {row.toRepo ? (
                <Link href={toRepoHref(row.id)} className="inline-flex items-center px-1 text-sm font-medium underline underline-offset-4">
                  {RULES_COPY.toRepo}
                </Link>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      {error && !asking ? <ErrorLine text={error} /> : null}
      <WorkDialog
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={RULES_COPY.confirmTitle}
        about={asking?.asks ?? ""}
        footer={
          <>
            <Button onClick={() => setAsking(null)}>{RULES_COPY.cancel}</Button>
            <Button tone="primary" disabled={busy} onClick={() => (asking ? void change(asking.body, asking.body.op === "edit" ? RULES_COPY.saidSaved : RULES_COPY.saidKept) : undefined)}>
              {RULES_COPY.confirmKeep}
            </Button>
          </>
        }
      >
        <blockquote className="break-words border-l-2 border-neutral-300 pl-3 dark:border-neutral-700">{asking?.words}</blockquote>
        <p className="text-neutral-600 dark:text-neutral-400">{RULES_COPY.limitsStay}</p>
        {error ? <ErrorLine text={error} /> : null}
      </WorkDialog>
    </li>
  );
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p role="alert" className="w-full text-xs text-red-700 dark:text-red-400">
      {text}
    </p>
  );
}

/** Pause or resume learning rules from recorded chats: the ⋯ menu, for admins and owners. */
function LearningMenu({ paused, busy, onChoose }: { paused: boolean; busy: boolean; onChoose: (op: RulesLearningBody["op"]) => void }) {
  const menu = useMenu();
  const Icon = paused ? Play : Pause;
  return (
    <div ref={menu.ref} className="relative -mt-1 shrink-0">
      <button type="button" aria-label={RULES_COPY.menu} aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} className="rounded-md p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-900">
        <MoreHorizontal size={16} aria-hidden />
      </button>
      {menu.open ? (
        <div role="menu" aria-label={RULES_COPY.menu} className={MENU}>
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={() => {
              menu.close();
              onChoose(paused ? "resume" : "pause");
            }}
            className={`${MENU_ITEM} flex items-center gap-2`}
          >
            <Icon size={14} aria-hidden /> {paused ? RULES_COPY.resume : RULES_COPY.pause}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Rules for your coding agents (Work task 68, WORK_RULES_ENABLED), under How you ship on Work's Log:
 * what waits and what's kept, for everyone who sees the brand's Work. Admins and owners keep, edit
 * and drop. It opens while something waits and folds to one line otherwise, and it never folds
 * under a person's hands as they clear the last one. While rules are learned from recorded chats
 * too (WORK_SESSION_LEARNING_ENABLED), it says what the newest read came to, and has Pause.
 */
export function RulesCard({ view }: { view: RulesView }) {
  const [held, setHeld] = useState(() => heldFrom(view));
  const [openAtFirst] = useState(view.suggested.length > 0 || view.unread);
  const [note, setNote] = useState<Note | null>(null);
  // Words a save lost to someone else's change, by rule, until that rule is changed here or its form is cancelled.
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const line = useRef<HTMLParagraphElement>(null);
  const router = useRouter();
  useEffect(() => setHeld((h) => heldAfterRead(h, view)), [view]);
  useEffect(() => {
    if (!note?.take) return;
    // After the dialog has let go of the keyboard, which it does a moment after it closes. A problem scrolls into view; a plain "Kept." never moves the page.
    const t = setTimeout(() => line.current?.focus({ preventScroll: !note.alert }), 0);
    return () => clearTimeout(t);
  }, [note]);
  const keepTyped = (id: string, words: string | null) => setTyped(({ [id]: _was, ...rest }) => (words === null ? rest : { ...rest, [id]: words }));
  const done = (row: RuleRow, said: Note) => {
    setHeld((h) => heldAfterChange(h, row));
    keepTyped(row.id, null);
    setNote(said);
  };
  // Read the page again, so the next press is about the rule as it is now.
  const stale = (said: Note) => {
    setNote(said);
    router.refresh();
  };
  const learned = view.learned;
  const setLearning = async (op: RulesLearningBody["op"]) => {
    setBusy(true);
    const r = await workCall<{ paused: boolean }>("/rules/learning", "POST", { op });
    setBusy(false);
    if (!r.ok) return setNote({ text: workErrorText(r.data), alert: true, take: true });
    setNote({ text: r.data.paused ? RULES_COPY.saidPaused : RULES_COPY.saidResumed, alert: false, take: true });
    router.refresh();
  };
  const of = (was: Held["was"]) => held.filter((h) => h.was === was);
  const live = (was: Held["was"]) => held.filter((h) => h.was === was && h.state === was).length;
  const list = (was: Held["was"]) => (
    <ul className="divide-y divide-neutral-100 dark:divide-neutral-900">
      {of(was).map((r) => (
        <Rule key={r.id} row={r} decides={view.decides} learns={learned !== null} typed={typed[r.id] ?? null} onTyped={(words) => keepTyped(r.id, words)} onSaid={done} onStale={stale} />
      ))}
    </ul>
  );
  return (
    <section id="rules" aria-labelledby="wk-rules-h" className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <details open={openAtFirst}>
        <summary className="cursor-pointer text-sm">
          <span aria-hidden className="mr-2 inline-grid h-7 w-7 place-items-center rounded-full bg-neutral-100 align-middle text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
            <ScrollText size={14} />
          </span>
          <h2 id="wk-rules-h" className="inline font-semibold">
            {RULES_COPY.title}
          </h2>
          {view.unread ? null : <span className="text-neutral-500 dark:text-neutral-400"> · {foldedWords(live("suggested"), live("kept"))}</span>}
        </summary>
        <div className="mt-3 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {learned ? `${RULES_COPY.learned} ` : ""}
              {RULES_COPY.about} {live("suggested") ? RULES_COPY.optional : ""} {view.decides ? "" : RULES_COPY.member}
            </p>
            {learned && view.decides ? <LearningMenu paused={learned.paused} busy={busy} onChoose={(op) => void setLearning(op)} /> : null}
          </div>
          <p ref={line} role="status" tabIndex={-1} className={note ? `text-xs outline-none ${note.alert ? "text-red-700 dark:text-red-400" : "text-neutral-700 dark:text-neutral-300"}` : "sr-only"}>
            {note?.text}
          </p>
          {learned?.paused ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm dark:border-neutral-800 dark:bg-neutral-900">
              <span>{RULES_COPY.paused}</span>
              {view.decides ? (
                <Button disabled={busy} onClick={() => void setLearning("resume")}>
                  {RULES_COPY.resumeShort}
                </Button>
              ) : null}
            </div>
          ) : null}
          {view.unread ? (
            <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">
              {RULES_COPY.unread}
            </p>
          ) : held.length === 0 ? (
            <p className="text-sm text-neutral-600 dark:text-neutral-400">{RULES_COPY.start}</p>
          ) : (
            <>
              {of("suggested").length ? (
                <div>
                  <h3 className="text-xs font-semibold">
                    {RULES_COPY.suggested}, {live("suggested")}
                  </h3>
                  {list("suggested")}
                </div>
              ) : null}
              {of("kept").length ? (
                <div>
                  <h3 className="text-xs font-semibold">
                    {RULES_COPY.kept}, {live("kept")}
                  </h3>
                  {list("kept")}
                </div>
              ) : null}
            </>
          )}
          {learned ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{learned.read}</p> : null}
        </div>
      </details>
    </section>
  );
}
