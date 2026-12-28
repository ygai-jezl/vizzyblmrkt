"use client";

import { Fragment, useEffect, useState, type MouseEvent } from "react";
import Link from "next/link";
import { Bot, CalendarClock, Clock, EyeOff, FileText, Lightbulb, Link2, Repeat2, Sparkles, Upload } from "lucide-react";
import { Button, inputClass } from "@/components/admin/connect/ui";
import { Chip, chipToneClass } from "@/components/admin/people/Chip";
import { ideaWord } from "@/lib/nav/terms";
import { blankCheck, checkInputOf, freeLinkWords, typedLinkHref, typedLinkWords, type CheckDraft } from "@/lib/work/form";
import type { CheckInput, MeasureInput } from "@/lib/work/inputs";
import {
  afterTaskDueLine,
  agentSuggestedHint,
  agentSuggestedTitle,
  changeWords,
  checkSideLine,
  historyNewest,
  initialsOf,
  logDayLink,
  noLinksText,
  originParts,
  planKeyOf,
  whenWords,
  whoInline,
  whoWords,
  WORK_COPY,
  WORK_STATUS_TONE,
  type KeyWho,
} from "@/lib/work/screenWords";
import { WORK_KEY_APP_LABEL } from "@/lib/work/keys/types";
import { agentTickLine, copyForAgentLine, planRowWords, type PlanRowWords } from "@/lib/work/taskAgents";
import { COMPANY_STAGES, type CompanyStage } from "@/lib/work/stages";
import { SET_BY_MEASURE, WORK_STATUSES, type TypedLink, type WorkLink, type WorkRecent, type WorkStatus, type WorkTask } from "@/lib/work/types";
import { dayOf, WORK_STATUS_LABEL, type PlanState } from "@/lib/work/words";
import type { TaskScreen } from "@/lib/work/screens";
import type { WorkTaskPage } from "@/lib/work/service";
import { CheckActions, MoveCheck, type CheckAnswer, type CheckSend } from "./CheckActions";
import { ApprovePlan } from "./Decisions";
import { MeasureSection } from "./MeasureSection";
import { useFocusMark, useRowEditor } from "./rowEditors";
import { BlockedByPicker, CheckPicker, FreeLinksEditor, TypedLinksEditor } from "./TaskFields";
import { useFocusSwap } from "./useFocusSwap";
import { SessionsSection } from "./SessionsSection";
import { RETRO_CARD_COPY } from "@/lib/loops/retro/words";

export { SessionsSection };

/**
 * A task's sections (ADR-0020), each drawing a given task and calling a given save: the task page
 * (/admin/work/[ref]) lays them out as it always has, and the open row on Work's list
 * (WORK_QUICK_EDIT_ENABLED) lays out the same sections under the row. The page passes its own
 * task and its one change at a time; the row passes the task with what the person just picked,
 * and its line of changes. Markup is the page's own: src/components/admin/work/taskPageLock.test.ts
 * holds it to what it was before the split.
 */

export const SIDE_LABEL = "text-xs font-medium text-neutral-500 dark:text-neutral-400";

/** What the sections say back to a save: true once it saved. */
export type Save<T> = (value: T) => Promise<boolean>;

/** A link to another task, opened in place by the row; the page leaves the click alone. */
export type OnGoto = (e: MouseEvent<HTMLAnchorElement>, ref: number) => void;

/** What every section works out from the screen, the task as shown and its page. */
export function taskBits(screen: TaskScreen, task: WorkTask, page: WorkTaskPage) {
  const { options } = screen;
  const brandName = (id: string) => [...options.brands, ...screen.brandChoices].find((b) => b.id === id)?.name;
  const ideaName = (b: string, i: string) => screen.ideaNames[`${b}:${i}`] ?? options.ideas.find((x) => x.value === `${b}:${i}`)?.label;
  const byMeasure = task.check?.setBy === SET_BY_MEASURE;
  const repos = screen.measureBrand ? (options.brands.find((b) => b.id === screen.measureBrand!.id)?.repos ?? []) : options.brands.flatMap((b) => b.repos);
  const waitingOn = page.waiting ? page.blockers.find((b): b is Extract<typeof b, { ref: number }> => "ref" in b && b.status !== "done" && b.status !== "dropped") : undefined;
  return {
    brandName,
    ideaName,
    word: ideaWord(screen.ideaWords),
    byMeasure,
    repos,
    lastMove: task.recent.find((r) => r.field === "status"),
    open: task.status !== "done" && task.status !== "dropped",
    waitingOn,
  };
}

/** Text where `backticked` commands render as code, each with a Copy button. */
export function DescriptionText({ text }: { text: string }) {
  const parts = text.split(/(`[^`\n]{1,200}`)/g);
  return (
    <p className="whitespace-pre-wrap text-sm text-neutral-800 dark:text-neutral-200">
      {parts.map((p, i) =>
        p.startsWith("`") && p.endsWith("`") && p.length > 2 ? (
          <span key={i} className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-neutral-50 px-1 dark:border-neutral-800 dark:bg-neutral-900">
            <code className="font-mono text-[0.85em]">{p.slice(1, -1)}</code>
            <CopyButton value={p.slice(1, -1)} />
          </span>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </p>
  );
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard?.writeText(value).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="text-[11px] text-neutral-500 underline underline-offset-2"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/** One line of History: who, what, when. The newest "added" says where the task came from. */
export function historyLine(
  r: WorkRecent,
  o: {
    me: string;
    names: Readonly<Record<string, string>>;
    origin: WorkTask["origin"];
    brandName: (id: string) => string | undefined;
    timeZone: string;
    today: string;
    ideaWords?: boolean;
    /** Work keys by id (K's Work slice), so a coding agent's change reads "Claude Code, with Nina's key". */
    keys?: Readonly<Record<string, KeyWho>>;
    /** A task added from a suggestion: the title was changed before adding (the weekly retro's History says so). */
    titleEdited?: boolean;
  },
): { who: string; what: string; when: string; vizzy: boolean; agent: boolean } {
  const who = whoWords(r.who, o.me, o.names, o.keys);
  let what = changeWords(r.field, r.before, r.after, { brandName: o.brandName, ideaWords: o.ideaWords });
  if (r.field === "added" && o.origin.kind === "import") what = `imported it from ${o.origin.file ?? "a sheet"}`;
  if (r.field === "added" && o.origin.kind === "suggestion") {
    // The weekly retro is its own writer (learning loops step 6): never Vizzy's.
    if (o.origin.agent === "retro") what = `added it from the weekly retro${o.titleEdited ? ", with a new title" : ""}`;
    else what = o.origin.agent === "coding_agent" ? "added it from a coding agent's suggestion" : "added it from Vizzy's suggestion";
  }
  return { who, what, when: whenWords(r.at, o.timeZone, o.today), vizzy: r.who.kind === "vizzy", agent: r.who.kind === "coding_agent" };
}

/** History's first line on a task added from the weekly retro's card: "Weekly retro suggested it in Review", when the card was made. */
export function retroSuggestedLine(at: string, o: { timeZone: string; today: string }): { who: string; what: string; when: string } {
  return { who: RETRO_CARD_COPY.historyWho, what: RETRO_CARD_COPY.historySuggested, when: whenWords(at, o.timeZone, o.today) };
}

/** The chips beside the title: what it waits for, the idea it became, Must have. */
export function TaskChips({ task, waitingOn, ideaWords }: { task: WorkTask; waitingOn: { ref: number } | undefined; ideaWords: boolean }) {
  return (
    <>
      {waitingOn ? <Chip tone="amber">Waiting on #{waitingOn.ref}</Chip> : null}
      {task.ideaId ? <Chip tone="violet">{ideaWords ? "Now an idea" : "Now a launch"}</Chip> : null}
      {task.mustHave ? <Chip tone="violet">Must have</Chip> : null}
    </>
  );
}

/** Where the task came from, with who added it. */
export function OriginLine({ screen, task, page }: { screen: TaskScreen; task: WorkTask; page: WorkTaskPage }) {
  const { me } = screen;
  const origin = originParts(task.origin, task.createdAt, page.timeZone, me, page.names, screen.suggested ? { from: screen.suggested.from, edited: screen.suggested.edited.length > 0 } : null);
  return (
    <p className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-300">
      <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-neutral-100 text-[10px] font-semibold dark:bg-neutral-800">
        {task.origin.kind === "suggestion" ? (
          task.origin.agent === "retro" ? (
            <Repeat2 size={12} />
          ) : (
            <Sparkles size={12} />
          )
        ) : task.origin.kind === "import" ? (
          <Upload size={12} />
        ) : (
          initialsOf(whoWords({ kind: "person", id: "by" in task.origin ? task.origin.by : null }, me, page.names))
        )}
      </span>
      <span>
        <span className="font-medium">{origin.from}</span> {origin.rest}
        {screen.suggested?.log ? (
          <>
            {" "}
            <Link href={screen.suggested.log.href} className="underline underline-offset-4">
              {logDayLink(screen.suggested.log.day)}
            </Link>
          </>
        ) : null}
      </span>
    </p>
  );
}

/** On a task added from Vizzy's suggestion: what Vizzy wrote for each field the person changed. */
export function VizzySuggested({ screen }: { screen: TaskScreen }) {
  const mark = useFocusMark();
  if (!screen.suggested?.edited.length) return null;
  // A coding agent's suggestion (K's Work slice) names its app, from the key it came through.
  const origin = screen.page.task.origin;
  const key = origin.kind === "suggestion" && origin.agent === "coding_agent" && origin.keyId ? screen.agents.keys[origin.keyId] : undefined;
  const app = origin.kind === "suggestion" && origin.agent === "coding_agent" ? (key ? WORK_KEY_APP_LABEL[key.app] : null) : undefined;
  // The weekly retro's card (learning loops step 6) says it was the retro's, never Vizzy's.
  const retro = origin.kind === "suggestion" && origin.agent === "retro";
  return (
    <details className="text-sm text-neutral-600 dark:text-neutral-300" data-qe={mark("vizzy-box")}>
      <summary className="cursor-pointer font-medium" data-qe={mark("vizzy")}>
        {retro ? RETRO_CARD_COPY.suggested : app === undefined ? WORK_COPY.vizzySuggested : agentSuggestedTitle(app)}
      </summary>
      <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{retro ? RETRO_CARD_COPY.suggestedHint : app === undefined ? WORK_COPY.vizzySuggestedHint : agentSuggestedHint(app)}</p>
      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        {screen.suggested.edited.map((e) => (
          <div key={e.label} className="contents">
            <dt className="text-neutral-500 dark:text-neutral-400">{e.label}</dt>
            <dd className="break-words">{e.was}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/**
 * On a task added from the weekly retro's card (LOOPS_RETRO_ENABLED), for the people who run the
 * copy only: why the retro suggested it, the week's entry on the Log, and the Loops section when the
 * evidence is counts across brands. Nobody else's page carries it.
 */
export function RetroEvidence({ screen }: { screen: TaskScreen }) {
  const why = screen.suggested?.retro?.why;
  if (!why) return null;
  return (
    <section aria-labelledby="wk-retro-why-h" className="space-y-1.5 rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
      <h2 id="wk-retro-why-h" className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
        <EyeOff size={12} aria-hidden />
        {RETRO_CARD_COPY.whySuggested}
      </h2>
      <p className="whitespace-pre-wrap text-neutral-800 dark:text-neutral-200">{why.words}</p>
      <p className="flex flex-wrap gap-x-1.5 text-xs text-neutral-500">
        <Link href={why.logHref} className="underline underline-offset-4">
          {RETRO_CARD_COPY.openWeek}
        </Link>
        {why.loopsHref ? (
          <>
            <span aria-hidden>·</span>
            <Link href={why.loopsHref} className="underline underline-offset-4">
              {RETRO_CARD_COPY.openLoops}
            </Link>
          </>
        ) : null}
      </p>
    </section>
  );
}

/**
 * The weekly retro's reading of a task it led to, beside Work's check: the retro's count or reading
 * for an operator, or for anyone else the line that says only the people who run the copy see it.
 */
export function RetroCheckLine({ line }: { line: string | null }) {
  if (!line) return null;
  return (
    <p data-retro-check="" className="flex items-start gap-1.5 rounded-md border border-dashed border-amber-400/70 bg-white/60 px-2 py-1.5 text-sm text-neutral-800 dark:border-amber-700 dark:bg-neutral-950/40 dark:text-neutral-200">
      <Repeat2 size={14} aria-hidden className="mt-0.5 shrink-0" />
      <span>{line}</span>
    </p>
  );
}

/** A region that didn't answer, so a task this one names may be missing. */
export function RegionsDownNote({ page }: { page: WorkTaskPage }) {
  return page.regionsDown.length ? (
    <p role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
      {WORK_COPY.taskRegionsDown}
    </p>
  ) : null;
}

/** A due check: what it asks, and its buttons. The row passes its line of changes as the sender. */
export function DueCheckBanner({
  screen,
  task,
  page,
  via,
  send,
  onStart,
  onSaid,
}: {
  screen: TaskScreen;
  task: WorkTask;
  page: WorkTaskPage;
  via: "work_page" | "work_list";
  send?: (body: CheckSend) => Promise<CheckAnswer>;
  onStart: () => void;
  onSaid: (notice: string) => void;
}) {
  if (!page.due || !task.check) return null;
  const byMeasure = task.check.setBy === SET_BY_MEASURE;
  return (
    <div role="status" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
      <p className="flex items-start gap-1.5">
        <CalendarClock size={16} aria-hidden className="mt-0.5 shrink-0" />
        {byMeasure ? (
          <span>
            <strong>{WORK_COPY.measureDueTitle}</strong> {screen.checkPartLine} {page.checkLine}
          </span>
        ) : (
          <span>
            <strong>{WORK_COPY.checkDue}</strong> {task.check.note || (task.check.kind === "after_task" && screen.afterRef ? afterTaskDueLine(screen.afterRef) : WORK_COPY.checkDueText)}
          </span>
        )}
      </p>
      {byMeasure ? <RetroCheckLine line={screen.retroCheck} /> : null}
      <CheckActions taskRef={task.ref} byMeasure={byMeasure} via={via} setAt={task.check.setAt} onStart={onStart} onSaid={onSaid} send={send} />
    </div>
  );
}

/** What the task waits for, while it is open. */
export function WaitingBanner({ waitingOn, open, onGoto }: { waitingOn: { ref: number; title: string } | undefined; open: boolean; onGoto?: OnGoto }) {
  if (!waitingOn || !open) return null;
  return (
    <p role="status" className="flex items-start gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm dark:border-neutral-800 dark:bg-neutral-900">
      <Clock size={16} aria-hidden className="mt-0.5 shrink-0" />
      <span>
        <strong>
          Waiting on{" "}
          <Link href={`/admin/work/${waitingOn.ref}`} className="underline underline-offset-4" onClick={onGoto ? (e) => onGoto(e, waitingOn.ref) : undefined}>
            #{waitingOn.ref} {waitingOn.title}
          </Link>
          .
        </strong>{" "}
        {WORK_COPY.blockedText}
      </span>
    </p>
  );
}

/** Status: To do, In progress, Waiting, Done or Dropped, with who moved it last. */
export function StatusField({ screen, page, status, lastMove, disabled, onPick }: { screen: TaskScreen; page: WorkTaskPage; status: WorkStatus; lastMove: WorkRecent | undefined; disabled: boolean; onPick: (s: WorkStatus) => void }) {
  const mark = useFocusMark();
  return (
    <div className="space-y-1">
      <p id="wk-status-l" className={SIDE_LABEL}>
        Status
      </p>
      <div role="radiogroup" aria-labelledby="wk-status-l" className="flex flex-wrap gap-1.5">
        {WORK_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={status === s}
            disabled={disabled}
            data-qe={mark(status === s ? "status" : `status-${s}`)}
            onClick={() => (status === s ? null : onPick(s))}
            className={`rounded-md border px-2.5 py-1 text-sm ${status === s ? `border-neutral-900 font-medium dark:border-white ${chipToneClass(WORK_STATUS_TONE[s])}` : "border-neutral-300 dark:border-neutral-700"}`}
          >
            {WORK_STATUS_LABEL[s]}
          </button>
        ))}
      </div>
      {lastMove ? (
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Last moved by {whoInline(lastMove.who, screen.me, page.names, screen.agents.keys)} on {dayOf(lastMove.at, page.timeZone)}.
        </p>
      ) : null}
    </div>
  );
}

/** Connected to and Other links, with Add a link opening both editors in place. */
export function LinksSection({
  screen,
  task,
  page,
  onTyped,
  onFree,
}: {
  screen: TaskScreen;
  task: WorkTask;
  page: WorkTaskPage;
  onTyped: (links: TypedLink[]) => void;
  onFree: (links: WorkLink[]) => void;
}) {
  const { options, me } = screen;
  const tz = page.timeZone;
  const { ideaName, repos } = taskBits(screen, task, page);
  const mark = useFocusMark();
  const [linking, setLinking] = useState(false);
  const [approving, setApproving] = useState<string | null>(null);
  const [typedDirty, setTypedDirty] = useState(false);
  const [freeDirty, setFreeDirty] = useState(false);
  useRowEditor("links", linking ? { label: WORK_COPY.rowLinksLabel, dirty: typedDirty || freeDirty, close: () => setLinking(false) } : null);
  // Each plan link's approval: a version kept in Work by its id, an outside page by its url, version and step.
  const plans = new Map(page.planLinks.map((p) => [planKeyOf(p.url, p.version, p.planId, p.step), p]));
  const { agents } = screen;
  return (
    <section aria-labelledby="wk-links-h" className="space-y-3" data-qe={mark("links")} tabIndex={mark("links") ? -1 : undefined}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="wk-links-h" className="text-sm font-semibold">
          Links
        </h2>
        <Button onClick={() => setLinking(!linking)}>{linking ? "Done" : "Add a link"}</Button>
      </div>
      {linking ? (
        <div className="space-y-4 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
          <div className="space-y-1">
            <p className={SIDE_LABEL}>Connected to</p>
            <TypedLinksEditor
              links={task.typedLinks}
              onChange={onTyped}
              repos={repos}
              ideas={options.ideas}
              operator={options.operator}
              loopsRepo={options.loopsRepo}
              ideaName={ideaName}
              ideaWords={screen.ideaWords}
              onDirty={setTypedDirty}
            />
          </div>
          <div className="space-y-1">
            <p className={SIDE_LABEL}>Other links</p>
            <FreeLinksEditor links={task.links} onChange={onFree} hasRepo={repos.length > 0} onDirty={setFreeDirty} />
          </div>
        </div>
      ) : task.typedLinks.length || task.links.length ? (
        <>
          {task.typedLinks.length ? (
            <div className="space-y-1.5">
              <p className={SIDE_LABEL}>Connected to</p>
              <ul className="space-y-1.5">
                {task.typedLinks.map((l, i) => {
                  const state = l.kind === "plan" ? plans.get(planKeyOf(l.url, l.version, l.planId, l.step)) : undefined;
                  return (
                    <TypedLinkRow
                      key={`${l.kind}${i}`}
                      link={l}
                      words={typedLinkWords(l, { ideaName, ideaWords: screen.ideaWords })}
                      href={typedLinkHref(l, screen.sessionBrand.id, task.ref)}
                      plan={
                        state
                          ? {
                              state: state.state,
                              row: planRowWords(state, { me, names: page.names, keys: agents.keys, timeZone: tz, kept: state.planId ? (agents.plans[state.planId] ?? null) : null, buildsSoftware: agents.buildsSoftware }),
                            }
                          : undefined
                      }
                      approving={approving === `${i}`}
                      onApprove={() => setApproving(`${i}`)}
                      onCloseApprove={() => setApproving(null)}
                      taskRef={task.ref}
                      askWhy={screen.workSignals === true}
                    />
                  );
                })}
              </ul>
            </div>
          ) : null}
          {task.links.length ? (
            <div className="space-y-1.5">
              <p className={SIDE_LABEL}>Other links</p>
              <ul className="space-y-1.5">
                {task.links.map((l, i) => {
                  const w = freeLinkWords(l);
                  return (
                    <li key={`${l.url}${i}`}>
                      <a href={l.url} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-2 rounded-md border border-neutral-200 px-2 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900">
                        <Link2 size={14} aria-hidden className="shrink-0 text-neutral-500" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{w.label}</span>
                          <span className="block text-xs text-neutral-500">{w.where}</span>
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">{noLinksText(repos.length > 0, screen.ideaWords)}</p>
      )}
    </section>
  );
}

/**
 * A Connected to row: a link that opens, or a plan with its approval and Approve the plan. A plan
 * a coding agent saved (K's Work slice) reads its step, version, where it is kept, its length and
 * who wrote it, and a version kept in Work opens its plan page.
 */
function TypedLinkRow({
  link,
  words,
  href,
  plan,
  approving,
  onApprove,
  onCloseApprove,
  taskRef,
  askWhy,
}: {
  link: TypedLink;
  words: { label: string; where: string };
  href: string | null;
  plan?: { state: PlanState; row: PlanRowWords };
  approving: boolean;
  onApprove: () => void;
  onCloseApprove: () => void;
  taskRef: number;
  /** Approve offers its reasons (WORK_SIGNALS_ENABLED). */
  askWhy: boolean;
}) {
  const body = (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      {link.kind === "plan" ? <FileText size={14} aria-hidden className="shrink-0 text-neutral-500" /> : <Link2 size={14} aria-hidden className="shrink-0 text-neutral-500" />}
      <span className="min-w-0 flex-1">
        <span className={`block truncate ${link.kind === "switch" || link.kind === "loop_line" ? "font-mono text-xs" : "font-medium"}`}>{words.label}</span>
        <span className="block text-xs text-neutral-500">{plan?.row.line ?? words.where}</span>
      </span>
    </span>
  );
  const external = href !== null && href.startsWith("https://");
  // Approve the plan opens its choices in its place: focus moves into them, and back on Cancel.
  const focus = useFocusSwap(approving);
  return (
    <li className="rounded-md border border-neutral-200 px-2 py-1.5 text-sm dark:border-neutral-800">
      <div className="flex flex-wrap items-center gap-2">
        {href ? (
          <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})} className="flex min-w-0 flex-1 hover:underline">
            {body}
          </a>
        ) : (
          body
        )}
        {plan ? <Chip tone={plan.row.chip.tone}>{plan.row.chip.label}</Chip> : null}
        {plan && plan.row.approves && plan.state !== "approved" && !approving ? (
          <span ref={focus.opener}>
            <Button aria-expanded={false} aria-controls="wk-approve" onClick={onApprove}>
              Approve the plan
            </Button>
          </span>
        ) : null}
      </div>
      {plan?.row.prior ? <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">{plan.row.prior}</p> : null}
      {plan?.row.outside ? <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{plan.row.outside}</p> : null}
      {plan?.row.approves && approving ? (
        <div ref={focus.form}>
          <ApprovePlan taskRef={taskRef} approves={plan.row.approves} onClose={onCloseApprove} askWhy={askWhy} />
        </div>
      ) : null}
    </li>
  );
}

/** History: who changed what, newest first. The row shows the newest `limit`, with Show all. */
export function HistorySection({ screen, task, page, limit }: { screen: TaskScreen; task: WorkTask; page: WorkTaskPage; limit?: number }) {
  const { brandName } = taskBits(screen, task, page);
  const [all, setAll] = useState(false);
  const rows = task.recent.filter((r) => r.field !== "ideaBrandId");
  const cut = limit !== undefined && !all && rows.length > limit;
  const shown = cut ? rows.slice(0, limit) : rows;
  // A task added from the weekly retro's card: its oldest line says when the retro suggested it.
  const retroAt = task.origin.kind === "suggestion" && task.origin.agent === "retro" ? (screen.suggested?.retro?.at ?? null) : null;
  return (
    <section aria-labelledby="wk-hist-h" className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="wk-hist-h" className="text-sm font-semibold">
          History
        </h2>
        <span className="text-xs text-neutral-500">{cut ? historyNewest(limit!, rows.length) : WORK_COPY.historyHint}</span>
      </div>
      {task.recent.length ? (
        <ol className="space-y-2">
          {shown.map((r, i) => {
            const h = historyLine(r, {
              me: screen.me,
              names: page.names,
              origin: task.origin,
              brandName,
              timeZone: page.timeZone,
              today: screen.today,
              ideaWords: screen.ideaWords,
              keys: screen.agents.keys,
              titleEdited: screen.suggested?.edited.some((e) => e.label === "Title") ?? false,
            });
            return (
              <li key={`${r.at}${i}`} className="flex items-start gap-2 text-sm">
                <span aria-hidden className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-neutral-100 text-[10px] font-semibold dark:bg-neutral-800">
                  {h.vizzy ? <Sparkles size={12} /> : h.agent ? <Bot size={12} /> : initialsOf(h.who)}
                </span>
                <div>
                  <p>
                    <span className="font-medium">{h.who}</span> {h.what}
                  </p>
                  <p className="text-xs text-neutral-500">{h.when}</p>
                </div>
              </li>
            );
          })}
          {retroAt && !cut ? <RetroSuggestedRow at={retroAt} timeZone={page.timeZone} today={screen.today} /> : null}
        </ol>
      ) : (
        <p className="text-sm text-neutral-500">{WORK_COPY.noHistory}</p>
      )}
      {cut ? (
        <button type="button" onClick={() => setAll(true)} className="text-xs text-neutral-500 underline underline-offset-4">
          {WORK_COPY.showAll}
        </button>
      ) : null}
    </section>
  );
}

/** History's line for when the weekly retro suggested the task, its oldest. */
function RetroSuggestedRow({ at, timeZone, today }: { at: string; timeZone: string; today: string }) {
  const h = retroSuggestedLine(at, { timeZone, today });
  return (
    <li className="flex items-start gap-2 text-sm">
      <span aria-hidden className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-neutral-100 text-[10px] font-semibold dark:bg-neutral-800">
        <Repeat2 size={12} />
      </span>
      <div>
        <p>
          <span className="font-medium">{h.who}</span> {h.what}
        </p>
        <p className="text-xs text-neutral-500">{h.when}</p>
      </div>
    </li>
  );
}

/** Stage: one of the ten, or none. */
export function StageField({ value, disabled, onChange }: { value: CompanyStage | null; disabled: boolean; onChange: (stage: CompanyStage | null) => void }) {
  const mark = useFocusMark();
  return (
    <label className="block space-y-1">
      <span className={SIDE_LABEL}>Stage</span>
      <select aria-label="Stage" disabled={disabled} value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as CompanyStage | null)} className={inputClass} data-qe={mark("stage")}>
        <option value="">No stage</option>
        {COMPANY_STAGES.map((s) => (
          <option key={s.id} value={s.id}>
            {s.n} {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Brand: only brands kept in the task's region, and the whole business where the person may pick it. */
export function BrandField({ screen, page, value, disabled, onChange }: { screen: TaskScreen; page: WorkTaskPage; value: string | null; disabled: boolean; onChange: (brandId: string | null) => void }) {
  const mark = useFocusMark();
  if (!screen.multiBrand) return null;
  return (
    <label className="block space-y-1">
      <span className={SIDE_LABEL}>Brand</span>
      <select aria-label="Brand" disabled={disabled} value={value ?? "none"} onChange={(e) => onChange(e.target.value === "none" ? null : e.target.value)} className={inputClass} data-qe={mark("brand")}>
        {value && !screen.brandChoices.some((b) => b.id === value) ? <option value={value}>{page.brandName ?? "This brand"}</option> : null}
        {screen.brandChoices.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
        {screen.options.wholeBusiness ? <option value="none">Whole business</option> : null}
      </select>
    </label>
  );
}

/** The idea it became, or Make it an idea. The row passes `onAway` so either link waits for its saves first. */
export function IdeaField({ screen, task, page, onAway }: { screen: TaskScreen; task: WorkTask; page: WorkTaskPage; onAway?: (e: MouseEvent<HTMLAnchorElement>, href: string) => void }) {
  const { word, ideaName } = taskBits(screen, task, page);
  const mark = useFocusMark();
  return (
    <div className="space-y-1">
      <p className={SIDE_LABEL}>{word.One}</p>
      {task.ideaId && task.ideaBrandId ? (
        task.ideaBrandId === screen.sessionBrand.id ? (
          <Link
            href={`/admin/launches/${encodeURIComponent(task.ideaId)}`}
            className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
            data-qe={mark("idea")}
            onClick={onAway ? (e) => onAway(e, `/admin/launches/${encodeURIComponent(task.ideaId!)}`) : undefined}
          >
            <Lightbulb size={14} aria-hidden />
            {ideaName(task.ideaBrandId, task.ideaId) ?? word.A}
          </Link>
        ) : (
          <span className="inline-flex items-center gap-1" data-qe={mark("idea")} tabIndex={mark("idea") ? -1 : undefined}>
            <Lightbulb size={14} aria-hidden />
            {ideaName(task.ideaBrandId, task.ideaId) ?? word.A}
          </span>
        )
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-neutral-500">None</span>
          {screen.makeIdeaHref ? (
            <Link
              href={screen.makeIdeaHref}
              title={WORK_COPY.makeIdeaHint}
              className="text-sm underline underline-offset-4"
              data-qe={mark("idea")}
              onClick={onAway ? (e) => onAway(e, screen.makeIdeaHref!) : undefined}
            >
              Make it {word.a}
            </Link>
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * The check: what it is, and Change (or Add a check, or Move its date when the measure set it),
 * which opens its editor in place. The page passes its one change at a time and its busy; the
 * row passes its line of changes as `onSave` and `send`, and is never busy. `start` opens an
 * editor from outside (the row, when the Check cell is clicked).
 */
export function CheckField({
  screen,
  task,
  page,
  busy,
  onSave,
  onMoved,
  send,
  via = "work_page",
  start,
}: {
  screen: TaskScreen;
  task: WorkTask;
  page: WorkTaskPage;
  busy: boolean;
  onSave: Save<CheckInput | null>;
  onMoved: (notice: string) => void;
  send?: (body: CheckSend) => Promise<CheckAnswer>;
  via?: "work_page" | "work_list";
  start?: number;
}) {
  const { options } = screen;
  const tz = page.timeZone;
  const { byMeasure } = taskBits(screen, task, page);
  const zoneBrand = options.brands.find((b) => b.id === (task.brandId ?? task.addedFrom)) ?? options.brands[0];
  const mark = useFocusMark();
  const [checkEdit, setCheckEdit] = useState<"none" | "person" | "move">("none");
  const [checkDraft, setCheckDraft] = useState<CheckDraft>(blankCheck());
  const [seed, setSeed] = useState<CheckDraft>(blankCheck());
  const checkFocus = useFocusSwap(checkEdit !== "none");
  const openEditor = () => {
    setSeed(checkDraft);
    setCheckEdit(byMeasure ? "move" : "person");
  };
  useEffect(() => {
    // Only a new `start` opens it (the row counts its clicks on the Check cell), and never over one already open.
    if (start && checkEdit === "none") openEditor();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);
  useRowEditor("check", checkEdit === "person" ? { label: WORK_COPY.rowCheckLabel, dirty: JSON.stringify(checkDraft) !== JSON.stringify(seed), close: () => setCheckEdit("none") } : null);
  return (
    <div className="space-y-1">
      <p id="wk-t-check-l" className={SIDE_LABEL}>Check</p>
      <p className={page.due ? "font-medium text-amber-700 dark:text-amber-300" : ""}>
        {task.check
          ? checkSideLine({ kind: task.check.kind, at: task.check.at, byMeasure, due: page.due, timeZone: tz, afterRef: screen.afterRef })
          : "None"}
      </p>
      {checkEdit === "move" ? (
        <div ref={checkFocus.form}>
          <MoveCheck taskRef={task.ref} today={screen.today} setAt={task.check?.setAt} onClose={() => setCheckEdit("none")} onMoved={onMoved} send={send} via={via} />
        </div>
      ) : checkEdit === "person" ? (
        <div ref={checkFocus.form} className="space-y-2">
          <CheckPicker id="wk-t-check" value={checkDraft} onChange={setCheckDraft} today={screen.today} timeZone={tz} brandName={zoneBrand?.name ?? page.brandName ?? screen.sessionBrand.name} openTasks={options.openTasks} />
          <div className="flex gap-2">
            <Button
              tone="primary"
              disabled={busy || checkInputOf(checkDraft, screen.today) === undefined}
              onClick={async () => {
                const c = checkInputOf(checkDraft, screen.today);
                if (c !== undefined && (await onSave(c))) setCheckEdit("none");
              }}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
            <Button onClick={() => setCheckEdit("none")}>Cancel</Button>
          </div>
        </div>
      ) : (
        <span ref={checkFocus.opener}>
          <button type="button" onClick={openEditor} className="text-xs text-neutral-500 underline underline-offset-4" data-qe={mark("check")}>
            {byMeasure ? "Move its date" : task.check ? "Change" : "Add a check"}
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * Blocked by: the tasks it waits for, and Change (or Add), which opens the search in place. The
 * row passes `onGoto` so a blocker opens in place, and `start` to open the search from the cell.
 */
export function BlockedByField({
  screen,
  page,
  busy,
  onSave,
  onGoto,
  start,
}: {
  screen: TaskScreen;
  page: WorkTaskPage;
  busy: boolean;
  onSave: Save<number[]>;
  onGoto?: OnGoto;
  start?: number;
}) {
  const mark = useFocusMark();
  const [blockEdit, setBlockEdit] = useState(false);
  const [blockRefs, setBlockRefs] = useState<number[]>([]);
  const [seed, setSeed] = useState<number[]>([]);
  const blockFocus = useFocusSwap(blockEdit);
  const openEditor = () => {
    const refs = page.blockers.flatMap((b) => ("ref" in b ? [b.ref] : []));
    setBlockRefs(refs);
    setSeed(refs);
    setBlockEdit(true);
  };
  useEffect(() => {
    // Only a new `start` opens it (the row counts its clicks on the Blocked by cell), and never over one already open.
    if (start && !blockEdit) openEditor();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);
  useRowEditor("blockedBy", blockEdit ? { label: WORK_COPY.rowBlockedLabel, dirty: blockRefs.join(",") !== seed.join(","), close: () => setBlockEdit(false) } : null);
  return (
    <div className="space-y-1">
      <p className={SIDE_LABEL}>Blocked by</p>
      {blockEdit ? (
        <div ref={blockFocus.form} className="space-y-2">
          <BlockedByPicker id="wk-t-block" refs={blockRefs} onChange={setBlockRefs} openTasks={screen.options.openTasks} />
          <div className="flex gap-2">
            <Button
              tone="primary"
              disabled={busy}
              onClick={async () => {
                if (await onSave(blockRefs)) setBlockEdit(false);
              }}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
            <Button onClick={() => setBlockEdit(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <>
          {page.blockers.length ? (
            <ul className="space-y-1">
              {page.blockers.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-1.5">
                  {"ref" in b ? (
                    <>
                      <Link href={`/admin/work/${b.ref}`} className="underline underline-offset-4" onClick={onGoto ? (e) => onGoto(e, b.ref) : undefined}>
                        #{b.ref} {b.title}
                      </Link>
                      <Chip tone={WORK_STATUS_TONE[b.status]}>{WORK_STATUS_LABEL[b.status]}</Chip>
                    </>
                  ) : (
                    <span className="text-neutral-500">{"gone" in b ? WORK_COPY.deletedTask : "hidden" in b ? WORK_COPY.hiddenTask : WORK_COPY.unreadTask}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-neutral-500">Nothing</span>
          )}
          <span ref={blockFocus.opener} className="block">
            <button type="button" onClick={openEditor} className="block text-xs text-neutral-500 underline underline-offset-4" data-qe={mark("block")}>
              {page.blockers.length ? "Change" : "Add"}
            </button>
          </span>
        </>
      )}
    </div>
  );
}

/** Must have: it has to happen before the business launches or opens. */
export function MustHaveField({ value, disabled, onChange }: { value: boolean; disabled: boolean; onChange: (mustHave: boolean) => void }) {
  const mark = useFocusMark();
  return (
    <label className="flex items-start gap-2">
      <input type="checkbox" disabled={disabled} checked={value} onChange={(e) => onChange(e.target.checked)} className="mt-1" data-qe={mark("must")} />
      <span>
        <span className="block font-medium">Must have</span>
        <span className="block text-xs text-neutral-500">{WORK_COPY.mustHaveHint}</span>
      </span>
    </label>
  );
}

/**
 * For coding agents (K's Work slice, decision 23), only where the organisation builds software:
 * Agent can build where a pull request link can be (anyone who can edit the task may tick it,
 * never an agent), Next for the agent (what get_task tells an agent to do now) and Copy for your
 * coding agent. The page sends the tick as its one change; the row through its line of changes.
 */
export function AgentSection({ screen, task, page, disabled, onTick }: { screen: TaskScreen; task: WorkTask; page: WorkTaskPage; disabled: boolean; onTick: (value: boolean) => void }) {
  const mark = useFocusMark();
  if (!screen.agents.buildsSoftware) return null;
  const ticked = agentTickLine(task.agentCanBuild, { me: screen.me, names: page.names, timeZone: page.timeZone });
  const line = copyForAgentLine(task.ref);
  return (
    <div
      role="group"
      aria-label={WORK_COPY.forCodingAgents}
      className="space-y-3 rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800"
      data-qe={mark("agent")}
      tabIndex={mark("agent") ? -1 : undefined}
    >
      {page.can.agentCanBuild ? (
        <label className="flex items-start gap-2">
          <input type="checkbox" disabled={disabled} checked={Boolean(task.agentCanBuild)} onChange={(e) => onTick(e.target.checked)} className="mt-1" />
          <span>
            <span className="block font-medium">{WORK_COPY.agentCanBuild}</span>
            <span className="block text-xs text-neutral-500">{WORK_COPY.agentCanBuildHint}</span>
            {ticked ? <span className="block text-xs text-neutral-500">{ticked}</span> : null}
          </span>
        </label>
      ) : null}
      {page.next ? (
        <div className="space-y-1">
          <p className={SIDE_LABEL}>{WORK_COPY.nextForAgent}</p>
          <p className="text-neutral-800 dark:text-neutral-200">{page.next}</p>
        </div>
      ) : null}
      <div className="space-y-1">
        <p className={SIDE_LABEL}>{WORK_COPY.copyForAgent}</p>
        <p className="flex items-start gap-2 rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5 dark:border-neutral-800 dark:bg-neutral-900">
          <code className="min-w-0 flex-1 break-words font-mono text-xs">{line}</code>
          <CopyButton value={line} />
        </p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{WORK_COPY.copyForAgentHint}</p>
      </div>
    </div>
  );
}

/** How we'll know it worked, in its own card. */
export function MeasureCard({ screen, task, page, busy, onSave }: { screen: TaskScreen; task: WorkTask; page: WorkTaskPage; busy: boolean; onSave: Save<MeasureInput | null> }) {
  const { options } = screen;
  const { repos } = taskBits(screen, task, page);
  const mark = useFocusMark();
  return (
    <section aria-labelledby="wk-ms-h" className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800" data-qe={mark("measure")}>
      <h2 id="wk-ms-h" className="text-sm font-semibold">
        {WORK_COPY.measureTitle}
      </h2>
      <MeasureSection
        task={task}
        busy={busy}
        onSave={onSave}
        products={screen.measureBrand ? screen.measureBrand.products : null}
        meanings={options.meanings}
        operator={options.operator}
        counting={options.counting}
        runsInApp={repos.length > 0 || (screen.measureBrand?.products.length ?? 0) > 0}
        word={options.brands.find((b) => b.id === screen.measureBrand?.id)?.word ?? null}
        oneBrand={screen.oneBrand}
        ideaWords={screen.ideaWords}
        kindHabits={screen.kindHabits}
        from={screen.workDelivery && screen.delivery ? screen.delivery.measureFrom : "done"}
      />
      {/* The weekly retro's reading shows in the check's banner once it is due; until then, here. */}
      {!page.due && task.measure && task.measure.kind !== "done" ? <RetroCheckLine line={screen.retroCheck} /> : null}
    </section>
  );
}
