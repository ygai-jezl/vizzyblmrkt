import { forTenant, getWorkPlan, getWorkTask, listTaskDecisions, listWorkKeysByUser } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { agentActionReviewItem, agentActionReviewItemId, listOpenAgentActions } from "@/lib/ontology/agentActions";
import type { ReviewItem } from "@/lib/review/summary";
import type { AgentAction } from "@/lib/types/agentAction";
import { isLoopsRetroOn } from "@/lib/loops/flags";
import { isPicksKeptEnabled } from "@/lib/loops/picks/flags";
import { RETRO_SUGGEST_ACTION } from "@/lib/loops/retro/types";
import { cardNotice } from "@/lib/loops/retro/words";
import { LOOPS_SECTION_HREF } from "./retroView";
import { namesFor } from "./agentApi";
import { planLinkStates, versionWords, type PlanLinkState } from "./buildGate";
import { chatChoiceOf, decisionDraftHref, type DecisionDraft } from "./draft";
import { isWorkKeysEnabled, isWorkRulesEnabled, isWorkSignalsEnabled } from "./flags";
import { keyWhoOf } from "./keys/names";
import { isExpiringWorkKey, isLiveWorkKey, isSignInConnection, recordsSessions, WORK_KEY_ACCESS_LABEL, WORK_KEY_APP_LABEL, type WorkKey } from "./keys/types";
import { antigravityHookLine, hookAlertDetail, hookAlertTitle, hookUpdateLine } from "./sessions/transcriptWords";
import { platformOrigin } from "@/lib/platform/origin";
import { planPageHref } from "./planView";
import {
  agentDraftDetail,
  agentPickLine,
  DRAFT_TASK_NOT_OPEN,
  keyExpiringTitle,
  measureCheckDetail,
  planAskDetail,
  planAskTitle,
  planFitsCard,
  readyDetail,
  WORK_REVIEW_COPY,
} from "./reviewCards";
import { partOf } from "./schedule";
import { brandForTask, brandIn, mapLimit, multiBrandOf, nowOf, seesBrand, seesTask, workScopeFor, zoneForTask, type WorkBrand, type WorkDeps, type WorkScope } from "./scope";
import { waitingAgentDrafts, waitingAgentSuggestions, type WaitingDraft, type WaitingSuggestion } from "./waiting";
import { countsProductEvent, eventLabelsFor, type EventLabel } from "./counted";
import { codingAgentWords, partLine, whoWords, WORK_COPY, type KeyWho } from "./screenWords";
import { checkLineOf, countDueCheck, dueChecks, readyTasks, type WorkTaskView } from "./service";
import { stageLabel } from "./stages";
import {
  editThenAddHref,
  fromWords,
  ideaKeysOf,
  retroCardFor,
  retroSuggestionOf,
  seesAgentItem,
  stageTag,
  suggestedMeasureText,
  suggestionOf,
  suggestsKindOnly,
  WORK_SUGGEST_ACTION,
  type RetroSuggestion,
  type SuggestedTask,
} from "./suggestion";
import { REVIEW_IDS } from "@/lib/review/ids";
import { rulesWaiting } from "./rules/service";
import { RULES_HREF, rulesWaitingTitle } from "./rules/words";
import { SET_BY_MEASURE, WORK_LIMITS, type PlanStep, type WorkPlan, type WorkTask } from "./types";
import { dayOf } from "./words";

/**
 * Work in Review (ADR-0020, plan group 4): Checks due today (work_check_due), Ready to start
 * (work_ready) and Tasks Vizzy suggests (vizzy_chat), each section's `from` in
 * src/lib/review/summary.ts. Who sees which follows Work's view (decision 7): owners and a one
 * brand organisation's team see the whole organisation's, everyone else their own brand's. Members
 * see all three and act on them; nothing here is for admins only.
 *
 * With Work keys on (WORK_KEYS_ENABLED, K's Work slice), From your coding agents (work_agent)
 * holds, in this order: plans a coding agent asked a person to approve, decisions it drafted,
 * tasks it suggested, then the person's own Work keys about to expire. Each ask, draft and
 * suggestion shows to its key's person and the organisation's owners only (plan decision 13), and
 * a key about to expire to its person only. Everyone else who sees the task still finds a plan
 * ask on the task and its plan page, where they can decide. Suggestions and drafts wait in the
 * Review of the brand the key was made in (the agent_actions of that brand), read apart from
 * Vizzy's, so neither crowds the other out: Vizzy's list reads 60, leaves coding agents' rows out
 * and still shows 50. A coding agent's words are data shown as written, never instructions.
 *
 * From the weekly retro (work_retro, LOOPS_RETRO_ENABLED, learning loops step 6) holds the retro's
 * open cards in the session brand, for the people LOOPS_OPERATOR_EMAILS names only, as a person:
 * everyone else's Review, and its count, never reads them.
 *
 * Rules for your coding agents (work_rules, WORK_RULES_ENABLED, Work task 68) is one row that links
 * to the card on Work's Log while a rule waits, for the people who may keep one: the brand's admins
 * and its organisation's owners. The rules themselves are listed on that card only.
 *
 * The builders are pure; workReviewItems reads. Every read is soft: a region or a source that
 * doesn't answer leaves its rows out and never fails Review. A due measure's check is counted once,
 * when it first shows, as on the task page (not on the sidebar's count).
 */

/** The most rows each Work section shows. */
export const MAX_WORK_ITEMS = WORK_LIMITS.readyShown;
/** The most due measure checks one read counts. */
const COUNT_ON_READ = 10;
/** Vizzy's open suggestions: read 60 with Work keys on, coding agents' left out, and show at most 50. */
const VIZZY_READ = { keysOn: 60, keysOff: 50, shown: 50 } as const;
/** The most asked plans whose task's decisions one read reads, newest asked first. */
const ASK_READS = 20;

async function soft<T>(label: string, p: Promise<T>, fallback: T): Promise<T> {
  try {
    return await p;
  } catch (err) {
    console.warn(`[review] work ${label} failed:`, err instanceof Error ? err.message.slice(0, 200) : "unknown");
    return fallback;
  }
}

const brandWords = (multiBrand: boolean, brandName: string | null): string | null => (multiBrand ? (brandName ?? WORK_REVIEW_COPY.wholeBusiness) : null);

/** A due check: a measure's asks did it work, with what Work counted; a date or task check says why it is due. */
export function workCheckItem(o: { task: WorkTask; brandName: string | null; multiBrand: boolean; line: string | null; event?: EventLabel }): ReviewItem | null {
  const t = o.task;
  const c = t.check;
  if (!c) return null;
  const part = c.setBy === SET_BY_MEASURE ? partOf(t.measure, c.which ?? null) : null;
  const why = part ? measureCheckDetail(`${partLine(part, { event: o.event })} ${o.line ?? ""}`) : c.note || (c.kind === "after_task" ? WORK_COPY.afterTaskDone : WORK_COPY.checkDueText);
  const detail = [brandWords(o.multiBrand, o.brandName), why].filter(Boolean).join(" · ");
  return {
    id: `work_check:${t.id}`,
    kind: "work_check",
    title: `#${t.ref} ${t.title}`,
    detail,
    details: [detail],
    href: `/admin/work/${t.ref}`,
    action: WORK_REVIEW_COPY.open,
    work: { kind: "check", ref: t.ref, measure: part !== null, setAt: c.setAt },
  };
}

/** When a task last became To do: its newest status change to To do, else when it was added. */
function todoSince(t: WorkTask): string {
  return t.recent.find((r) => r.field === "status" && r.after === "todo")?.at ?? t.createdAt;
}

/** A To do task with nothing in its way: Start it, or open it. */
export function workReadyItem(o: { task: WorkTask; brandName: string | null; multiBrand: boolean; timeZone: string; shown?: number[] }): ReviewItem {
  const t = o.task;
  const detail = readyDetail({ stage: t.stage ? stageLabel(t.stage) : null, brand: brandWords(o.multiBrand, o.brandName), since: dayOf(todoSince(t), o.timeZone) });
  return {
    id: `work_ready:${t.id}`,
    kind: "work_ready",
    title: `#${t.ref} ${t.title}`,
    detail,
    href: `/admin/work/${t.ref}`,
    action: WORK_REVIEW_COPY.open,
    work: { kind: "ready", ref: t.ref, title: t.title, ...(o.shown ? { shown: o.shown } : {}) },
  };
}

/**
 * An open suggestion as its card: the task, where it came from, why, and how we'll know it worked.
 * Vizzy's is in Tasks Vizzy suggests; a coding agent's (`agent`: who sent it and its app) is in From
 * your coding agents, with the same buttons.
 */
export function workSuggestionItem(
  a: AgentAction,
  s: SuggestedTask,
  o: { multiBrand: boolean; brandName: string | null; ideaNames: ReadonlyMap<string, string>; agent?: { words: string; app: string } },
): ReviewItem | null {
  const from = fromWords(s.from);
  const base = o.agent
    ? a.state === "proposed"
      ? { id: agentActionReviewItemId(a.id), title: s.title, detail: [`From ${o.agent.words}`, from, s.why].filter(Boolean).join(" · "), action: WORK_REVIEW_COPY.editThenAdd }
      : null
    : agentActionReviewItem(a, { title: s.title, detail: [from, s.why].filter(Boolean).join(" · "), action: WORK_REVIEW_COPY.editThenAdd });
  if (!base) return null;
  const text = suggestedMeasureText(s);
  return {
    ...base,
    kind: o.agent ? "work_agent" : "work_suggestion",
    href: editThenAddHref(a.id),
    work: {
      kind: "suggestion",
      actionId: a.id,
      rev: a.rev,
      title: s.title,
      stage: stageTag(s.stage),
      brand: brandWords(o.multiBrand, o.brandName),
      ideas: ideaKeysOf(s.typedLinks)
        .map((k) => o.ideaNames.get(k))
        .filter((n): n is string => !!n),
      from,
      why: s.why,
      measure: text ? { text, why: s.proposed?.reason ?? null, ...(suggestsKindOnly(s) ? { kindOnly: true } : {}) } : null,
      editHref: editThenAddHref(a.id),
      ...(o.agent ? { agent: o.agent } : {}),
    },
  };
}

// --- From the weekly retro (LOOPS_RETRO_ENABLED) -----------------------------------------------

export { LOOPS_SECTION_HREF };
/** The most open retro cards one read takes: 3 a week, 3 open at once, and ones past their date until the sweep declines them. */
const RETRO_OPEN_READ = 10;

/**
 * A weekly retro card (learning loops step 6), for an operator: its task as it would be added, its
 * intent, the brand it is for, the week it came from, How we'll know it worked, and its evidence
 * in words, floored as the entry is, with people named when read. A card from counts across brands
 * links the Loops section. Null once decided.
 */
export function workRetroItem(a: AgentAction, r: RetroSuggestion, o: { brandName: string | null; orgName: string; names: Readonly<Record<string, string>>; me: string }): ReviewItem | null {
  const from = fromWords(r.task.from);
  const base = agentActionReviewItem(a, { title: r.task.title, detail: from, action: WORK_REVIEW_COPY.editThenAdd });
  if (!base) return null;
  const people = r.retro.who.filter((w) => w.kind === "person").map((w) => whoWords({ kind: "person", id: w.id }, o.me, o.names));
  const lines = [r.retro.why, ...(r.retro.signal === "read_worse" && people.length ? [`${people.join(", ")} read it Worse.`] : [])].filter((l) => l.trim().length > 0);
  const fleet = a.signals.some((x) => x.kind === "fleet_cell");
  return {
    ...base,
    kind: "work_retro",
    href: editThenAddHref(a.id),
    work: {
      kind: "retro",
      actionId: a.id,
      rev: a.rev,
      title: r.task.title,
      description: r.task.description,
      intent: r.retro.intent,
      brand: r.task.brandId === null ? WORK_REVIEW_COPY.wholeBusiness : (o.brandName ?? WORK_REVIEW_COPY.wholeBusiness),
      week: r.retro.week,
      measureWords: r.measureWords ?? suggestedMeasureText(r.task) ?? "",
      evidence: { lines, loopsHref: fleet ? LOOPS_SECTION_HREF : null },
      notice: cardNotice(o.orgName),
      editHref: editThenAddHref(a.id),
    },
  };
}

/**
 * The weekly retro's open cards in the session brand, for an operator acting as a person with the
 * switch on; none for anyone else, without reading.
 */
async function retroItems(ctx: TenantContext, scope: WorkScope, deps: WorkDeps): Promise<ReviewItem[]> {
  if (!isLoopsRetroOn() || !scope.operator || scope.actor.kind !== "person") return [];
  const open = await soft("retro", listOpenAgentActions(ctx, { action: RETRO_SUGGEST_ACTION, limit: RETRO_OPEN_READ, now: nowOf(deps).toISOString(), db: deps.regionDb?.(ctx.region) }), [] as AgentAction[]);
  const cards = open.flatMap((a) => {
    const r = retroSuggestionOf(a);
    // A card stays with the organisation it was made for, though its brand may have moved since.
    return r && retroCardFor(r, scope.organisationId) && seesBrand(scope, r.task.brandId) ? [{ a, r }] : [];
  });
  if (!cards.length) return [];
  const ids = cards.flatMap((x) => x.r.retro.who.flatMap((w) => (w.kind === "person" && w.id ? [w.id] : [])));
  const names = ids.length ? await soft("retro names", namesFor(scope, ids, deps), {} as Record<string, string>) : {};
  // Once added, a card's task is the organisation's whole business task (or the original's brand's): the notice names the organisation.
  const orgName = scope.organisationName ?? scope.session.name;
  return cards.map((x) => workRetroItem(x.a, x.r, { brandName: brandIn(scope, x.r.task.brandId)?.name ?? null, orgName, names, me: scope.userId })).filter((i): i is ReviewItem => i !== null);
}

// --- From your coding agents (WORK_KEYS_ENABLED) -----------------------------------------------

export { seesAgentItem };

/**
 * A plan a coding agent asked a person to approve, as its card: what it approves, and the whole
 * plan when it fits (12 lines and 1,200 characters at most). Longer, removed, or an outside page,
 * the card has Read the plan and no Approve. Null once a person chose on it.
 */
export function workPlanAskItem(o: { task: Pick<WorkTask, "id" | "ref" | "title">; link: PlanLinkState; plan: Pick<WorkPlan, "text" | "lines" | "removed"> | null; who: string }): ReviewItem | null {
  const { task, link, plan } = o;
  if (!link.step || !link.asked || link.decided) return null;
  const step: PlanStep = link.step;
  const version = versionWords(link.version);
  const approves = link.planId ? { planId: link.planId, version: link.version! } : link.url ? { url: link.url, ...(link.version ? { version: link.version } : {}), step } : null;
  if (!approves) return null;
  const readHref = planPageHref(task.ref, step, link.planId ? link.version : null);
  const text = link.planId && plan && !plan.removed && planFitsCard(plan) ? plan.text : null;
  const detail = planAskDetail({ step, version, lines: link.planId ? (plan?.lines ?? null) : null, who: o.who });
  return {
    id: `work_plan_ask:${task.id}:${step}`,
    kind: "work_agent",
    title: planAskTitle(step, task.ref, task.title),
    detail,
    href: readHref,
    action: WORK_REVIEW_COPY.readThePlan,
    work: { kind: "plan_ask", ref: task.ref, step, version, approves, text, readHref, ...(isWorkSignalsEnabled() ? { askWhy: true as const } : {}) },
  };
}

/** A decision a coding agent drafted, as its card: the question, its pick and reason, and the options to choose from. */
export function workAgentDraftItem(a: AgentAction, d: DecisionDraft, o: { taskTitle: string; who: string; app: string; mine?: boolean }): ReviewItem | null {
  if (a.state !== "proposed") return null;
  const picked = d.recommended ? d.options.find((x) => x.id === d.recommended!.option) : undefined;
  const openHref = decisionDraftHref(d.ref, a.id);
  const chat = isWorkSignalsEnabled() ? chatChoiceOf(d, { app: o.app, mine: o.mine === true }) : null;
  return {
    id: agentActionReviewItemId(a.id),
    kind: "work_agent",
    title: d.question,
    detail: agentDraftDetail({ ref: d.ref, title: o.taskTitle, who: o.who }),
    href: openHref,
    action: WORK_REVIEW_COPY.open,
    work: {
      kind: "agent_draft",
      actionId: a.id,
      rev: a.rev,
      ref: d.ref,
      question: d.question,
      options: d.options.map((x) => ({ id: x.id, label: x.label })),
      pick: picked && d.recommended ? { option: picked.id, line: agentPickLine(o.app, picked.label, d.recommended.reason) } : null,
      ...(chat ? { chat } : {}),
      openHref,
    },
  };
}

/** One of the person's own keys about to expire: "Your key Weekly report stops on 2 Dec. Make a new one.", with Open Work keys. */
export function workKeyExpiringItem(key: Pick<WorkKey, "id" | "name" | "app" | "access" | "expiresAt">, timeZone: string): ReviewItem {
  return {
    id: `work_key:${key.id}`,
    kind: "work_agent",
    title: keyExpiringTitle(key.name, dayOf(key.expiresAt, timeZone)),
    detail: `${WORK_KEY_APP_LABEL[key.app]} · ${WORK_KEY_ACCESS_LABEL[key.access]}`,
    href: WORK_KEYS_HREF,
    action: WORK_REVIEW_COPY.openWorkKeys,
    work: { kind: "key_expiring", keyId: key.id, href: WORK_KEYS_HREF },
  };
}

const WORK_KEYS_HREF = "/admin/work/keys";

/**
 * One of the person's own keys whose hook needs updating (decision S18): "Your hook on Laptop is
 * out of date, so its transcripts stopped on 2 Dec.", with the line that updates it.
 */
export function workHookItem(key: Pick<WorkKey, "id" | "name" | "hook" | "app">, timeZone: string, origin: string | null = platformOrigin() || null): ReviewItem | null {
  if (!key.hook) return null;
  // An Antigravity key's hook is updated with its own line (website builder slice 4).
  const antigravity = key.app === "antigravity";
  return {
    id: `work_hook:${key.id}`,
    kind: "work_agent",
    title: hookAlertTitle(key.hook.alert, key.name, dayOf(key.hook.at, timeZone)),
    detail: hookAlertDetail(origin, { antigravity }),
    href: WORK_KEYS_HREF,
    action: WORK_REVIEW_COPY.openWorkKeys,
    work: { kind: "hook_old", keyId: key.id, line: antigravity ? antigravityHookLine(origin) : hookUpdateLine(origin), href: WORK_KEYS_HREF },
  };
}

/**
 * The plans coding agents asked about on open tasks the person sees, that no person has chosen on
 * yet, for the key's person and the owners: the asking key named live, then the decisions of at
 * most 20 of those tasks, newest asked first, and each kept version's own record for its length
 * and text. A task whose decisions can't be read is left out.
 */
async function planAskItems(scope: WorkScope, open: readonly WorkTask[], deps: WorkDeps): Promise<ReviewItem[]> {
  const asked = open
    .flatMap((task) => task.typedLinks.flatMap((l) => (l.kind === "plan" && l.step && l.asked && l.asked.by.kind === "coding_agent" ? [{ task, at: l.asked.at, keyId: l.asked.by.id }] : [])))
    .sort((a, b) => b.at.localeCompare(a.at));
  if (!asked.length) return [];
  const keys = await keyWhoOf(asked.map((x) => x.keyId), deps.controlDb);
  const mine = asked.filter((x) => seesAgentItem(scope, x.keyId && Object.hasOwn(keys, x.keyId) ? keys[x.keyId]!.userId : null));
  const tasks = [...new Map(mine.map((x) => [x.task.id, x.task])).values()].slice(0, ASK_READS);
  const states = await mapLimit(tasks, 4, async (task) => {
    const decisions = await soft("plan decisions", listTaskDecisions(scope.organisationId, task.region, task.id, deps), null);
    if (!decisions) return [];
    return planLinkStates(task.typedLinks, decisions)
      .filter((l) => l.step && l.asked && l.asked.by.kind === "coding_agent" && !l.decided && seesAgentItem(scope, l.asked.by.id && Object.hasOwn(keys, l.asked.by.id) ? keys[l.asked.by.id]!.userId : null))
      .map((link) => ({ task, link }));
  });
  const waiting = states
    .flat()
    .sort((a, b) => b.link.asked!.at.localeCompare(a.link.asked!.at))
    .slice(0, MAX_WORK_ITEMS);
  if (!waiting.length) return [];
  const names = await namesFor(scope, Object.values(keys).map((k) => k.userId), deps);
  return (
    await mapLimit(waiting, 4, async ({ task, link }) => {
      const plan = link.planId ? await soft("plan version", getWorkPlan(scope.organisationId, link.planId, task.region, deps), null) : null;
      return workPlanAskItem({ task, link, plan, who: codingAgentWords(link.asked!.by.id, scope.userId, names, keys) });
    })
  ).filter((i): i is ReviewItem => i !== null);
}

/**
 * Coding agents' drafted decisions and suggestions waiting in the session brand, for the key's
 * person and the owners: every row on the list the limit counts (src/lib/work/waiting.ts), so a
 * person can always clear what holds agents back (Work task 41). The limit keeps it near 10 of each.
 * A draft whose task isn't among the open tasks still shows, named by its task's number, so it can
 * be answered or dismissed.
 */
async function agentActionItems(
  ctx: TenantContext,
  scope: WorkScope,
  o: { tasks: ReadonlyMap<string, WorkTask>; multiBrand: boolean },
  deps: WorkDeps,
): Promise<{ drafts: ReviewItem[]; suggestions: ReviewItem[] }> {
  const now = nowOf(deps).toISOString();
  const db = deps.regionDb?.(ctx.region);
  const [draftRows, suggestionRows] = await Promise.all([
    soft("agent drafts", waitingAgentDrafts(ctx, { now, db }), [] as WaitingDraft[]),
    soft("agent suggestions", waitingAgentSuggestions(ctx, { now, db }), [] as WaitingSuggestion[]),
  ]);
  const mineDrafts = draftRows.filter((x) => seesAgentItem(scope, x.key.userId));
  const titles = await draftTaskTitles(ctx, scope, mineDrafts, o.tasks, deps);
  const suggestions = suggestionRows.filter((x) => seesAgentItem(scope, x.key.userId));
  const keys: Record<string, KeyWho> = Object.fromEntries([...mineDrafts, ...suggestions].map((x) => [x.key.id, { app: x.key.app, userId: x.key.userId }]));
  const names = Object.keys(keys).length ? await namesFor(scope, Object.values(keys).map((k) => k.userId), deps) : {};
  const ideaNames = suggestions.some((x) => ideaKeysOf(x.s.typedLinks).length) ? await ideaNamesOf(scope, suggestions.map((x) => x.s), deps) : new Map<string, string>();
  const agentOf = (key: KeyWho & { id: string }) => ({ words: codingAgentWords(key.id, scope.userId, names, keys), app: WORK_KEY_APP_LABEL[key.app] });
  return {
    drafts: mineDrafts
      .map((x) => {
        const agent = agentOf(x.key);
        return workAgentDraftItem(x.a, x.d, { taskTitle: titles.get(x.a.id) ?? DRAFT_TASK_NOT_OPEN, who: agent.words, app: agent.app, mine: x.key.userId === scope.userId });
      })
      .filter((i): i is ReviewItem => i !== null),
    suggestions: suggestions
      .map((x) => workSuggestionItem(x.a, x.s, { multiBrand: o.multiBrand, brandName: brandIn(scope, x.s.brandId)?.name ?? null, ideaNames, agent: agentOf(x.key) }))
      .filter((i): i is ReviewItem => i !== null),
  };
}

/**
 * Each draft's task title, by the draft's id: from the open tasks Review already read, else one
 * read of a task that isn't open any more (done, dropped or moved), when the person sees it.
 */
async function draftTaskTitles(ctx: TenantContext, scope: WorkScope, drafts: readonly WaitingDraft[], open: ReadonlyMap<string, WorkTask>, deps: WorkDeps): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const missing: WaitingDraft[] = [];
  for (const x of drafts) {
    const t = open.get(x.d.taskId);
    if (t && t.ref === x.d.ref) out.set(x.a.id, t.title);
    else missing.push(x);
  }
  await mapLimit(missing, 4, async (x) => {
    const t = await getWorkTask(scope.organisationId, x.d.taskId, ctx.region, deps).catch(() => null);
    if (t && t.ref === x.d.ref && seesTask(scope, t)) out.set(x.a.id, t.title);
  });
  return out;
}

/**
 * The person's own live keys, made in a brand they see in Work: those whose hook needs updating,
 * then those with 7 days or fewer left. To them only, from the one read of their keys.
 */
async function ownKeyItems(scope: WorkScope, deps: WorkDeps): Promise<ReviewItem[]> {
  const now = nowOf(deps);
  const keys = (await soft("work keys", listWorkKeysByUser(scope.userId, deps.controlDb), [] as WorkKey[])).filter((k) => k.userId === scope.userId && brandIn(scope, k.brandId));
  const hooks = keys
    .filter((k) => k.hook && recordsSessions(k) && isLiveWorkKey(k, now))
    .sort((a, b) => b.hook!.at.localeCompare(a.hook!.at))
    .map((k) => workHookItem(k, brandIn(scope, k.brandId)!.timeZone))
    .filter((i): i is ReviewItem => i !== null);
  // An app that signed in (website builder 9) signs in again from the app: there's no key to make.
  const expiring = keys
    .filter((k) => isExpiringWorkKey(k, now) && !isSignInConnection(k))
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))
    .map((k) => workKeyExpiringItem(k, brandIn(scope, k.brandId)!.timeZone));
  return [...hooks, ...expiring];
}

/** The names of the ideas the suggestions name, read once each, in the brands the person sees. */
async function ideaNamesOf(scope: WorkScope, suggestions: readonly SuggestedTask[], deps: WorkDeps): Promise<Map<string, string>> {
  const keys = [...new Set(suggestions.flatMap((s) => ideaKeysOf(s.typedLinks)))].slice(0, 20);
  const out = new Map<string, string>();
  await mapLimit(keys, 4, async (key) => {
    const [brandId, ideaId] = key.split(":") as [string, string];
    const b = brandIn(scope, brandId);
    if (!b || !ideaId) return;
    try {
      const c = await forTenant({ tenantId: b.id, region: b.region, source: "system" }, deps.regionDb?.(b.region)).campaigns.getById(ideaId);
      if (c && !c.archivedAt) out.set(key, c.waitlistName);
    } catch {
      // Unread: the card leaves the idea out.
    }
  });
  return out;
}

/**
 * Work's Review rows for this person: due checks, ready tasks (each at most 10) and Vizzy's open
 * suggestions they see, and with Work keys on, From your coding agents (each kind at most 10).
 * `count: false` (the sidebar's count) leaves due measure checks uncounted.
 */
export async function workReviewItems(ctx: TenantContext, deps: WorkDeps & { count?: boolean } = {}): Promise<ReviewItem[]> {
  const r = await soft("scope", workScopeFor(ctx, deps), null);
  if (!r || !r.ok) return [];
  const scope = r.scope;
  const multiBrand = multiBrandOf(scope);
  const keysOn = isWorkKeysEnabled();
  const [checks, ready, open] = await Promise.all([
    soft("checks", dueChecks(scope, deps), { tasks: [] as WorkTaskView[], regionsDown: [] }),
    soft("ready", readyTasks(scope, deps), { tasks: [] as WorkTaskView[], regionsDown: [], open: [] as WorkTask[] }),
    soft(
      "suggestions",
      listOpenAgentActions(ctx, { action: WORK_SUGGEST_ACTION, limit: keysOn ? VIZZY_READ.keysOn : VIZZY_READ.keysOff, now: nowOf(deps).toISOString(), db: deps.regionDb?.(ctx.region) }),
      [] as AgentAction[],
    ),
  ]);

  let counted = 0;
  const dueViews = checks.tasks.slice(0, MAX_WORK_ITEMS);
  const dueTasks = await mapLimit(dueViews, 4, async (v) => {
    const c = v.task.check;
    if (deps.count === false || c?.setBy !== SET_BY_MEASURE || c.counted || counted >= COUNT_ON_READ) return v.task;
    counted += 1;
    return soft("count", countDueCheck(scope, v.task, deps), v.task);
  });
  const eventBrands = dueTasks.flatMap((t) => (countsProductEvent(t) ? [brandForTask(scope, t)].filter((b): b is WorkBrand => !!b) : []));
  const event = eventBrands.length ? await soft("labels", eventLabelsFor(eventBrands, deps), (() => undefined) as EventLabel) : undefined;
  const checkItems = dueTasks.map((t, i) => workCheckItem({ task: t, brandName: dueViews[i]!.brandName, multiBrand, line: checkLineOf(scope, t, event), event }));
  const readyViews = ready.tasks.slice(0, MAX_WORK_ITEMS);
  const shown = isPicksKeptEnabled() ? { shown: readyViews.map((v) => v.task.ref) } : {};
  const readyItems = readyViews.map((v) => workReadyItem({ task: v.task, brandName: v.brandName, multiBrand, timeZone: zoneForTask(scope, v.task), ...shown }));

  // Vizzy's suggestions only: a coding agent's waits in From your coding agents, read on its own.
  const mine = open
    .filter((a) => a.agent !== "coding_agent")
    .slice(0, VIZZY_READ.shown)
    .map((a) => ({ a, s: suggestionOf(a) }))
    .filter((x): x is { a: AgentAction; s: SuggestedTask } => x.s !== null && seesBrand(scope, x.s.brandId));
  const ideaNames = mine.some((x) => ideaKeysOf(x.s.typedLinks).length) ? await ideaNamesOf(scope, mine.map((x) => x.s), deps) : new Map<string, string>();
  const suggestionItems = mine.map((x) => workSuggestionItem(x.a, x.s, { multiBrand, brandName: brandIn(scope, x.s.brandId)?.name ?? null, ideaNames }));

  // From your coding agents (WORK_KEYS_ENABLED): plans asked, drafted decisions, suggestions, then keys about to expire.
  const agentItems = keysOn ? await soft("coding agents", codingAgentItems(ctx, scope, { open: ready.open, multiBrand }, deps), [] as ReviewItem[]) : [];
  // From the weekly retro (LOOPS_RETRO_ENABLED): operators only.
  const retro = await soft("retro cards", retroItems(ctx, scope, deps), [] as ReviewItem[]);
  // Rules for the brand's coding agents that wait (WORK_RULES_ENABLED): one row, for those who may keep one.
  const rules = isWorkRulesEnabled() && scope.canDelete ? rulesWaitingItem(await soft("rules", rulesWaiting(ctx, deps.regionDb?.(ctx.region)), 0)) : null;

  return [...checkItems, ...agentItems, ...readyItems, ...suggestionItems, ...retro, rules].filter((i): i is ReviewItem => i !== null);
}

/** The rules for the brand's coding agents that wait, as one row that opens the card on Work's Log. Pure. */
export function rulesWaitingItem(waiting: number): ReviewItem | null {
  if (!waiting) return null;
  return { id: REVIEW_IDS.workRules, kind: "work_rules", title: rulesWaitingTitle(waiting), detail: "Keep, edit or drop each one on Work's Log", href: RULES_HREF, action: "Read them" };
}

/** From your coding agents, in its order: plans asked, decisions drafted, tasks suggested, then the person's own keys: a hook to update, then keys about to expire. */
async function codingAgentItems(ctx: TenantContext, scope: WorkScope, o: { open: readonly WorkTask[]; multiBrand: boolean }, deps: WorkDeps): Promise<ReviewItem[]> {
  const tasks = new Map(o.open.map((t) => [t.id, t]));
  const [asks, actions, keys] = await Promise.all([
    soft("plan asks", planAskItems(scope, o.open, deps), [] as ReviewItem[]),
    agentActionItems(ctx, scope, { tasks, multiBrand: o.multiBrand }, deps),
    ownKeyItems(scope, deps),
  ]);
  return [...asks, ...actions.drafts, ...actions.suggestions, ...keys];
}
