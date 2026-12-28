import { generateJsonWithSchema } from "@/lib/agents/gemini";
import { aiUsage } from "@/lib/plans/meter";
import { brandWorkHome, getTenantById, getWorkSessionNote, listSummarisedSessionsOfBrand, listWorkRules, TenantValidationError } from "@/lib/tenant";
import { mergeLaneState, readBrandPointers, takeSessionRulesTurn } from "@/lib/tenant/loops";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { LaneState } from "@/lib/types/loopDay";
import { isWorkSessionLearningEnabled } from "@/lib/work/flags";
import { chatNames, cleanMessage, foundRefusalOf } from "@/lib/work/rules/clean";
import { askFor, FOUND_SCHEMA, foundFrom, ground, listedFor, saveFound, type ShownChat } from "@/lib/work/rules/learn";
import { newestThatFit, oneChatEach, ownMessages, type ChatSaid } from "@/lib/work/rules/messages";
import { namesHere } from "@/lib/work/rules/service";
import { RULE_LIMITS, RULE_STATES } from "@/lib/work/rules/types";
import { seenByWholeBrand, type WorkDeps } from "@/lib/work/scope";
import type { WorkSession } from "@/lib/work/sessions/types";
import { countLearnOutcome } from "../count";
import { brandMapOf, brandTermsOf } from "../editLoops/brandTerms";
import { brandLearnFacts, learnLogEntry, onceTenant, writeLearnLog, type LearnLogEntry, type LearnReason, type LearnResult, type TenantLoad } from "../learnLog";
import { LOOP_RULES } from "../registry";
import { dueToday } from "./daily";
import { DEADLINE_MARGIN_MS, takeCall, type LearnRun, type Synthesize } from "./votes";

/**
 * The rules learner (Work task 68, WORK_SESSION_LEARNING_ENABLED): once a week it reads what a
 * brand's people typed in their newest recorded chats and suggests the rules they repeat, on the
 * list on Work's Log, where an admin or owner keeps, edits or drops each. The loops lane runs it for
 * a brand on its usual visit (src/lib/loops/tick.ts).
 *
 * - When: 7 days after the last run that had an answer, once SESSION_RULES.fresh chats are new or
 *   have a newer summary. It looks at most once a day, and a failed run leaves the list as it was
 *   and looks again the next day. Never while a person paused it.
 * - Which chats: the brand's newest SESSION_RULES.chats with a summary, last active in the past
 *   SESSION_RULES.days. A chat on a task not everyone in the brand sees is left out, as everyone
 *   there reads what is suggested.
 * - What of them: only the messages the summary quotes from its person (./messages in
 *   src/lib/work/rules), with every name, link, address and figure out before a model sees them
 *   (./clean there). They are read for the one call and never kept.
 * - One model call, under loop_learn, within the run's budget and the copy's daily ceiling. Code
 *   checks what it rests on (./learn there).
 * - Each outcome that isn't a wait writes a loop_learn line and is counted in the week's shards.
 *   Words are never counted or logged.
 *
 * Server only.
 */

export const SESSION_RULES = {
  days: RULE_LIMITS.days,
  chats: RULE_LIMITS.sessions,
  /** Chats that are new, or have a newer summary, before it asks again. */
  fresh: 2,
  /** Enough to weigh the chats against each other, and within the call's time. */
  thinkingBudget: 1024,
} as const;

const DAY_MS = 86_400_000;
/** What its log lines name. */
const SCOPE = "work_rules";

type State = LaneState["sessionRules"];

/** Whether it is due: not looked at today, and 7 days since the last answer, by the day. Pure. */
export function sessionRulesDue(state: State, now: Date): boolean {
  if (!dueToday(state?.triedAt, now)) return false;
  if (!state?.at) return true;
  const day = (iso: string) => Math.floor(Date.parse(iso) / DAY_MS);
  return day(now.toISOString()) - day(state.at) >= LOOP_RULES.learnEveryDays;
}

export type SessionRulesOutcome =
  | { outcome: "learned"; suggested: number; rows: number }
  | { outcome: "refused"; reason: LearnReason; code?: string; rows: number }
  | { outcome: "waiting"; why: "switch" | "paused" | "day" | "chats"; rows: number };

export interface SessionRulesDeps {
  db?: FirestoreLike;
  controlDb?: FirestoreLike;
  now?: Date;
  clock?: () => number;
  synthesize?: Synthesize;
  lookup?: WorkDeps["lookup"];
  loadTenant?: TenantLoad;
  log?: (entry: LearnLogEntry) => Promise<void> | void;
}

/** The chats everyone in the brand sees: with no task, or only tasks they all see. A task that can't be read throws, so it looks again tomorrow. */
async function openToAll(ctx: TenantContext, sessions: readonly WorkSession[], work: WorkDeps): Promise<WorkSession[]> {
  const ids = [...new Set(sessions.flatMap((s) => s.taskIds))];
  if (!ids.length) return [...sessions];
  const view = await seenByWholeBrand(ctx, work);
  const seen = new Set((await Promise.all(ids.map(async (id) => ((await view.task(id)) ? [id] : [])))).flat());
  return sessions.filter((s) => s.taskIds.every((id) => seen.has(id)));
}

/**
 * What each chat's person typed, from its newest summary, and how many of `open` have one it can't be
 * read from. The others are read only to know their forks by: a chat that shares its words with one
 * not everyone sees is left out with it, where that one's summary is among these. A read that fails
 * throws, and it looks again tomorrow.
 */
async function readChats(organisationId: string, sessions: readonly WorkSession[], open: ReadonlySet<string>, region: TenantContext["region"], work: WorkDeps): Promise<{ chats: ChatSaid[]; unread: number }> {
  let unread = 0;
  const said = await Promise.all(
    sessions.map(async (s): Promise<ChatSaid[]> => {
      const note = await getWorkSessionNote(organisationId, s.notes.summaryId!, region, work).catch((err: unknown) => {
        // One stored in a shape it can't read stays that way, so it never stops the rest.
        if (err instanceof TenantValidationError) return null;
        throw err;
      });
      // A summary someone removed the text of is theirs to take away, not one it couldn't read.
      if (note?.textRemoved) return [];
      const messages = note ? ownMessages(note.text) : null;
      if (!messages && open.has(s.id)) unread += 1;
      return messages ? [{ ids: [s.id], by: s.userId, startedAt: s.startedAt, lastAt: s.lastAt, messages }] : [];
    }),
  );
  return { chats: oneChatEach(said.flat()).filter((c) => c.ids.every((id) => open.has(id))), unread };
}

/** One visit to one brand. Never throws: a failure is an outcome, counted and logged, and the list stays as it was. */
export async function runSessionRulesLearner(ctx: TenantContext, run: LearnRun, deps: SessionRulesDeps = {}): Promise<SessionRulesOutcome> {
  const now = deps.now ?? new Date();
  const clock = deps.clock ?? Date.now;
  const db = deps.db;
  const work: WorkDeps = { ...(db ? { regionDb: () => db } : {}), ...(deps.controlDb ? { controlDb: deps.controlDb } : {}), ...(deps.lookup ? { lookup: deps.lookup } : {}) };
  const loadTenant = onceTenant(deps.loadTenant ?? ((id) => getTenantById(id, deps.controlDb)));
  let rows = 0;
  // Once it has the day's turn, a look that fails is kept as one, so the card says so.
  let looked = false;

  const log = async (result: LearnResult, chats?: number) => {
    const facts = await brandLearnFacts(ctx, loadTenant).catch(() => ({ plan: "none" as const, granted: null, grantedOnly: false, region: ctx.region, agentRegion: null }));
    await (deps.log ?? writeLearnLog)(learnLogEntry("loop_learn", ctx.tenantId, facts, result, chats, SCOPE));
    await countLearnOutcome(ctx, "work_rules", result.outcome === "learned" ? "learned" : result.reason, { db, now });
  };
  const refused = async (reason: LearnReason, code?: string): Promise<SessionRulesOutcome> => {
    if (looked && (reason === "error" || reason === "budget")) await mergeLaneState(ctx, { sessionRules: { failedAt: now.toISOString() } }, db).catch(() => undefined);
    await log({ outcome: "skipped", reason, ...(code ? { code } : {}) });
    return { outcome: "refused", reason, ...(code ? { code } : {}), rows };
  };
  const waiting = (why: "switch" | "paused" | "day" | "chats"): SessionRulesOutcome => ({ outcome: "waiting", why, rows });

  if (!isWorkSessionLearningEnabled()) return waiting("switch");
  try {
    if ((await readBrandPointers(ctx, db)).pause?.session_rules) return waiting("paused");
    // Out of time or calls before it began: the day's turn is left for the next visit.
    if (run.deadlineMs - clock() < LOOP_RULES.learnStartMs) return await refused("budget", "time");
    if (run.callsLeft <= 0 || run.dayLeft <= 0) return await refused("budget", run.dayLeft <= 0 ? "day" : "run");
    const was = await takeSessionRulesTurn(ctx, now, (s) => sessionRulesDue(s, now), db);
    if (!was) return waiting("day");
    looked = true;

    const tenant = await loadTenant(ctx.tenantId);
    const home = tenant ? await brandWorkHome(tenant, deps.controlDb) : null;
    if (!tenant || !home) return waiting("chats");
    const found = await listSummarisedSessionsOfBrand(home, ctx.tenantId, ctx.region, { now, days: SESSION_RULES.days, limit: SESSION_RULES.chats }, work);
    rows += found.rows.length;
    const read = found.rows.map((s) => s.notes.summaryId!);
    if (read.filter((id) => !was.read?.includes(id)).length < SESSION_RULES.fresh) return waiting("chats");

    const open = await openToAll(ctx, found.rows, work);
    const { chats, unread } = await readChats(home, found.rows, new Set(open.map((s) => s.id)), ctx.region, work);
    const counts = { chats: chats.length, unread: unread + found.unsummarised + found.unreadable, countedAt: now.toISOString() };
    if (chats.length < SESSION_RULES.fresh) {
      await mergeLaneState(ctx, { sessionRules: counts }, db);
      return waiting("chats");
    }

    const [team, map, lists] = await Promise.all([
      namesHere({ ctx, organisationId: tenant.organisationId ?? null, people: [...new Set(chats.map((c) => c.by))] }, work),
      brandMapOf(ctx, db),
      Promise.all(RULE_STATES.map((s) => listWorkRules(ctx, s, db))),
    ]);
    const who = { team, own: [tenant.tenantName, ...brandTermsOf(map)] };
    const newest = chats.map((c) => newestThatFit(c.messages));
    const names = chatNames(newest, who);
    const shown: ShownChat[] = chats.map(({ messages: _messages, ...c }, i) => ({ ...c, shown: newest[i]!.map((m) => cleanMessage(m, names)) }));
    const all = lists.flat();
    const listed = listedFor(all);

    const left = run.deadlineMs - clock();
    if (left < LOOP_RULES.learnStartMs) return await refused("budget", "time");
    if (!takeCall(run)) return await refused("budget", run.dayLeft <= 0 ? "day" : "run");
    const timeoutMs = Math.min(LOOP_RULES.learnCallMs, left - DEADLINE_MARGIN_MS);
    const started = clock();
    const text = await (
      deps.synthesize ??
      ((p, o) => generateJsonWithSchema(p, { schema: FOUND_SCHEMA, timeoutMs: o.timeoutMs, temperature: 0.2, thinkingBudget: SESSION_RULES.thinkingBudget, usage: o.usage }))
    )(askFor(shown, listed), { timeoutMs, usage: aiUsage(ctx, "loop_learn") }).catch(() => null);
    if (text === null) return await refused("error", clock() - started >= timeoutMs - 50 ? "deadline" : "model");
    const answer = foundFrom(text);
    if (!answer) return await refused("error", "answer");

    const got = ground(answer, { tenantId: ctx.tenantId, chats: shown, listed, all, refuses: (words) => foundRefusalOf(words, names, who) !== null });
    // As many as one run reads: there may be older ones in the window it didn't get to.
    const reach = found.rows.length >= SESSION_RULES.chats ? found.rows.at(-1)!.lastAt : new Date(now.getTime() - SESSION_RULES.days * DAY_MS).toISOString();
    const { suggested } = await saveFound(ctx, got, { chats: shown, all, now, reach }, db);
    await mergeLaneState(ctx, { sessionRules: { at: now.toISOString(), read, ...counts } }, db);
    if (suggested > 0) {
      await log({ outcome: "learned", via: "chats" }, shown.length);
      return { outcome: "learned", suggested, rows };
    }
    // Nothing new is a good answer: the counts on the rules already listed are fresh all the same.
    return got.refused > 0 ? await refused("trust", "name") : await refused("floor", got.known.size > 0 ? "nothing_new" : "nothing_repeats");
  } catch (err) {
    console.warn(`[loops] the rules learner failed for ${ctx.tenantId}`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return refused("error", "read").catch(() => ({ outcome: "refused", reason: "error", code: "read", rows }));
  }
}
