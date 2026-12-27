"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Bot, Clock, EyeOff, FileText, KeyRound, Lightbulb, Play, Repeat2, Sparkles } from "lucide-react";
import { Chip } from "@/components/admin/people/Chip";
import { workCall, workErrorText } from "@/components/admin/work/api";
import { ApproveWhy, approveWhyBody, NO_APPROVE_WHY, type ApproveWhyValue } from "@/components/admin/work/ApproveWhy";
import { PlanText } from "@/components/admin/work/PlanView";
import { useFocusSwap } from "@/components/admin/work/useFocusSwap";
import type { ReviewItem } from "@/lib/review/summary";
import { reviewAnchor } from "@/lib/review/ids";
import {
  agentFromWords,
  agentSuggestsKind,
  checkDoneLine,
  draftChosenLine,
  draftDismissedLine,
  planChosenLine,
  READ_LABEL,
  READ_ORDER,
  startedLine,
  WORK_REVIEW_COPY as C,
  type CheckTap,
  type WorkReviewPayload,
} from "@/lib/work/reviewCards";
import { CHAT_CHOICE_COPY } from "@/lib/work/draft";
import { addedToWorkLine, alreadyAddedLine, DECLINE_WHY_CHOICES, dismissedLine, retroDismissedLine } from "@/lib/work/suggestion";
import { fromRetroWords, RETRO_CARD_COPY, RETRO_INTENT_LABEL, retroAddedLine } from "@/lib/loops/retro/words";
import type { DeclineWhy } from "@/lib/types/agentAction";
import { WORK_LIMITS, type DecisionOptionId, type WorkRead, type WorkStatus } from "@/lib/work/types";

/**
 * Review's Work rows (WORK_ENABLED), modelled on SignalActions: Checks due today, Ready to start
 * and Tasks Vizzy suggests. Members see them and act on them too (plan decision 7). Each row keeps
 * its own busy state and, once sent, a done line in its place; the sidebar's count catches up on
 * its next poll, since every route forgets the brand's cached count.
 *
 * With Work keys on (WORK_KEYS_ENABLED), From your coding agents: a plan ask with Approve, Change
 * it and Not now through the decisions route (a long one has Read the plan in place of Approve),
 * a drafted decision with its options and Dismiss, a coding agent's suggestion with the same
 * buttons as Vizzy's, and a key about to expire with Open Work keys. A coding agent's words are
 * shown as written, never as instructions.
 *
 * With the weekly retro on (LOOPS_RETRO_ENABLED), From the weekly retro, for the people who run the
 * copy only: each card's intent, brand and week, its description, the retro's evidence, How we'll
 * know, who sees it once added, and Add to Work, Edit then add and Dismiss with a reason, through
 * the same suggestion route as Vizzy's.
 */

const GHOST = "rounded-md px-3 py-1.5 text-sm text-shell-muted hover:bg-shell-hover hover:text-shell-ink disabled:opacity-50";
const ACT = "shrink-0 rounded-md border border-shell-line px-3 py-1.5 text-sm font-medium hover:bg-shell-hover disabled:opacity-50";
const PRIMARY = "shrink-0 rounded-md bg-shell-ink px-3 py-1.5 text-sm font-medium text-shell-side hover:opacity-90 disabled:opacity-50";
const TAP = "rounded-md border border-shell-line px-2.5 py-1 text-xs font-medium hover:bg-shell-hover disabled:opacity-50";
const ROW = "flex items-start gap-3 rounded-lg border border-shell-line bg-shell-card px-4 py-3";
const ICON = "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-shell-hover text-shell-muted";

type Of<K extends WorkReviewPayload["kind"]> = ReviewItem & { work: Extract<WorkReviewPayload, { kind: K }> };

function DoneLine({ children }: { children: ReactNode }) {
  return (
    <li role="status" className="px-4 py-1 text-xs text-shell-muted">
      {children}
    </li>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-xs text-red-600 dark:text-red-400">
      {error}
    </p>
  ) : null;
}

// --- Checks due today --------------------------------------------------------------------------

/** What each check button says and whether it waits, while one is being sent (its key). */
export function checkCardButtons(measure: boolean, busy: string | null): Array<{ key: string; label: string; disabled: boolean }> {
  if (measure) return READ_ORDER.map((r) => ({ key: r, label: busy === r ? C.saving : READ_LABEL[r], disabled: busy !== null }));
  return [
    { key: "checked", label: busy === "checked" ? C.saving : C.done, disabled: busy !== null },
    { key: "look_again", label: busy === "look_again" ? C.saving : C.tomorrow, disabled: busy !== null },
  ];
}

const tapOf = (key: string): CheckTap => (key === "checked" ? { action: "checked" } : key === "look_again" ? { action: "look_again" } : { action: "read", read: key as WorkRead });

export function WorkCheckRow({ item }: { item: Of<"check"> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  async function send(key: string) {
    const tap = tapOf(key);
    setBusy(key);
    setError(null);
    const r = await workCall<{ notice: string | null }>("/checks", "POST", { ref: item.work.ref, ...tap, via: "review_check", ...(item.work.setAt ? { setAt: item.work.setAt } : {}) });
    setBusy(null);
    if (!r.ok) return setError(workErrorText(r.data));
    setDone(checkDoneLine(item.work.ref, tap, r.data.notice ?? null));
  }
  if (done) return <DoneLine>{done}</DoneLine>;
  return <WorkCheckRowView item={item} busy={busy} error={error} onTap={(k) => void send(k)} />;
}

export function WorkCheckRowView({ item, busy, error, onTap }: { item: Of<"check">; busy: string | null; error: string | null; onTap: (key: string) => void }) {
  const buttons = checkCardButtons(item.work.measure, busy);
  const readsId = `wk-rd-${item.work.ref}`;
  return (
    <li className={ROW}>
      <span className={ICON} aria-hidden>
        <Clock size={14} />
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium">{item.title}</p>
        <p className="text-xs text-shell-muted text-pretty">{item.detail}</p>
        {item.work.measure ? (
          <div role="group" aria-labelledby={readsId} className="flex flex-wrap items-center gap-1.5">
            <span id={readsId} className="text-xs font-medium">
              {C.yourRead}
            </span>
            {buttons.map((b) => (
              <button key={b.key} type="button" disabled={b.disabled} onClick={() => onTap(b.key)} className={TAP}>
                {b.label}
              </button>
            ))}
          </div>
        ) : null}
        <ErrorLine error={error} />
      </div>
      <span className="flex shrink-0 items-center gap-1">
        {!item.work.measure
          ? buttons.map((b) => (
              <button key={b.key} type="button" disabled={b.disabled} onClick={() => onTap(b.key)} className={GHOST}>
                {b.label}
              </button>
            ))
          : null}
        <Link href={item.href} className={ACT}>
          {C.open}
        </Link>
      </span>
    </li>
  );
}

// --- Ready to start ----------------------------------------------------------------------------

export function WorkReadyRow({ item }: { item: Of<"ready"> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  async function start() {
    setBusy(true);
    setError(null);
    // The pick is a change row with the tool review_ready, and the numbers of the tasks it was listed
    // with, so a later learner can read which was started over which.
    const r = await workCall(`/tasks/${item.work.ref}`, "PATCH", { status: "in_progress", via: "review_ready", ...(item.work.shown ? { shown: item.work.shown } : {}) });
    setBusy(false);
    if (!r.ok) return setError(workErrorText(r.data));
    setDone(true);
  }
  if (done) return <DoneLine>{startedLine(item.work.ref, item.work.title)}</DoneLine>;
  return <WorkReadyRowView item={item} busy={busy} error={error} onStart={() => void start()} />;
}

export function WorkReadyRowView({ item, busy, error, onStart }: { item: Of<"ready">; busy: boolean; error: string | null; onStart: () => void }) {
  return (
    <li className={ROW}>
      <span className={ICON} aria-hidden>
        <Play size={14} />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{item.title}</p>
        <p className="text-xs text-shell-muted text-pretty">{item.detail}</p>
        <ErrorLine error={error} />
      </div>
      <span className="flex shrink-0 items-center gap-1.5">
        <button type="button" disabled={busy} onClick={onStart} className={ACT}>
          {busy ? C.starting : C.start}
        </button>
        <Link href={item.href} className={GHOST}>
          {C.open}
        </Link>
      </span>
    </li>
  );
}

// --- Tasks Vizzy suggests ----------------------------------------------------------------------

export type SuggestionBusy = "add" | "dismiss" | null;

/** What Add to Work and Dismiss say, and whether they wait: while one is sent, the other keeps its words. */
export function suggestionButtons(busy: SuggestionBusy): { add: { label: string; disabled: boolean }; dismiss: { label: string; disabled: boolean } } {
  return {
    add: { label: busy === "add" ? C.adding : C.addToWork, disabled: busy !== null },
    dismiss: { label: busy === "dismiss" ? C.dismissing : C.dismiss, disabled: busy !== null },
  };
}

type SuggestionDone =
  | { kind: "added"; ref: number; title: string; status: WorkStatus }
  /** Added already, on the add page or by someone else: the task it became, named by the server. */
  | { kind: "already"; ref: number; title: string }
  | { kind: "dismissed"; line: string };

/** The task a refusal says the suggestion became, if any. */
function becameOf(data: unknown): { ref: number; title: string } | null {
  const t = (data as { task?: { ref?: unknown; title?: unknown } } | null)?.task;
  return t && typeof t.ref === "number" && typeof t.title === "string" ? { ref: t.ref, title: t.title } : null;
}

export function WorkSuggestionRow({ item }: { item: Of<"suggestion"> }) {
  const [busy, setBusy] = useState<SuggestionBusy>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<SuggestionDone | null>(null);
  const path = `/suggestions/${encodeURIComponent(item.work.actionId)}`;

  async function add() {
    setBusy("add");
    setError(null);
    const r = await workCall<{ task: { task: { ref: number; title: string; status: WorkStatus } } }>(path, "POST", { decision: "add", rev: item.work.rev });
    setBusy(null);
    if (!r.ok) {
      const became = becameOf(r.data);
      return became ? setDone({ kind: "already", ...became }) : setError(workErrorText(r.data));
    }
    const t = r.data.task.task;
    setDone({ kind: "added", ref: t.ref, title: t.title, status: t.status });
  }
  async function dismiss(why: DeclineWhy | null) {
    setBusy("dismiss");
    setError(null);
    const r = await workCall<{ line: string }>(path, "POST", { decision: "dismiss", rev: item.work.rev, ...(why ? { why } : {}) });
    setBusy(null);
    if (!r.ok) {
      const became = becameOf(r.data);
      return became ? setDone({ kind: "already", ...became }) : setError(workErrorText(r.data));
    }
    setDone({ kind: "dismissed", line: r.data.line ?? dismissedLine(item.work.title, why) });
  }

  if (done?.kind === "added") {
    return (
      <DoneLine>
        {addedToWorkLine(done.ref, done.title, done.status)}{" "}
        <Link href={`/admin/work/${done.ref}`} className="font-medium text-shell-ink underline underline-offset-4">
          {C.openIt}
        </Link>
      </DoneLine>
    );
  }
  if (done?.kind === "already") {
    // Decided elsewhere: the row names and links the task the suggestion became.
    return (
      <DoneLine>
        {alreadyAddedLine(done.ref, done.title)}{" "}
        <Link href={`/admin/work/${done.ref}`} className="font-medium text-shell-ink underline underline-offset-4">
          {C.openIt}
        </Link>
      </DoneLine>
    );
  }
  if (done?.kind === "dismissed") return <DoneLine>{done.line}</DoneLine>;
  return (
    <WorkSuggestionRowView
      item={item}
      busy={busy}
      asking={asking}
      error={error}
      onAdd={() => void add()}
      onDismiss={() => setAsking(true)}
      onWhy={(why) => void dismiss(why)}
      onCancel={() => setAsking(false)}
    />
  );
}

export function WorkSuggestionRowView({
  item,
  busy,
  asking,
  error,
  onAdd,
  onDismiss,
  onWhy,
  onCancel,
}: {
  item: Of<"suggestion">;
  busy: SuggestionBusy;
  asking: boolean;
  error: string | null;
  onAdd: () => void;
  onDismiss: () => void;
  onWhy: (why: DeclineWhy | null) => void;
  onCancel: () => void;
}) {
  const s = item.work;
  const buttons = suggestionButtons(busy);
  const whyId = `wk-why-${s.actionId}`;
  // Dismiss opens its reasons in place of the buttons: focus moves to the first reason, and back to Dismiss on Cancel.
  const focus = useFocusSwap(asking);
  return (
    // Work's Log links to the suggestion's row here by this anchor (src/lib/review/ids.ts).
    <li id={reviewAnchor(item.id)} className={`${ROW} scroll-mt-16 target:ring-2 target:ring-sky-400`}>
      <span className={ICON} aria-hidden>
        <Sparkles size={14} />
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium">{s.title}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-shell-muted">
          {s.stage ? (
            <span className="inline-flex items-center gap-1 rounded border border-shell-line px-1.5 py-0.5">
              <span className="tabular-nums" aria-hidden>
                {s.stage.n}
              </span>
              {s.stage.label}
            </span>
          ) : null}
          {s.brand ? <span>{s.brand}</span> : null}
          {s.ideas.map((idea) => (
            <span key={idea} className="inline-flex items-center gap-1">
              <Lightbulb size={12} aria-hidden />
              {idea}
            </span>
          ))}
          {s.agent ? <span>{agentFromWords(s.agent.words)}</span> : null}
          <span>{s.from}</span>
        </p>
        {s.why ? <p className="text-xs text-shell-ink text-pretty">{s.why}</p> : null}
        {s.measure ? (
          <p className="text-xs text-shell-muted text-pretty">
            <span className="font-medium text-shell-ink">{s.measure.kindOnly ? (s.agent ? agentSuggestsKind(s.agent.app) : C.vizzySuggestsKind) : C.howWellKnow}</span> {s.measure.text}
            {s.measure.why ? ` ${s.measure.why}` : ""}
            {s.measure.kindOnly ? ` ${C.kindOnlyHint}` : ""}
          </p>
        ) : null}
        {asking ? (
          <div ref={focus.form} role="group" aria-labelledby={whyId} className="flex flex-wrap items-center gap-1.5 pt-1">
            <span id={whyId} className="text-xs font-medium">
              {C.whyDismiss}
            </span>
            {DECLINE_WHY_CHOICES.map((r) => (
              <button key={r.why} type="button" disabled={busy !== null} onClick={() => onWhy(r.why)} className={TAP}>
                {r.label}
              </button>
            ))}
            <button type="button" disabled={busy !== null} onClick={() => onWhy(null)} className={GHOST}>
              {C.noReason}
            </button>
            <button type="button" disabled={busy !== null} onClick={onCancel} className={GHOST}>
              {C.cancel}
            </button>
          </div>
        ) : null}
        <ErrorLine error={error} />
      </div>
      {asking ? null : (
        <span ref={focus.opener} className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          <button type="button" disabled={buttons.dismiss.disabled} onClick={onDismiss} className={GHOST}>
            {buttons.dismiss.label}
          </button>
          <Link href={s.editHref} aria-disabled={busy !== null || undefined} className={`${ACT} ${busy !== null ? "pointer-events-none opacity-50" : ""}`}>
            {C.editThenAdd}
          </Link>
          <button type="button" disabled={buttons.add.disabled} onClick={onAdd} className={PRIMARY}>
            {buttons.add.label}
          </button>
        </span>
      )}
    </li>
  );
}

// --- From your coding agents: a plan asked ----------------------------------------------------

export type PlanAskBusy = "a" | "b" | "c" | null;

export function WorkPlanAskRow({ item }: { item: Of<"plan_ask"> }) {
  const [busy, setBusy] = useState<PlanAskBusy>(null);
  const [changing, setChanging] = useState(false);
  const [why, setWhy] = useState("");
  const [approveWhy, setApproveWhy] = useState(NO_APPROVE_WHY);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  async function choose(chosen: "a" | "b" | "c") {
    setBusy(chosen);
    setError(null);
    // The same plan approval the plan page sends: the person chooses, and the row names them.
    const r = await workCall("/decisions", "POST", { ref: item.work.ref, plan: item.work.approves, chosen, ...(chosen === "b" && why.trim() ? { why: why.trim() } : {}), ...(chosen === "a" && item.work.askWhy ? approveWhyBody(approveWhy) : {}) });
    setBusy(null);
    if (!r.ok) return setError(workErrorText(r.data));
    setDone(planChosenLine(item.work.ref, item.work.step, item.work.version, chosen));
  }
  if (done) return <DoneLine>{done}</DoneLine>;
  return (
    <WorkPlanAskRowView
      item={item}
      busy={busy}
      changing={changing}
      why={why}
      error={error}
      onChoose={(c) => void choose(c)}
      onChange={() => setChanging((x) => !x)}
      onWhy={setWhy}
      approveWhy={approveWhy}
      onApproveWhy={setApproveWhy}
    />
  );
}

export function WorkPlanAskRowView({
  item,
  busy,
  changing,
  why,
  error,
  onChoose,
  onChange,
  onWhy,
  approveWhy = NO_APPROVE_WHY,
  onApproveWhy = () => {},
}: {
  item: Of<"plan_ask">;
  busy: PlanAskBusy;
  changing: boolean;
  why: string;
  error: string | null;
  onChoose: (chosen: "a" | "b" | "c") => void;
  onChange: () => void;
  onWhy: (why: string) => void;
  /** Why the person approves, when they say (WORK_SIGNALS_ENABLED): sent only with Approve. */
  approveWhy?: ApproveWhyValue;
  onApproveWhy?: (v: ApproveWhyValue) => void;
}) {
  const p = item.work;
  const waiting = busy !== null;
  const whyId = `wk-plan-why-${p.ref}-${p.step}`;
  // Change it opens what should change in place of the buttons: focus moves to it, and back to Change it on Cancel.
  const focus = useFocusSwap(changing);
  return (
    <li className={ROW}>
      <span className={ICON} aria-hidden>
        <FileText size={14} />
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium">{item.title}</p>
        <p className="text-xs text-shell-muted text-pretty">{item.detail}</p>
        {p.text ? (
          <div className="rounded-md border border-shell-line bg-shell-side/40 px-3 py-2">
            <PlanText markdown={p.text} />
          </div>
        ) : null}
        {changing ? (
          <div ref={focus.form} className="space-y-1.5 pt-1">
            <label htmlFor={whyId} className="block text-xs font-medium">
              {C.whatChange}
            </label>
            <textarea
              id={whyId}
              rows={3}
              maxLength={WORK_LIMITS.why}
              value={why}
              onChange={(e) => onWhy(e.target.value)}
              className="w-full rounded-md border border-shell-line bg-shell-card px-2 py-1.5 text-sm"
            />
            <div className="flex gap-1.5">
              <button type="button" disabled={waiting || !why.trim()} onClick={() => onChoose("b")} className={PRIMARY}>
                {busy === "b" ? C.saving : C.sendChange}
              </button>
              <button type="button" disabled={waiting} onClick={onChange} className={GHOST}>
                {C.cancel}
              </button>
            </div>
          </div>
        ) : p.askWhy && p.text ? (
          <ApproveWhy id={`wk-plan-approve-${p.ref}-${p.step}`} value={approveWhy} onChange={onApproveWhy} disabled={waiting} />
        ) : null}
        <ErrorLine error={error} />
      </div>
      {changing ? null : (
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          <button type="button" disabled={waiting} onClick={() => onChoose("c")} className={GHOST}>
            {busy === "c" ? C.saving : C.notNow}
          </button>
          <button ref={focus.opener} type="button" disabled={waiting} onClick={onChange} className={ACT}>
            {C.changeIt}
          </button>
          {p.text ? (
            <button type="button" disabled={waiting} onClick={() => onChoose("a")} className={PRIMARY}>
              {busy === "a" ? C.saving : C.approve}
            </button>
          ) : (
            // A long plan, a removed text or an outside page: read it whole first, then approve it on its page.
            <Link href={p.readHref} className={PRIMARY}>
              {C.readThePlan}
            </Link>
          )}
        </span>
      )}
    </li>
  );
}

// --- From your coding agents: a drafted decision -----------------------------------------------

type DraftDone = { kind: "chosen"; label: string } | { kind: "dismissed" };

export function WorkAgentDraftRow({ item }: { item: Of<"agent_draft"> }) {
  const [busy, setBusy] = useState<DecisionOptionId | "dismiss" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<DraftDone | null>(null);
  const d = item.work;
  async function choose(option: DecisionOptionId) {
    setBusy(option);
    setError(null);
    // The question, options and pick come from the stored draft on the server: only the choice is sent.
    const r = await workCall("/decisions", "POST", { ref: d.ref, draft: { id: d.actionId, rev: d.rev }, chosen: option });
    setBusy(null);
    if (!r.ok) return setError(workErrorText(r.data));
    setDone({ kind: "chosen", label: d.options.find((o) => o.id === option)?.label ?? option });
  }
  async function dismiss() {
    setBusy("dismiss");
    setError(null);
    const r = await workCall<{ line: string }>(`/drafts/${encodeURIComponent(d.actionId)}`, "POST", { decision: "dismiss", rev: d.rev });
    setBusy(null);
    if (!r.ok) return setError(workErrorText(r.data));
    setDone({ kind: "dismissed" });
  }
  if (done?.kind === "chosen") return <DoneLine>{draftChosenLine(d.ref, done.label)}</DoneLine>;
  if (done?.kind === "dismissed") return <DoneLine>{d.chat ? CHAT_CHOICE_COPY.dismissed : draftDismissedLine(d.ref)}</DoneLine>;
  return <WorkAgentDraftRowView item={item} busy={busy} error={error} onChoose={(o) => void choose(o)} onDismiss={() => void dismiss()} />;
}

export function WorkAgentDraftRowView({
  item,
  busy,
  error,
  onChoose,
  onDismiss,
}: {
  item: Of<"agent_draft">;
  busy: DecisionOptionId | "dismiss" | null;
  error: string | null;
  onChoose: (option: DecisionOptionId) => void;
  onDismiss: () => void;
}) {
  const d = item.work;
  const choicesId = `wk-draft-${d.actionId}`;
  // A choice the reader made in chat: Record it leads, and the other options stay in case it was misread.
  const recorded = d.chat?.mine ? d.chat.option : null;
  return (
    <li className={ROW}>
      <span className={ICON} aria-hidden>
        <Bot size={14} />
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium">{item.title}</p>
        <p className="text-xs text-shell-muted text-pretty">{item.detail}</p>
        {d.pick ? <p className="text-xs text-shell-ink text-pretty">{d.pick.line}</p> : null}
        {d.chat ? <p className="text-xs text-shell-ink text-pretty">{d.chat.line}</p> : null}
        <div role="group" aria-labelledby={choicesId} className="flex flex-wrap items-center gap-1.5">
          {recorded ? (
            <button type="button" disabled={busy !== null} onClick={() => onChoose(recorded)} className={PRIMARY}>
              {busy === recorded ? C.saving : CHAT_CHOICE_COPY.record}
            </button>
          ) : null}
          <span id={choicesId} className="text-xs font-medium">
            {recorded ? CHAT_CHOICE_COPY.instead : C.yourPick}
          </span>
          {d.options.filter((o) => o.id !== recorded).map((o) => (
            <button key={o.id} type="button" disabled={busy !== null} onClick={() => onChoose(o.id)} className={TAP}>
              {busy === o.id ? C.saving : o.label}
            </button>
          ))}
        </div>
        <ErrorLine error={error} />
      </div>
      <span className="flex shrink-0 items-center gap-1.5">
        <button type="button" disabled={busy !== null} onClick={onDismiss} className={GHOST}>
          {busy === "dismiss" ? C.dismissing : C.dismiss}
        </button>
        <Link href={d.openHref} className={ACT}>
          {C.open}
        </Link>
      </span>
    </li>
  );
}

// --- From your coding agents: a key about to expire --------------------------------------------

export function WorkKeyExpiringRow({ item }: { item: Of<"key_expiring"> }) {
  return (
    <li className={ROW}>
      <span className={ICON} aria-hidden>
        <KeyRound size={14} />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{item.title}</p>
        <p className="text-xs text-shell-muted text-pretty">{item.detail}</p>
      </div>
      <Link href={item.work.href} className={ACT}>
        {C.openWorkKeys}
      </Link>
    </li>
  );
}

// --- From your coding agents: a hook to update --------------------------------------------------

export function WorkHookRow({ item }: { item: Of<"hook_old"> }) {
  return (
    <li className={ROW}>
      <span className={ICON} aria-hidden>
        <KeyRound size={14} />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm font-medium">{item.title}</p>
        <p className="text-xs text-shell-muted text-pretty">
          <code className="font-mono [overflow-wrap:anywhere]">{item.work.line}</code>
        </p>
      </div>
      <Link href={item.work.href} className={ACT}>
        {C.openWorkKeys}
      </Link>
    </li>
  );
}

// --- From the weekly retro ---------------------------------------------------------------------

type RetroDone = { kind: "added"; ref: number } | { kind: "already"; ref: number; title: string } | { kind: "dismissed"; line: string };

export function WorkRetroRow({ item }: { item: Of<"retro"> }) {
  const [busy, setBusy] = useState<SuggestionBusy>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<RetroDone | null>(null);
  const path = `/suggestions/${encodeURIComponent(item.work.actionId)}`;

  async function add() {
    setBusy("add");
    setError(null);
    const r = await workCall<{ task: { task: { ref: number; title: string; status: WorkStatus } } }>(path, "POST", { decision: "add", rev: item.work.rev });
    setBusy(null);
    if (!r.ok) {
      const became = becameOf(r.data);
      return became ? setDone({ kind: "already", ...became }) : setError(workErrorText(r.data));
    }
    setDone({ kind: "added", ref: r.data.task.task.ref });
  }
  async function dismiss(why: DeclineWhy | null) {
    setBusy("dismiss");
    setError(null);
    const r = await workCall<{ line: string }>(path, "POST", { decision: "dismiss", rev: item.work.rev, ...(why ? { why } : {}) });
    setBusy(null);
    if (!r.ok) {
      const became = becameOf(r.data);
      return became ? setDone({ kind: "already", ...became }) : setError(workErrorText(r.data));
    }
    setDone({ kind: "dismissed", line: r.data.line ?? retroDismissedLine(why) });
  }

  if (done?.kind === "added" || done?.kind === "already") {
    return (
      <DoneLine>
        {done.kind === "added" ? retroAddedLine(done.ref) : alreadyAddedLine(done.ref, done.title)}{" "}
        <Link href={`/admin/work/${done.ref}`} className="font-medium text-shell-ink underline underline-offset-4">
          Open #{done.ref}
        </Link>
      </DoneLine>
    );
  }
  if (done?.kind === "dismissed") return <DoneLine>{done.line}</DoneLine>;
  return (
    <WorkRetroRowView
      item={item}
      busy={busy}
      asking={asking}
      error={error}
      onAdd={() => void add()}
      onDismiss={() => setAsking(true)}
      onWhy={(why) => void dismiss(why)}
      onCancel={() => setAsking(false)}
    />
  );
}

export function WorkRetroRowView({
  item,
  busy,
  asking,
  error,
  onAdd,
  onDismiss,
  onWhy,
  onCancel,
}: {
  item: Of<"retro">;
  busy: SuggestionBusy;
  asking: boolean;
  error: string | null;
  onAdd: () => void;
  onDismiss: () => void;
  onWhy: (why: DeclineWhy | null) => void;
  onCancel: () => void;
}) {
  const r = item.work;
  const buttons = suggestionButtons(busy);
  const whyId = `wk-rwhy-${r.actionId}`;
  const focus = useFocusSwap(asking);
  return (
    // The weekly retro's entry on the Log links to the card's row here by this anchor (src/lib/review/ids.ts).
    <li id={reviewAnchor(item.id)} className={`${ROW} scroll-mt-16 target:ring-2 target:ring-sky-400`}>
      <span className={ICON} aria-hidden>
        <Repeat2 size={14} />
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium">{r.title}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-shell-muted">
          <Chip tone={r.intent === "fix" ? "amber" : "blue"}>{RETRO_INTENT_LABEL[r.intent]}</Chip>
          <span>{r.brand}</span>
          <span>{fromRetroWords(r.week)}</span>
        </p>
        {r.description ? <p className="text-xs text-shell-ink text-pretty">{r.description}</p> : null}
        {r.evidence && (r.evidence.lines.length || r.evidence.loopsHref) ? (
          <div className="space-y-1 rounded-md bg-shell-hover px-2.5 py-2 text-xs text-pretty">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-shell-muted">
              <EyeOff size={12} aria-hidden />
              {RETRO_CARD_COPY.whySuggests}
            </p>
            {r.evidence.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {r.evidence.loopsHref ? (
              <p>
                <Link href={r.evidence.loopsHref} className="underline underline-offset-4">
                  {RETRO_CARD_COPY.openLoops}
                </Link>
              </p>
            ) : null}
          </div>
        ) : null}
        {r.measureWords ? (
          <p className="text-xs text-shell-muted text-pretty">
            <span className="font-medium text-shell-ink">{C.howWellKnow}</span> {r.measureWords}
          </p>
        ) : null}
        <p className="text-xs text-shell-muted text-pretty">{r.notice}</p>
        {asking ? (
          <div ref={focus.form} role="group" aria-labelledby={whyId} className="flex flex-wrap items-center gap-1.5 pt-1">
            <span id={whyId} className="text-xs font-medium">
              {C.whyDismiss}
            </span>
            {DECLINE_WHY_CHOICES.map((c) => (
              <button key={c.why} type="button" disabled={busy !== null} onClick={() => onWhy(c.why)} className={TAP}>
                {c.label}
              </button>
            ))}
            <button type="button" disabled={busy !== null} onClick={() => onWhy(null)} className={GHOST}>
              {C.noReason}
            </button>
            <button type="button" disabled={busy !== null} onClick={onCancel} className={GHOST}>
              {C.cancel}
            </button>
          </div>
        ) : null}
        <ErrorLine error={error} />
      </div>
      {asking ? null : (
        <span ref={focus.opener} className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          <button type="button" disabled={buttons.dismiss.disabled} onClick={onDismiss} className={GHOST}>
            {buttons.dismiss.label}
          </button>
          <Link href={r.editHref} aria-disabled={busy !== null || undefined} className={`${ACT} ${busy !== null ? "pointer-events-none opacity-50" : ""}`}>
            {C.editThenAdd}
          </Link>
          <button type="button" disabled={buttons.add.disabled} onClick={onAdd} className={PRIMARY}>
            {buttons.add.label}
          </button>
        </span>
      )}
    </li>
  );
}

/** One Work row, by its payload. */
export function WorkRow({ item }: { item: ReviewItem & { work: WorkReviewPayload } }) {
  if (item.work.kind === "check") return <WorkCheckRow item={item as Of<"check">} />;
  if (item.work.kind === "ready") return <WorkReadyRow item={item as Of<"ready">} />;
  if (item.work.kind === "plan_ask") return <WorkPlanAskRow item={item as Of<"plan_ask">} />;
  if (item.work.kind === "agent_draft") return <WorkAgentDraftRow item={item as Of<"agent_draft">} />;
  if (item.work.kind === "key_expiring") return <WorkKeyExpiringRow item={item as Of<"key_expiring">} />;
  if (item.work.kind === "hook_old") return <WorkHookRow item={item as Of<"hook_old">} />;
  if (item.work.kind === "retro") return <WorkRetroRow item={item as Of<"retro">} />;
  return <WorkSuggestionRow item={item as Of<"suggestion">} />;
}
