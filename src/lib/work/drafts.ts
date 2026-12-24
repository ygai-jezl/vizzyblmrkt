import { createHash } from "node:crypto";
import { z } from "zod";
import { findWorkTaskByRef, listTaskDecisions, newWorkLogId, proposeAgentAction, transitionAgentAction } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { deterministicAgentActionId } from "@/lib/crm/identifiers";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { forgetReviewCount } from "@/lib/review/summary";
import { agentDedupeKey, isAgentActionId, type AgentAction, type AgentActionId } from "@/lib/types/agentAction";
import type { Made } from "@/lib/types/loopStamp";
import {
  decisionDraftHref,
  CHAT_CHOICE_COPY,
  decisionDraftOf,
  DecisionDraftSchema,
  DRAFT_DAYS,
  editedLogFields,
  logDraftOf,
  LogDraftSchema,
  optionOf,
  WORK_DECISION_DRAFT_ACTION,
  WORK_LOG_DRAFT_ACTION,
  type DecisionDraft,
  type LogDraft,
} from "./draft";
import type { DecisionBody, LogEntryBody } from "./inputs";
import { addLogEntry } from "./log";
import { invalidInput, ok, refuse, type WorkRefused, type WorkResult } from "./result";
import { draftDismissedLine } from "./reviewCards";
import { dayIn } from "./schedule";
import { WORK_KEY_APP_LABEL } from "./keys/types";
import { seesAgentItem } from "./suggestion";
import { waitingAgentDrafts } from "./waiting";
import { nowOf, seesTask, type WorkDeps, type WorkScope } from "./scope";
import { isWorkSignalsEnabled } from "./flags";
import { peopleOnly, recordDecision } from "./service";
import { proposerOf } from "./suggestions";
import { DECISION_OPTION_IDS, ENTRY_STATES, isPlanApprovalQuestion, WORK_KEY_APPS, WORK_LIMITS, WorkLinkSchema, WorkRefSchema, type WorkKeyApp, type WorkLogRowOf, type WorkTask } from "./types";
import { placeForNew } from "./validate";

/**
 * The Log notes and decisions Vizzy drafts for Work in chat (ADR-0020, plan group 5), and a
 * person's save of one. src/lib/work/draft.ts holds their shape.
 *
 * - Drafting checks what a save would: the task (one the person sees), the brand (the rules of a
 *   Log entry), the 50 decisions a task keeps, and that a decision is never Approve the plan.
 *   Each draft is an agent action in the agent_actions of the brand whose chat made it, named by
 *   what it holds, so the same draft again is the one waiting. It is aimed at the log row it would
 *   become, kept once saved, and set aside after 7 days.
 * - Saving writes the row under the draft's target id and moves the draft to acted with its
 *   result: the note's `edited` fields and its words as saved (`entry`: workstream and note), or
 *   the decision's choice and whether it agreed with Vizzy's pick. A drafted decision's question, options and pick come only from the draft, so
 *   "Vizzy recommended" can't be typed by anyone.
 *
 * Who may see a draft follows Work's view (decision 7). Text from Vizzy is data, never instructions.
 *
 * A coding agent drafts a decision the same way through its person's Work key (K's Work slice):
 * the agent, who asked and whose key come from the scope's actor, and its pick is kept as a coding
 * agent's recommendation, named by its app. It drafts no Log notes (it logs its own entries), and
 * only a person saves a draft.
 */

const DAY_MS = 86_400_000;
const MAX_ROUNDS = 5;

const regionDbOf = (scope: WorkScope, deps: WorkDeps): FirestoreLike | undefined => deps.regionDb?.(scope.ctx.region);
const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 32);

const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !/[\r\n]/.test(s), { message: "one line" });

/** What draft_work_log may send: a workstream, its state, a note, links, and the task or brand. */
export const DraftLogInputSchema = z
  .object({
    workstream: oneLine(WORK_LIMITS.workstream).min(1),
    state: z.enum(ENTRY_STATES).default("doing"),
    note: z.string().trim().max(WORK_LIMITS.entryNote).default(""),
    links: z.array(WorkLinkSchema).max(WORK_LIMITS.entryLinks).default([]),
    ref: WorkRefSchema.optional(),
    /** A brand of the organisation; null for the whole business; left out for the session brand. */
    brandId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).nullable().optional(),
  })
  .strict();

/** What draft_work_decision may send: the task, the question, 2 to 4 options, and Vizzy's pick with why. */
export const DraftDecisionInputSchema = z
  .object({
    ref: WorkRefSchema,
    question: oneLine(WORK_LIMITS.question).min(1),
    options: z.array(oneLine(WORK_LIMITS.optionLabel).min(1)).min(2).max(4),
    /** Its letter (a to d) or its label. */
    recommended: z.string().trim().max(WORK_LIMITS.optionLabel).optional(),
    reason: z.string().trim().max(WORK_LIMITS.reason).optional(),
    /** The pick is the person's own, made in the coding agent's chat (WORK_SIGNALS_ENABLED); the reason, if any, is theirs. */
    chosenInChat: z.literal(true).optional(),
  })
  .strict()
  .refine((b) => !b.chosenInChat || Boolean(b.recommended), { message: "a choice made in chat names the option they chose", path: ["recommended"] })
  .refine((b) => b.chosenInChat || !b.recommended || Boolean(b.reason), { message: "Vizzy's pick needs its reason", path: ["reason"] });

export interface Drafted<T> {
  outcome: "created" | "open";
  action: AgentAction;
  draft: T;
}

/**
 * Propose a draft under the first round of its key that isn't set aside: the same draft waiting
 * answers "open". `made` is the stamp Vizzy's route read (vizzy_chat), kept only with
 * LOOPS_ENABLED on, so a person's save counts once against it where the draft closes.
 */
async function proposeDraft<T extends object>(
  scope: WorkScope,
  o: { action: string; key: (round: number) => string; proposal: Record<string, unknown>; draft: T; made?: Made; reviewHref?: (id: AgentActionId) => string },
  deps: WorkDeps,
): Promise<WorkResult<Drafted<T>>> {
  const now = nowOf(deps);
  const db = regionDbOf(scope, deps);
  const from = proposerOf(scope);
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const dedupeKey = o.key(round);
    const id = deterministicAgentActionId(scope.ctx.tenantId, dedupeKey);
    const earlier = await getAgentAction(scope.ctx, id, { db });
    if (earlier) {
      if (earlier.state === "proposed" && earlier.expiresAt > now.toISOString()) return ok({ outcome: "open", action: earlier, draft: o.draft });
      // Saved, or set aside: the same words again are a new draft.
      continue;
    }
    const made = await proposeAgentAction(
      scope.ctx,
      {
        dedupeKey,
        agent: from.agent,
        action: o.action,
        // The id the log row takes once a person saves it.
        target: { type: "work_log", id: newWorkLogId() },
        personId: null,
        // A coding agent's names its key, so Review knows whose agent asked.
        proposal: { ...o.proposal, ...(from.key ? { key: from.key } : {}) },
        basis: null,
        signals: [],
        // Vizzy's is opened from the chat's card, not listed in Review; a coding agent's waits in
        // Review's From your coding agents for its key's person and the owners.
        review: from.key && o.reviewHref ? { kind: "work_agent", href: o.reviewHref(id) } : null,
        requestedBy: from.requestedBy,
        expiresAt: new Date(now.getTime() + DRAFT_DAYS * DAY_MS).toISOString(),
        // What Vizzy drafted stays beside what the person saved.
        clearDetailsOnClose: false,
        ...(o.made ? { made: o.made } : {}),
        at: now.toISOString(),
      },
      { db },
    );
    if (made.outcome === "decided") continue;
    return ok({ outcome: made.outcome, action: made.action, draft: o.draft });
  }
  return refuse("draft_decided");
}

/** The task with this ref, when the person sees it. */
async function seenTask(scope: WorkScope, ref: number, deps: WorkDeps): Promise<WorkTask | null> {
  const { task } = await findWorkTaskByRef(scope.organisationId, ref, deps);
  return task && seesTask(scope, task) ? task : null;
}

/** Draft a Log note for today (draft_work_log): checked as the entry would be, kept until a person saves it. `made`: what made it. */
export async function draftWorkLog(scope: WorkScope, input: unknown, deps: WorkDeps = {}, made?: Made): Promise<WorkResult<Drafted<LogDraft>>> {
  const people = peopleOnly(scope);
  if (people) return people;
  const parsed = DraftLogInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error.issues);
  const b = parsed.data;
  let taskId: string | null = null;
  let brandId: string | null;
  if (b.ref !== undefined) {
    const task = await seenTask(scope, b.ref, deps);
    if (!task) return refuse("not_found");
    taskId = task.id;
    brandId = task.brandId;
  } else {
    const place = placeForNew(scope, b.brandId === undefined ? scope.session.id : b.brandId);
    if ("error" in place) return place;
    brandId = place.brandId;
  }
  const draft = LogDraftSchema.parse({ workstream: b.workstream, state: b.state, note: b.note, links: b.links, taskId, ref: taskId ? b.ref : null, brandId });
  const day = dayIn(nowOf(deps), scope.session.timeZone);
  return proposeDraft(
    scope,
    { action: WORK_LOG_DRAFT_ACTION, key: (r) => agentDedupeKey(WORK_LOG_DRAFT_ACTION, brandId ?? "whole_business", digest(draft), day, `r${r}`), proposal: { entry: draft }, draft, ...(made ? { made } : {}) },
    deps,
  );
}

/**
 * Draft a decision on a task (draft_work_decision): the question, 2 to 4 options and Vizzy's pick
 * with why. Approve the plan is never drafted: that gate stays with people. `made`: what made it.
 */
export async function draftWorkDecision(scope: WorkScope, input: unknown, deps: WorkDeps = {}, made?: Made): Promise<WorkResult<Drafted<DecisionDraft>>> {
  if (input && typeof input === "object" && typeof (input as { question?: unknown }).question === "string" && isPlanApprovalQuestion((input as { question: string }).question)) return refuse("plan_drafted");
  if (input && typeof input === "object" && "plan" in input) return refuse("plan_drafted");
  const parsed = DraftDecisionInputSchema.safeParse(input);
  if (!parsed.success) return invalidInput(parsed.error.issues);
  const b = parsed.data;
  const task = await seenTask(scope, b.ref, deps);
  if (!task) return refuse("not_found");
  const decisions = await listTaskDecisions(scope.organisationId, task.region, task.id, deps);
  if (decisions.length >= WORK_LIMITS.decisions) return refuse("decisions_full");
  const options = b.options.map((label, i) => ({ id: DECISION_OPTION_IDS[i]!, label }));
  // Only a coding agent has a chat to choose in, and only while Work keeps the signal.
  if (b.chosenInChat && (scope.actor.kind !== "coding_agent" || !isWorkSignalsEnabled())) return invalidInput([{ path: ["chosenInChat"], message: "Unrecognized key" }]);
  let recommended: DecisionDraft["recommended"] = null;
  let chat: DecisionDraft["chat"];
  if (b.recommended) {
    const option = optionOf(options, b.recommended);
    if (!option) return refuse("pick_unknown");
    if (b.chosenInChat) chat = { option, why: b.reason || null };
    else recommended = { option, reason: b.reason! };
  }
  const draft = DecisionDraftSchema.safeParse({ taskId: task.id, ref: task.ref, question: b.question, options, recommended, ...(chat ? { chat } : {}) });
  if (!draft.success) return invalidInput(draft.error.issues);
  // A choice made in chat is one person's own: the same words from another person's agent are another draft.
  const whose = chat ? [scope.userId] : [];
  const drafted = await proposeDraft(
    scope,
    {
      action: WORK_DECISION_DRAFT_ACTION,
      key: (r) => agentDedupeKey(WORK_DECISION_DRAFT_ACTION, task.id, digest(draft.data), ...whose, `r${r}`),
      proposal: { decision: draft.data },
      draft: draft.data,
      ...(made ? { made } : {}),
      reviewHref: (id) => decisionDraftHref(task.ref, id),
    },
    deps,
  );
  if (drafted.ok && chat) await setAsideAnswered(scope, drafted.value.action.id, draft.data, deps);
  return drafted;
}

/** The same question with the same options, whatever their order, case or spacing. */
const questionKey = (d: Pick<DecisionDraft, "taskId" | "question" | "options">): string => {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return JSON.stringify([d.taskId, norm(d.question), d.options.map((o) => norm(o.label)).sort()]);
};

/**
 * The person answered in chat, so what their agents drafted earlier on the same question is set
 * aside (superseded): one card a question, and nothing left to choose against the answer. Another
 * person's drafts stay. Soft: a draft that can't be moved now waits, as it did.
 */
async function setAsideAnswered(scope: WorkScope, kept: AgentActionId, answered: DecisionDraft, deps: WorkDeps): Promise<void> {
  const db = regionDbOf(scope, deps);
  const at = nowOf(deps).toISOString();
  try {
    for (const { a, d, key } of await waitingAgentDrafts(scope.ctx, { now: at, db })) {
      if (a.id === kept || key.userId !== scope.userId || questionKey(d) !== questionKey(answered)) continue;
      await transitionAgentAction(scope.ctx, a.id, { to: "declined", reason: "superseded", by: { type: "agent", id: "coding_agent" }, at, expectRev: a.rev, clearDetails: false }, { db });
    }
  } catch (err) {
    console.warn(`[work] setting aside an answered draft failed: ${err instanceof Error ? err.name : "error"}`);
  }
}

// --- Reading and saving ------------------------------------------------------------------------

export interface OpenDraft<T> {
  actionId: AgentActionId;
  rev: number;
  /** The log row's id it becomes. */
  rowId: string;
  draft: T;
  /** Who drafted it: Vizzy, or a coding agent with its key's app. */
  by: { kind: "vizzy" } | { kind: "coding_agent"; app: WorkKeyApp; userId?: string };
}

/** Who drafted an action: a coding agent with the app its key names, else Vizzy. Null for a coding agent's with no key. */
function drafterOf(a: AgentAction): OpenDraft<unknown>["by"] | null {
  if (a.agent !== "coding_agent") return { kind: "vizzy" };
  const key = (a.proposal as { key?: { app?: unknown; userId?: unknown } } | null)?.key;
  const app = key?.app;
  if (typeof app !== "string" || !(WORK_KEY_APPS as readonly string[]).includes(app)) return null;
  return { kind: "coding_agent", app: app as WorkKeyApp, ...(typeof key!.userId === "string" ? { userId: key!.userId } : {}) };
}

/**
 * Whether the person may see a draft that holds a choice made in chat: what someone said in their
 * own chat, before they recorded it, is for them and the owners, as its card in Review is. Any
 * other draft follows its task.
 */
export function seesChatDraft(scope: Pick<WorkScope, "owner" | "userId">, d: object, keyUserId: string | null): boolean {
  return !("chat" in d) || d.chat === undefined || seesAgentItem(scope, keyUserId);
}

/** An open draft of this kind the person sees, or why not. */
async function openDraft<T extends { brandId?: string | null; taskId?: string | null }>(
  scope: WorkScope,
  id: string,
  of: (a: AgentAction) => T | null,
  deps: WorkDeps,
  sees: (d: T) => Promise<boolean>,
): Promise<{ ok: true; open: OpenDraft<T> } | WorkRefused> {
  if (!isAgentActionId(id)) return refuse("draft_missing");
  const action = await getAgentAction(scope.ctx, id, { db: regionDbOf(scope, deps) });
  const draft = action ? of(action) : null;
  const by = action ? drafterOf(action) : null;
  if (!action || !draft || !by || action.target.type !== "work_log" || (by.kind === "coding_agent" && !seesChatDraft(scope, draft, by.userId ?? null)) || !(await sees(draft))) return refuse("draft_missing");
  if (action.state !== "proposed" || action.expiresAt <= nowOf(deps).toISOString()) return refuse("draft_decided");
  return { ok: true, open: { actionId: action.id, rev: action.rev, rowId: action.target.id, draft, by } };
}

const seesLogDraft = (scope: WorkScope, deps: WorkDeps) => async (d: LogDraft) => {
  if (d.ref !== null) return (await seenTask(scope, d.ref, deps))?.id === d.taskId;
  return scope.view === "organisation" || d.brandId === scope.session.id;
};

const seesDecisionDraft = (scope: WorkScope, deps: WorkDeps) => async (d: DecisionDraft) => (await seenTask(scope, d.ref, deps))?.id === d.taskId;

/** A drafted note for the Log box, or why it can't be saved. */
export async function readLogDraft(scope: WorkScope, id: string, deps: WorkDeps = {}): Promise<WorkResult<OpenDraft<LogDraft>>> {
  const r = await openDraft(scope, id, logDraftOf, deps, seesLogDraft(scope, deps));
  return r.ok ? ok(r.open) : r;
}

/** A drafted decision for its task's page, or why it can't be saved. */
export async function readDecisionDraft(scope: WorkScope, id: string, deps: WorkDeps = {}): Promise<WorkResult<OpenDraft<DecisionDraft>>> {
  const r = await openDraft(scope, id, decisionDraftOf, deps, seesDecisionDraft(scope, deps));
  return r.ok ? ok(r.open) : r;
}

const by = (scope: WorkScope) => ({ type: "member" as const, id: scope.userId });

/**
 * Save a note Vizzy drafted, as the person left it in the Log box: the entry (tool
 * draft_work_log) and the draft's move to acted, with the fields they changed.
 */
export async function saveLogDraft(scope: WorkScope, body: LogEntryBody & { draft: { id: string; rev: number } }, deps: WorkDeps = {}): Promise<WorkResult<{ row: WorkLogRowOf<"entry"> }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  const r = await openDraft(scope, body.draft.id, logDraftOf, deps, seesLogDraft(scope, deps));
  if (!r.ok) return r;
  const { open } = r;
  if (open.rev !== body.draft.rev) return refuse("draft_changed");
  const { draft: _draft, ...entry } = body;
  return addLogEntry(scope, entry, deps, {
    draft: {
      rowId: open.rowId,
      tool: "draft_work_log",
      accept: {
        id: open.actionId,
        by: by(scope),
        expectRev: open.rev,
        // The note's words as saved beside what Vizzy drafted, as a suggestion's result keeps the
        // task as added: what an edits learner compares (the Work edit loop, Work task 55).
        result: (row) => {
          const e = row as WorkLogRowOf<"entry">;
          return { logId: e.id, edited: editedLogFields(open.draft, e), entry: { workstream: e.workstream, note: e.note } };
        },
      },
    },
  });
}

/**
 * Choose on a decision Vizzy or a coding agent drafted: the question, the options and the pick
 * come from the draft, the choice and why from the person. The row (tool draft_work_decision)
 * keeps the pick as its recommendation (a coding agent's named by its app), so `agreed` is worked
 * out; the draft moves to acted with the choice. When the draft holds the person's own choice made
 * in chat and that same person records it, the row says so and keeps why they said they chose it.
 */
export async function saveDecisionDraft(scope: WorkScope, body: DecisionBody & { draft: { id: string; rev: number } }, deps: WorkDeps = {}): Promise<ReturnType<typeof recordDecision>> {
  const people = peopleOnly(scope);
  if (people) return people;
  if (body.plan) return refuse("plan_recommended");
  const r = await openDraft(scope, body.draft.id, decisionDraftOf, deps, seesDecisionDraft(scope, deps));
  if (!r.ok) return r;
  const { open } = r;
  if (open.rev !== body.draft.rev) return refuse("draft_changed");
  if (!body.chosen) return refuse("draft_choice");
  const d = open.draft;
  const inChat = isWorkSignalsEnabled() && d.chat !== undefined && d.chat.option === body.chosen && open.by.kind === "coding_agent" && open.by.userId === scope.userId;
  const why = body.why || (inChat ? d.chat!.why : null);
  return recordDecision(
    scope,
    { ref: body.ref, question: d.question, options: d.options.map((o) => o.label), chosen: body.chosen, ...(why ? { why } : {}), ...(body.replaces ? { replaces: body.replaces } : {}) },
    deps,
    {
      recommended: d.recommended
        ? { option: d.recommended.option, by: open.by.kind === "vizzy" ? { kind: "vizzy" } : { kind: "coding_agent", name: WORK_KEY_APP_LABEL[open.by.app] }, reason: d.recommended.reason }
        : null,
      ...(inChat ? { chosenIn: "chat" as const } : {}),
      draft: {
        rowId: open.rowId,
        taskId: d.taskId,
        tool: "draft_work_decision",
        accept: {
          id: open.actionId,
          by: by(scope),
          expectRev: open.rev,
          result: (row) => {
            const dec = (row as WorkLogRowOf<"decision">).decision;
            return { logId: row.id, chosen: dec.chosen?.option ?? null, agreed: dec.agreed };
          },
        },
      },
    },
  );
}

/**
 * Dismiss a drafted decision (WORK_KEYS_ENABLED; Review's From your coding agents shows a coding
 * agent's): nothing is recorded on the task, and the draft is declined with the person who
 * dismissed it, keeping what was drafted. Only a person dismisses one, on a task they see, as it
 * was when they saw it.
 */
export async function dismissDecisionDraft(scope: WorkScope, input: { actionId: string; rev: number }, deps: WorkDeps = {}): Promise<WorkResult<{ line: string }>> {
  const people = peopleOnly(scope);
  if (people) return people;
  const r = await openDraft(scope, input.actionId, decisionDraftOf, deps, seesDecisionDraft(scope, deps));
  if (!r.ok) return r;
  const { open } = r;
  if (open.rev !== input.rev) return refuse("draft_changed");
  const moved = await transitionAgentAction(
    scope.ctx,
    open.actionId,
    { to: "declined", reason: "dismissed", by: by(scope), at: nowOf(deps).toISOString(), expectRev: input.rev, clearDetails: false },
    { db: regionDbOf(scope, deps) },
  );
  if (!moved.ok) return refuse(moved.error === "changed" ? "draft_changed" : moved.error === "not_found" ? "draft_missing" : "draft_decided");
  forgetReviewCount(scope.ctx.tenantId);
  return ok({ line: open.draft.chat && isWorkSignalsEnabled() ? CHAT_CHOICE_COPY.dismissed : draftDismissedLine(open.draft.ref) });
}
