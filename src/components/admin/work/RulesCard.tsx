"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ScrollText } from "lucide-react";
import { Button, inputClass } from "@/components/admin/connect/ui";
import { Chip } from "@/components/admin/people/Chip";
import type { RuleChangeBody } from "@/lib/work/rules/body";
import type { RuleRow, RulesView } from "@/lib/work/rules/service";
import { RULE_LIMITS } from "@/lib/work/rules/types";
import { foldedWords, RULES_COPY } from "@/lib/work/rules/words";
import { workCall, workErrorText } from "./api";
import { useFocusSwap } from "./useFocusSwap";
import { WorkDialog } from "./WorkDialog";

/** Every row the card holds, in the order the server gave them. A dropped one stays in its place, with Undo, until the page is read again. */
type Held = RuleRow & { was: "suggested" | "kept" };
const heldFrom = (view: RulesView): Held[] => [...view.suggested.map((r) => ({ ...r, was: "suggested" as const })), ...view.kept.map((r) => ({ ...r, was: "kept" as const }))];

/** A fresh read of the page over what the card holds: the server's rows, and any drop that can still be undone. */
export function heldAfterRead(held: readonly Held[], view: RulesView): Held[] {
  const read = heldFrom(view);
  return [...read, ...held.filter((h) => h.state === "dropped" && !read.some((r) => r.id === h.id))];
}

/** One changed row over what the card holds. A drop keeps its place; anything else sits where its new state puts it. */
export function heldAfterChange(held: readonly Held[], row: RuleRow): Held[] {
  return held.map((h) => (h.id === row.id ? { ...row, was: row.state === "dropped" ? h.was : row.state } : h));
}

type Change = (body: RuleChangeBody, said: string) => Promise<boolean>;

/** Change a rule's words, in place of the rule. */
function EditForm({ row, busy, onSave, onClose }: { row: RuleRow; busy: boolean; onSave: (words: string) => void; onClose: () => void }) {
  const [words, setWords] = useState(row.words);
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
      <p id={`${id}-help`} className="text-xs text-neutral-500 dark:text-neutral-400">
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
function Rule({ row, decides, onSaid }: { row: Held; decides: boolean; onSaid: (row: RuleRow, said: string) => void }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the confirm is about, and the change it sends once the person says yes.
  const [asking, setAsking] = useState<{ asks: string; words: string; body: RuleChangeBody } | null>(null);
  const focus = useFocusSwap(editing);

  const change: Change = async (body, said) => {
    setBusy(true);
    setError(null);
    const r = await workCall<{ rule: RuleRow }>(`/rules/${encodeURIComponent(row.id)}`, "POST", body);
    setBusy(false);
    if (r.ok) {
      setAsking(null);
      setEditing(false);
      onSaid(r.data.rule, said);
      return true;
    }
    const refused = r.data as { error?: string };
    if (refused.error === "rule_confirm" && (body.op === "keep" || body.op === "edit") && !body.confirm) {
      setAsking({ asks: workErrorText(r.data), words: body.op === "edit" ? body.words.trim() : row.words, body: { ...body, confirm: true } });
      return false;
    }
    setError(workErrorText(r.data));
    // Someone else changed it, or it's gone: read the page again, so the next press is about the rule as it is.
    if (refused.error === "rule_changed" || refused.error === "rule_missing") {
      setAsking(null);
      router.refresh();
    }
    return false;
  };
  const keep = () => (row.asks ? setAsking({ asks: row.asks, words: row.words, body: { op: "keep", rev: row.rev, confirm: true } }) : void change({ op: "keep", rev: row.rev }, RULES_COPY.saidKept));

  if (row.state === "dropped") {
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm text-neutral-500 dark:text-neutral-400">
        <span className="min-w-0 break-words line-through">{row.words}</span>
        <span>{RULES_COPY.dropped}</span>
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
          <EditForm row={row} busy={busy} onClose={() => setEditing(false)} onSave={(words) => void change({ op: "edit", rev: row.rev, words }, RULES_COPY.saidSaved)} />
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
                <Button disabled={busy} onClick={() => setEditing(true)}>
                  {RULES_COPY.edit}
                </Button>
              </span>
              <Button disabled={busy} onClick={() => void change({ op: "drop", rev: row.rev }, RULES_COPY.saidDropped)}>
                {RULES_COPY.drop}
              </Button>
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

/**
 * Rules for your coding agents (Work task 68, WORK_RULES_ENABLED), under How you ship on Work's Log:
 * what waits and what's kept, for everyone who sees the brand's Work. Admins and owners keep, edit
 * and drop. It opens while something waits and folds to one line otherwise, and it never folds
 * under a person's hands as they clear the last one.
 */
export function RulesCard({ view }: { view: RulesView }) {
  const [held, setHeld] = useState(() => heldFrom(view));
  const [openAtFirst] = useState(view.suggested.length > 0 || view.unread);
  const [said, setSaid] = useState("");
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => setHeld((h) => heldAfterRead(h, view)), [view]);
  const done = (row: RuleRow, words: string) => {
    setHeld((h) => heldAfterChange(h, row));
    setSaid(words);
    // The button that was pressed is gone, so focus goes to what happened, not to the page's top.
    line.current?.focus();
  };
  const of = (was: Held["was"]) => held.filter((h) => h.was === was);
  const live = (was: Held["was"]) => held.filter((h) => h.was === was && h.state === was).length;
  const list = (was: Held["was"]) => (
    <ul className="divide-y divide-neutral-100 dark:divide-neutral-900">
      {of(was).map((r) => (
        <Rule key={r.id} row={r} decides={view.decides} onSaid={done} />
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
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            {RULES_COPY.about} {live("suggested") ? RULES_COPY.optional : ""} {view.decides ? "" : RULES_COPY.member}
          </p>
          <p ref={line} role="status" tabIndex={-1} className="text-xs text-neutral-700 outline-none empty:hidden dark:text-neutral-300">
            {said}
          </p>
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
        </div>
      </details>
    </section>
  );
}
