import { changedWords } from "@/lib/content/editMeasures";
import { getAgentAction, listRecentAgentActionsKept } from "@/lib/ontology/agentActions";
import { LEARN_MIN_WORDS, PAIRS_READ_MAX } from "@/lib/raise/said/introPairs";
import { A_TEAM_MEMBER, teamMembersNow } from "@/lib/team/names";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isAgentActionId, type AgentAction } from "@/lib/types/agentAction";
import { logDraftOf, WORK_LOG_DRAFT_ACTION } from "@/lib/work/draft";
import { isWorkDraftLearningOn } from "@/lib/work/flags";
import { suggestionOf, WORK_SUGGEST_ACTION } from "@/lib/work/suggestion";
import { LOOP_RULES, WORK_SCOPES, type WorkScope } from "../registry";
import { articleNames, articleNamesSomeone, changedPassages, shownArticle, type ArticleNames } from "./articleText";
import { brandMapOf, brandTermsOf } from "./brandTerms";
import { WORK_FACTS } from "./facts";
import type { EditEvidence, EditLoop, EditPair, PreparedPairs } from "./types";

/**
 * Vizzy's Work drafts as an edit loop (Work task 55): the tasks Vizzy suggested that a person changed
 * before adding them (`work_task`), and the Log notes it drafted that a person changed before saving
 * them (`work_log`), each read from the brand's agent actions, acted ones of that kind, newest first
 * on the (tenantId, action, state, createdAt desc) index. A pair is what Vizzy wrote beside what the
 * person kept: a task's title and description from its suggestion and its result (the task as
 * added), a note's workstream and note from its draft and its result (the note as saved). Only
 * Vizzy's: a coding agent's suggestion or a weekly retro card never teaches it, and a kind of win,
 * a stage or a link a person picked is a pick, not words. Only the passages that changed reach the
 * model, cleaned as an article's are (./articleText.ts): the brand map's names stay, and every other
 * name, contact and figure goes. A current teammate's name goes as [person] however it is written,
 * as the brand's team is read for each learn. Server only.
 */

const ACTION_OF: Record<WorkScope, string> = { work_task: WORK_SUGGEST_ACTION, work_log: WORK_LOG_DRAFT_ACTION };

const isWorkScope = (scope: string): scope is WorkScope => (WORK_SCOPES as readonly string[]).includes(scope);

export interface WorkPair extends EditPair {
  scope: WorkScope;
  /** Who added or saved it. */
  by: string | null;
  /** What Vizzy wrote and what the person kept, one part to a paragraph. */
  original: string;
  final: string;
  wordsChanged: number;
}

/** The parts of a task or a note, one to a paragraph, empty ones left out. Pure. */
const paragraphs = (...parts: ReadonlyArray<unknown>): string =>
  parts
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean)
    .join("\n\n");

/** A suggestion's words as Vizzy wrote them and as the task was added, or null. */
function taskSides(a: AgentAction): { original: string; final: string } | null {
  const suggested = suggestionOf(a);
  const added = (a.result as { task?: { title?: unknown; description?: unknown } } | null)?.task;
  if (!suggested || !added || typeof added.title !== "string") return null;
  return { original: paragraphs(suggested.title, suggested.description), final: paragraphs(added.title, added.description) };
}

/** A Log draft's words as Vizzy wrote them and as the note was saved, or null (a note saved before saves kept its words). */
function noteSides(a: AgentAction): { original: string; final: string } | null {
  const drafted = logDraftOf(a);
  const saved = (a.result as { entry?: { workstream?: unknown; note?: unknown } } | null)?.entry;
  if (!drafted || !saved || typeof saved.workstream !== "string") return null;
  return { original: paragraphs(drafted.workstream, drafted.note), final: paragraphs(saved.workstream, saved.note) };
}

/** Vizzy's draft of the scope's kind that a person added or saved, as a pair, or null. */
export function workPairOf(a: AgentAction | null, scope: WorkScope): WorkPair | null {
  if (!a || a.agent !== "vizzy" || a.state !== "acted" || !a.actedAt || a.action !== ACTION_OF[scope]) return null;
  const sides = scope === "work_task" ? taskSides(a) : noteSides(a);
  if (!sides) return null;
  return { id: a.id, at: a.actedAt, scope, by: a.actedBy?.id ?? null, ...sides, wordsChanged: changedWords(sides.original, sides.final) };
}

const changed = (p: WorkPair | null): p is WorkPair => p !== null && p.wordsChanged > 0;

/** Vizzy's drafts of one scope a person changed, newest first, past the ones others wrote. */
async function readChanged(ctx: TenantContext, scope: WorkScope, db?: FirestoreLike): Promise<WorkPair[]> {
  const { rows } = await listRecentAgentActionsKept(ctx, { action: ACTION_OF[scope], state: "acted", limit: PAIRS_READ_MAX, keep: (a) => changed(workPairOf(a, scope)), ...(db ? { db } : {}) });
  return rows.map((a) => workPairOf(a, scope)).filter(changed);
}

/** The most team members whose names one learn reads, as teamMembersNow reads at most 100; the drafts' own people come first. */
const TEAM_MAX = 100;

/**
 * The brand's team by name: everyone with a membership row, and whoever added or saved these
 * drafts. A read that fails throws, so the learner tries again rather than learning with fewer
 * names known.
 */
async function teamNames(ctx: TenantContext, pairs: readonly WorkPair[], db?: FirestoreLike): Promise<string[]> {
  const rows = await forTenant(ctx, db).members.find({ limit: TEAM_MAX });
  const team = await teamMembersNow(ctx, [...pairs.map((p) => p.by), ...rows.map((r) => r.userId)], { ...(db ? { db } : {}), addresses: false });
  if (!team) throw new Error("team_names_unread");
  return Object.values(team.names).filter((n) => n !== A_TEAM_MEMBER);
}

/** The names for these pairs: the brand map's stay, the team's go as [person], and every other name goes. A failed read throws, so the learner tries again. */
async function namesFor(ctx: TenantContext, pairs: readonly WorkPair[], db?: FirestoreLike): Promise<ArticleNames> {
  const [map, team] = await Promise.all([brandMapOf(ctx, db), teamNames(ctx, pairs, db)]);
  return articleNames(
    pairs.flatMap((p) => [p.original, p.final]),
    brandTermsOf(map),
    team,
  );
}

async function prepare(ctx: TenantContext, pairs: readonly WorkPair[], db?: FirestoreLike): Promise<PreparedPairs<WorkPair>> {
  const names = await namesFor(ctx, pairs, db);
  const shown = pairs.map((p) => shownArticle(changedPassages(p.original, p.final), names, LOOP_RULES.workShownChars));
  return { kept: [...pairs], shown, namesSomeone: (text) => articleNamesSomeone(text, names) };
}

/** Each id must be this brand's draft by Vizzy of the scope's kind that a person changed; then no learning may name a name the drafts hold. */
async function readEvidence(ctx: TenantContext, scope: string, ids: readonly string[], db?: FirestoreLike): Promise<EditEvidence | { code: string }> {
  if (!isWorkScope(scope) || ids.some((id) => !isAgentActionId(id))) return { code: "evidence" };
  // getAgentAction reads through forTenant: another brand's id reads as missing. A failed read
  // throws, so the writer counts an error the learner tries again, never a refusal it remembers.
  const pairs = (await Promise.all(ids.map((id) => getAgentAction(ctx, id as AgentAction["id"], { db })))).map((a) => workPairOf(a, scope));
  if (!pairs.every(changed)) return { code: "evidence" };
  const evidence = pairs as WorkPair[];
  const names = await namesFor(ctx, evidence, db);
  const newestAt = evidence.reduce<string | null>((n, e) => (!n || e.at > n ? e.at : n), null);
  return { changed: evidence.length, newestAt, namesSomeone: (text) => articleNamesSomeone(text, names) };
}

export const WORK_EDIT_LOOP: EditLoop<WorkPair> = {
  ...WORK_FACTS,
  isOn: isWorkDraftLearningOn,
  readPairs: (ctx, scope, db) => (isWorkScope(scope) ? readChanged(ctx, scope, db) : Promise.resolve([])),
  changedEnough: (p) => p.wordsChanged >= LEARN_MIN_WORDS && changedPassages(p.original, p.final).length > 0,
  prepare,
  readEvidence,
  words: (scope) =>
    scope === "work_log"
      ? "notes Vizzy drafted for a team's daily work log, shown only where the team changed them before saving: each numbered passage of Vizzy's note (what is being worked on, then what happened) beside the same passage as the team saved it, with (nothing) on the side where a passage was added or cut"
      : "tasks Vizzy suggested for a team's work list, shown only where the team changed them before adding: each numbered passage of Vizzy's task (its title, then what doing it means) beside the same passage as the team added it, with (nothing) on the side where a passage was added or cut",
  async readAt(ctx, ids, db) {
    // getAgentAction reads through forTenant: another brand's id reads as missing.
    const rows = await Promise.all(ids.map((id) => (isAgentActionId(id) ? getAgentAction(ctx, id, { db }).catch(() => null) : Promise.resolve(null))));
    return rows.flatMap((a) => (a?.actedAt ? [{ id: a.id, at: a.actedAt }] : []));
  },
};
