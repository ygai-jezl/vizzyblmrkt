import { namesFor } from "./agentApi";
import { planLinkStates, versionWords } from "./buildGate";
import { isWorkSignalsEnabled } from "./flags";
import { agentKeyIds, keyWhoOf } from "./keys/names";
import { readPlan } from "./plans";
import { decidedLine, linkHost, newestLine, PLAN_PAGE_COPY, planHref, planPageHref, priorChoiceLine, removedLine, writtenLine } from "./planView";
import { zoneForTask, type WorkDeps, type WorkScope } from "./scope";
import { whoInline, whoWords, WORK_COPY } from "./screenWords";
import { isClosedStatus, PLAN_STEP_LABEL, type PlanStep, type WorkWho } from "./types";
import { dayOf, PLAN_STATE_LABEL, timeOf, type PlanState } from "./words";

/**
 * What the plan page shows (K's Work slice, plan section 9, screen 3), read on the server and
 * handed to the page as plain data: one version of a task's Plan or Build plan, kept in Work or an
 * outside page, with who wrote it, what was chosen on it and on the version before, and what the
 * person may do now. Plans come from src/lib/work/plans.ts, which reads only a task the person
 * sees; nothing here is read from the request but the ref, the step and the version.
 */

export interface PlanVersionChip {
  label: string;
  href: string;
  current: boolean;
  removed: boolean;
}

export interface PlanScreen {
  ref: number;
  /** The task's title, the team's own words. */
  taskTitle: string;
  step: PlanStep;
  stepLabel: string;
  title: string;
  /** "v2", or an outside page's own version. */
  version: string;
  versions: PlanVersionChip[];
  /** "Written by Claude Code, with your key, 26 Nov 09:58 · 38 lines · Kept in Work". */
  written: string | null;
  state: PlanState;
  stateLabel: string;
  /** The version's Markdown, kept in Work; null for an outside page or once removed. */
  text: string | null;
  /** "Text removed by you on 3 Dec." */
  removed: string | null;
  /** What was chosen on the version before: "On v1 you chose Change it: “…”" */
  prior: string | null;
  /** What was chosen on this version: "Approved by you on 26 Nov, 10:42." */
  decided: string | null;
  /** On an older version: "v2 is the newest.", with its address. */
  newest: { line: string; href: string } | null;
  /** An outside page: its address (null when it isn't an https one), its host, and the line that it can change. */
  outside: { url: string | null; host: string; line: string } | null;
  /** The person may choose on it now: the newest version, on the task, with no choice yet, on an open task. */
  canDecide: boolean;
  /** The plan the decisions route approves: a kept version by its id, an outside page by its url. */
  approves: { planId: string; version: string } | { url: string; version?: string; step?: PlanStep } | null;
  /** Admins and owners may remove a kept version's text. */
  canRemove: boolean;
  planId: string | null;
  /** Approve asks why, optionally (WORK_SIGNALS_ENABLED). Missing while the switch is off. */
  askWhy?: true;
}

export type PlanScreenResult = { ok: true; screen: PlanScreen } | { ok: false; why: "not_found" };

/** One version of a step's plan for a task the person sees, or not found (never forbidden). */
export async function planScreen(scope: WorkScope, input: { ref: number; step: PlanStep; version: number | null }, deps: WorkDeps = {}): Promise<PlanScreenResult> {
  const r = await readPlan(scope, { ref: input.ref, step: input.step, ...(input.version !== null ? { version: input.version } : {}) }, deps);
  if (!r.ok) return { ok: false, why: "not_found" };
  const p = r.value;
  const tz = zoneForTask(scope, p.task);
  const by: WorkWho | null = p.plan?.by ?? p.link?.by ?? null;
  const at = p.plan?.at ?? p.link?.at ?? null;
  const keys = await keyWhoOf(agentKeyIds([by]), deps.controlDb);
  const prev = p.plan && p.plan.n > 1 ? (p.versions.find((v) => v.n === p.plan!.n - 1) ?? null) : null;
  const prevState = prev
    ? planLinkStates([{ kind: "plan", planId: prev.id, title: prev.title, version: String(prev.n), step: prev.step }], p.taskDecisions)[0]!.decided
    : null;
  const names = await namesFor(
    scope,
    [by?.kind === "person" ? by.id : null, ...Object.values(keys).map((k) => k.userId), p.state?.decided?.by, prevState?.by, p.plan?.removed?.by],
    deps,
  );
  const me = scope.userId;
  const person = (id: string) => whoInline({ kind: "person", id }, me, names);
  const personStart = (id: string) => whoWords({ kind: "person", id }, me, names);

  const kept = p.plan !== null;
  const version = kept ? versionWords(String(p.plan!.n)) : versionWords(p.link?.version ?? null) || PLAN_STEP_LABEL[input.step];
  const outsideUrl = !kept && p.link?.url ? p.link.url : null;
  const host = outsideUrl ? linkHost(outsideUrl) : "";
  const decided = p.state?.decided ?? null;
  const onTask = kept ? p.link?.planId === p.plan!.id : p.link !== null;
  const open = !isClosedStatus(p.task.status);

  // The step's versions kept in Work, then the step's outside page when that is what counts now.
  const versions: PlanVersionChip[] = p.versions.map((v) => ({
    label: versionWords(String(v.n)),
    href: planPageHref(p.task.ref, input.step, v.n),
    current: kept && v.n === p.plan!.n,
    removed: v.removed !== null,
  }));
  if (p.link && !p.link.planId) versions.push({ label: versionWords(p.link.version ?? null) || PLAN_PAGE_COPY.outside, href: planPageHref(p.task.ref, input.step), current: !kept, removed: false });
  const newestChip = p.link ? (p.link.planId ? versions.find((v) => v.label === versionWords(p.link!.version ?? null)) : versions[versions.length - 1]) : versions[versions.length - 1];

  return {
    ok: true,
    screen: {
      ref: p.task.ref,
      taskTitle: p.task.title,
      step: input.step,
      stepLabel: PLAN_STEP_LABEL[input.step],
      title: p.plan?.title ?? p.link?.title ?? PLAN_STEP_LABEL[input.step],
      version,
      versions,
      written:
        by && at
          ? writtenLine({
              by: whoInline(by, me, names, keys),
              day: dayOf(at, tz),
              time: timeOf(at, tz),
              lines: p.plan ? p.plan.lines : null,
              where: kept ? WORK_COPY.planKept : `${PLAN_PAGE_COPY.outside}${host ? ` · ${host}` : ""}`,
            })
          : null,
      state: p.state?.state ?? "not_approved_yet",
      stateLabel: PLAN_STATE_LABEL[p.state?.state ?? "not_approved_yet"],
      text: p.plan && !p.plan.removed ? p.plan.text : null,
      removed: p.plan?.removed ? removedLine(person(p.plan.removed.by), dayOf(p.plan.removed.at, tz)) : null,
      prior: prev && prevState ? priorChoiceLine({ version: prev.n, option: prevState.option, who: person(prevState.by), why: prevState.why, ...(prevState.approveReason ? { approveReason: prevState.approveReason } : {}) }) : null,
      decided: decided
        ? decidedLine({ option: decided.option, who: person(decided.by), whoStart: personStart(decided.by), day: dayOf(decided.at, tz), time: timeOf(decided.at, tz), why: decided.why, ...(decided.approveReason ? { approveReason: decided.approveReason } : {}) })
        : null,
      newest: !p.newest && newestChip ? { line: newestLine(newestChip.label), href: newestChip.href } : null,
      outside: outsideUrl ? { url: planHref(outsideUrl), host, line: WORK_COPY.planOutside } : null,
      canDecide: p.newest && onTask && open && decided === null,
      approves: !onTask ? null : kept ? { planId: p.plan!.id, version: String(p.plan!.n) } : outsideUrl ? { url: outsideUrl, ...(p.link?.version ? { version: p.link.version } : {}), ...(p.link?.step ? { step: p.link.step } : {}) } : null,
      canRemove: kept && scope.canDelete && p.plan!.removed === null,
      planId: p.plan?.id ?? null,
      ...(isWorkSignalsEnabled() ? { askWhy: true as const } : {}),
    },
  };
}
