import { getWorkPlan, listTaskDecisions, workPlanId } from "@/lib/tenant";
import { FORMER_TEAM_MEMBER } from "@/lib/team/former";
import { namesFor } from "./agentApi";
import { decisionOrder } from "./buildGate";
import { chatChoiceOf } from "./draft";
import { isWorkKeysEnabled, isWorkSessionStatusEnabled, isWorkSessionTitlesEnabled, isWorkSignalsEnabled, isWorkTranscriptsEnabled } from "./flags";
import { agentKeyIds, keyWhoOf } from "./keys/names";
import { buildsSoftware } from "./keys/software";
import { WORK_KEY_APP_LABEL } from "./keys/types";
import type { LogDayView } from "./log";
import { planPageHref, priorChoiceLine } from "./planView";
import { brandIn, mapLimit, nowOf, type WorkDeps, type WorkScope } from "./scope";
import { seesChatDraft } from "./drafts";
import { waitingAgentDrafts } from "./waiting";
import { planKeyOf, whoInline } from "./screenWords";
import { gateFor, type WorkTaskPage } from "./service";
import { sessionCan, sessionsInFlight, sessionsOfTask, unlinkedSessions } from "./sessions/service";
import { transcriptOffLine } from "./sessions/transcriptWords";
import { inFlightSessionLine, notLinkedView, sessionRow, transcriptOpenersLine } from "./sessions/view";
import { agentChipOf, mayShowAgentChip, NO_AGENTS, NO_LOG_AGENTS, type AgentChip, type AgentDraft, type KeptPlanFacts, type LogAgents, type TaskAgents } from "./taskAgents";
import { WORK_KEY_APPS, type WorkKeyApp, type WorkTask, type WorkWho } from "./types";

/**
 * What Work's screens read about coding agents on the server (K's Work slice, WORK_KEYS_ENABLED):
 * the task's (its plan versions' length and the choice before, the decisions coding agents drafted
 * on it, its Sessions, and the agents named on its rows), the list's chips, and the Log's (agents
 * named on rows, the kept plan versions its decisions answer, sessions in flight and the ones not
 * linked to a task yet). Off, nothing here reads anything. Who sees what comes from the services;
 * nothing is read from the request.
 */

/** The names of the people behind these keys, and these people, that the screen doesn't know yet. */
async function moreNames(scope: WorkScope, have: Readonly<Record<string, string>>, ids: ReadonlyArray<string | null | undefined>, deps: WorkDeps): Promise<Record<string, string>> {
  const want = [...new Set(ids.filter((id): id is string => typeof id === "string" && id !== scope.userId && !Object.hasOwn(have, id)))];
  return want.length ? namesFor(scope, want, deps) : {};
}

/** The key ids on a task's rows: its history, its plan links, its decisions and where it came from. */
function taskKeyIds(page: WorkTaskPage): string[] {
  const t = page.task;
  const origin: WorkWho[] = t.origin.kind === "coding_agent" ? [{ kind: "coding_agent", id: t.origin.keyId }] : t.origin.kind === "suggestion" && t.origin.keyId ? [{ kind: "coding_agent", id: t.origin.keyId }] : [];
  return agentKeyIds([
    ...origin,
    ...t.recent.map((r) => r.who),
    ...page.planLinks.flatMap((l) => [l.by, l.asked?.by]),
    ...page.decisions.map((d) => d.source.who),
  ]);
}

/**
 * The task's versions kept in Work, read by id in its region: the ones on its links (their length,
 * and what was chosen on the version before) and the older ones its decisions answer (their title
 * and page, so a decision on v1 names and opens it). At most 20 reads, two at a time.
 */
async function keptPlans(scope: WorkScope, page: WorkTaskPage, names: Readonly<Record<string, string>>, deps: WorkDeps): Promise<Record<string, KeptPlanFacts>> {
  const t = page.task;
  const linked = new Set(page.planLinks.flatMap((l) => (l.planId && l.step ? [l.planId] : [])));
  const ids = [...new Set([...linked, ...page.decisions.flatMap((d) => (d.decision.plan?.planId ? [d.decision.plan.planId] : []))])].slice(0, 20);
  const out: Record<string, KeptPlanFacts> = {};
  await mapLimit(ids, 2, async (id) => {
    const plan = await getWorkPlan(t.organisationId, id, t.region, deps).catch(() => null);
    let prior: string | null = null;
    if (plan && linked.has(id) && plan.n > 1) {
      const before = workPlanId(t.id, plan.step, plan.n - 1);
      const chosen = page.decisions.filter((d) => d.decision.plan?.planId === before && d.decision.chosen).sort(decisionOrder);
      const last = chosen[chosen.length - 1];
      if (last?.decision.chosen && last.decision.chosen.option !== "d") {
        prior = priorChoiceLine({ version: plan.n - 1, option: last.decision.chosen.option, who: whoInline({ kind: "person", id: last.decision.chosen.by }, scope.userId, names), why: last.decision.why, ...(last.decision.approveReason ? { approveReason: last.decision.approveReason } : {}) });
      }
    }
    out[id] = { lines: plan?.lines ?? null, prior, title: plan ? `${plan.title}, version ${plan.n}` : null, href: plan ? planPageHref(t.ref, plan.step, plan.n) : null };
  });
  return out;
}

/** The app a coding agent's draft names through its key. */
function draftApp(a: { proposal: unknown }): string {
  const app = (a.proposal as { key?: { app?: unknown } } | null)?.key?.app;
  return typeof app === "string" && (WORK_KEY_APPS as readonly string[]).includes(app) ? WORK_KEY_APP_LABEL[app as WorkKeyApp] : "A coding agent";
}

/**
 * Decisions coding agents drafted on this task that wait for a person, in the session brand's
 * Review (where a key made in it keeps them), from the list the limit of 10 a brand counts.
 * `skip` is the draft the page opened from Review's card, which shows on its own.
 */
async function agentDrafts(scope: WorkScope, task: WorkTask, skip: string | null, deps: WorkDeps): Promise<AgentDraft[]> {
  // The same list Review shows and the limit counts (Work task 41).
  const open = await waitingAgentDrafts(scope.ctx, { now: nowOf(deps).toISOString(), db: deps.regionDb?.(scope.session.region) }).catch(() => []);
  return open.flatMap(({ a, d, key }) => {
    if (d.taskId !== task.id || a.id === skip || !seesChatDraft(scope, d, key.userId)) return [];
    const app = draftApp(a);
    const chat = isWorkSignalsEnabled() ? chatChoiceOf(d, { app, mine: key.userId === scope.userId }) : null;
    return [{ id: a.id, rev: a.rev, question: d.question, options: d.options, recommended: d.recommended, by: app, ...(chat ? { chat } : {}) }];
  });
}

/** A task's Sessions for the reader (screen 8): its newest 10, open ones first, each with its newest summary and closing note. */
async function taskSessions(scope: WorkScope, page: WorkTaskPage, names: Record<string, string>, deps: WorkDeps): Promise<TaskAgents["sessions"]> {
  const task = page.task;
  const read = await sessionsOfTask(scope, task, deps).catch(() => null);
  if (!read || !read.sessions.length) return null;
  const more = await moreNames(
    scope,
    names,
    read.sessions.flatMap((f) => [f.session.userId, f.summary?.textRemoved?.by, f.closing?.textRemoved?.by]),
    deps,
  );
  Object.assign(names, more);
  const now = nowOf(deps);
  const organisationName = scope.standalone ? null : scope.organisationName;
  const rows = read.sessions.map((f) => {
    const s = f.session;
    const mine = s.userId === scope.userId;
    // With transcripts off on this copy, the row says so rather than who may open one.
    const transcriptLine = isWorkTranscriptsEnabled()
      ? transcriptOpenersLine({ person: mine ? "you" : (names[s.userId] ?? FORMER_TEAM_MEMBER), mine, brandName: brandIn(scope, s.brandId)?.name ?? "its brand", organisationName })
      : transcriptOffLine("copy", { region: s.region, organisation: null });
    const notes = [f.summary, f.closing].filter((n): n is NonNullable<typeof n> => n !== null);
    return sessionRow(
      { session: s, keyName: f.keyName, notes, tasks: [{ id: task.id, ref: task.ref }], can: sessionCan(scope, s, { seesTask: true, onTask: task.id }), transcriptLine },
      { me: scope.userId, names, now, timeZone: page.timeZone, titles: isWorkSessionTitlesEnabled(), status: isWorkSessionStatusEnabled() },
    );
  });
  return { rows, more: read.more };
}

/**
 * What a task's page and its open row on the list show about coding agents, and the names of the
 * people that adds (key persons, session persons) for the page's names. `drafts`: the task page
 * lists the decisions agents drafted; the open row leaves them to the full page, as it does
 * Vizzy's.
 */
export async function taskAgentsFor(scope: WorkScope, page: WorkTaskPage, deps: WorkDeps, o: { drafts: boolean; skipDraft?: string | null }): Promise<{ agents: TaskAgents; names: Record<string, string> }> {
  if (!isWorkKeysEnabled()) return { agents: NO_AGENTS, names: {} };
  const [software, keys] = await Promise.all([buildsSoftware(scope, deps), keyWhoOf(taskKeyIds(page), deps.controlDb)]);
  const names: Record<string, string> = { ...page.names };
  Object.assign(names, await moreNames(scope, names, Object.values(keys).map((k) => k.userId), deps));
  const [plans, drafts, sessions] = await Promise.all([
    keptPlans(scope, page, names, deps),
    software && o.drafts ? agentDrafts(scope, page.task, o.skipDraft ?? null, deps) : Promise.resolve([]),
    software ? taskSessions(scope, page, names, deps) : Promise.resolve(null),
  ]);
  const added = Object.fromEntries(Object.entries(names).filter(([id]) => !Object.hasOwn(page.names, id)));
  return { agents: { buildsSoftware: software, keys, plans, drafts, sessions }, names: added };
}

/** The most tasks one list reads decisions for, to show their chips. */
const CHIP_TASKS = 50;

/**
 * The list's chips from coding agents (screen 6), by task id: Plan waiting while an asked plan
 * waits, Agent can build once its gate is open. Only where the organisation builds software, and
 * only for open tasks with an asked plan or the tick (at most 50), so a list reads decisions for a
 * few tasks, not all.
 */
export async function agentChipsFor(scope: WorkScope, tasks: readonly WorkTask[], deps: WorkDeps): Promise<{ buildsSoftware: boolean; chips: Record<string, AgentChip> }> {
  const software = await buildsSoftware(scope, deps);
  if (!software) return { buildsSoftware: false, chips: {} };
  const chips: Record<string, AgentChip> = {};
  await mapLimit(tasks.filter(mayShowAgentChip).slice(0, CHIP_TASKS), 5, async (t) => {
    try {
      const decisions = [...(await listTaskDecisions(t.organisationId, t.region, t.id, deps))].sort(decisionOrder);
      const chip = agentChipOf(gateFor(scope, t, decisions));
      if (chip) chips[t.id] = chip;
    } catch {
      // Unread: the row shows no chip.
    }
  });
  return { buildsSoftware: true, chips };
}

// --- The Log -------------------------------------------------------------------------------------

/**
 * What the Log shows about coding agents for a day, and the names that adds. Agents are named on
 * every row; a kept plan version's decision links to its plan page; each workstream whose newest
 * entry is a session's shows its live line; and on Today, the sessions not linked to a task yet.
 */
export async function logAgentsFor(scope: WorkScope, day: LogDayView, have: Readonly<Record<string, string>>, deps: WorkDeps): Promise<{ agents: LogAgents; names: Record<string, string> }> {
  if (!isWorkKeysEnabled()) return { agents: NO_LOG_AGENTS, names: {} };
  const whos: WorkWho[] = [
    ...day.inFlight.map((f) => f.by),
    ...day.entries.map((e) => e.source.who),
    ...day.decisions.map((d) => d.source.who),
    ...day.moved.flatMap((m) => m.rows.map((r) => r.source.who)),
  ];
  const [software, keys] = await Promise.all([buildsSoftware(scope, deps), keyWhoOf(agentKeyIds(whos), deps.controlDb)]);
  const names: Record<string, string> = { ...have };
  Object.assign(names, await moreNames(scope, names, Object.values(keys).map((k) => k.userId), deps));

  const planPages: LogAgents["planPages"] = {};
  await mapLimit(
    day.decisions.filter((d) => d.decision.plan?.planId),
    3,
    async (d) => {
      const t = day.tasks[d.taskId];
      const plan = t ? await getWorkPlan(d.organisationId, d.decision.plan!.planId!, d.region, deps).catch(() => null) : null;
      if (t && plan) planPages[planKeyOf(undefined, d.decision.plan!.version, plan.id)] = { title: plan.title, href: planPageHref(t.ref, plan.step, plan.n) };
    },
  );

  const now = nowOf(deps);
  const ctx = { me: scope.userId, names, now, timeZone: day.timeZone, titles: isWorkSessionTitlesEnabled(), status: isWorkSessionStatusEnabled() };
  const ids = day.inFlight.flatMap((f) => (f.sessionId ? [f.sessionId] : []));
  const [found, unlinked] = await Promise.all([
    ids.length ? sessionsInFlight(scope, ids, deps).catch(() => new Map()) : Promise.resolve(new Map()),
    software && day.today ? unlinkedSessions(scope, deps).catch(() => []) : Promise.resolve([]),
  ]);
  Object.assign(names, await moreNames(scope, names, [...found.values(), ...unlinked].map((f) => f.session.userId), deps));
  const sessions: LogAgents["sessions"] = {};
  for (const f of found.values()) {
    const live = inFlightSessionLine({ session: f.session, keyName: f.keyName, summary: f.summary }, ctx);
    sessions[f.session.id] = { ...live, href: `/admin/work/sessions/${f.session.id}` };
  }
  const notLinked = notLinkedView(unlinked, ctx);
  const added = Object.fromEntries(Object.entries(names).filter(([id]) => !Object.hasOwn(have, id)));
  return { agents: { buildsSoftware: software, keys, planPages, sessions, notLinked }, names: added };
}
