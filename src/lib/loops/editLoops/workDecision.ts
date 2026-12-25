import { getAgentAction, listRecentAgentActionsKept } from "@/lib/ontology/agentActions";
import { PAIRS_READ_MAX } from "@/lib/raise/said/introPairs";
import { listTaskDecisions, type WorkStores } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isAgentActionId, type AgentAction } from "@/lib/types/agentAction";
import { decisionOrder } from "@/lib/work/buildGate";
import { decisionDraftOf, questionKey, sameOption, sameWords, WORK_DECISION_DRAFT_ACTION, type DecisionDraft } from "@/lib/work/draft";
import { isWorkDecisionLearningOn } from "@/lib/work/flags";
import { seenByWholeBrand } from "@/lib/work/scope";
import { WORK_LIMITS, type DecisionOptionId, type WorkLogRowOf } from "@/lib/work/types";
import { WORK_DECISION_SCOPES } from "../registry";
import { cleanLine, type ArticleNames } from "./articleText";
import { brandMapOf, brandTermsOf } from "./brandTerms";
import { decisionNames, type DecisionNames } from "./decisionText";
import { WORK_DECISION_FACTS } from "./facts";
import { teamNames } from "./teamNames";
import type { EditEvidence, EditLoop, EditPair, PreparedPairs, ShownPair } from "./types";

/**
 * The decisions Vizzy drafts for Work as a loop that reads choices (Work task 54): the ones where a
 * person chose another option than the one Vizzy picked, read from the brand's agent actions, saved
 * ones of that kind, newest first on the (tenantId, action, state, createdAt desc) index. A decision
 * where they took Vizzy's pick, or where it picked none, teaches nothing. Only Vizzy's: a coding
 * agent's pick never teaches it, nor does a choice recorded from a coding agent's chat, as the agent
 * worded why.
 *
 * What was offered is the question, its options and Vizzy's pick with its reason, from the draft.
 * What was chosen, and why when they said, is read from the Log each time and never kept here: from
 * the newest decision that stands, so a mind changed since counts as what it was changed to, one
 * changed back to Vizzy's pick teaches nothing, and one whose task is gone is left out. Only tasks
 * everyone in the brand sees teach it, as every member reads the rules: never one only the
 * organisation's owners see, or another brand's. All of it is cleaned before any model sees it
 * (./decisionText.ts): the brand map's names stay, a teammate goes as [person], and every other
 * name, contact and figure goes. Server only.
 */

const SCOPE = WORK_DECISION_SCOPES[0];

/** A decision Vizzy drafted that a person answered with another option than its pick, as its draft kept it. */
export interface OverruledDraft {
  id: AgentAction["id"];
  /** When they answered it. */
  at: string;
  taskId: string;
  /** The Log row the draft became. */
  logId: string;
  question: string;
  options: DecisionDraft["options"];
  pick: NonNullable<DecisionDraft["recommended"]>;
}

/** What Vizzy offered, and what the team chose instead as it stands on the Log. */
export interface DecisionPair extends EditPair, Pick<OverruledDraft, "question" | "options" | "pick"> {
  /** By the draft's own letters. */
  chosen: DecisionOptionId;
  why: string | null;
  /** Who chose it. */
  by: string;
}

/** Vizzy's drafted decision that a person answered with another option than its pick, or null. */
export function overruledDraftOf(a: AgentAction | null): OverruledDraft | null {
  if (!a || a.agent !== "vizzy" || a.state !== "acted" || !a.actedAt) return null;
  const draft = decisionDraftOf(a);
  const saved = a.result as { logId?: unknown; agreed?: unknown } | null;
  if (!draft?.recommended || saved?.agreed !== false || typeof saved.logId !== "string") return null;
  return { id: a.id, at: a.actedAt, taskId: draft.taskId, logId: saved.logId, question: draft.question, options: draft.options, pick: draft.recommended };
}

type DecisionRow = WorkLogRowOf<"decision">;

/**
 * The decision that stands for a row: the newest on its task that asks the same question with the
 * same options, as one that changes the pick does and as a draft made again does; null when the row
 * is gone. `rows` go oldest first. Pure.
 */
export function standing(rows: readonly DecisionRow[], logId: string): DecisionRow | null {
  const from = rows.findIndex((r) => r.id === logId);
  if (from < 0) return null;
  const asked = (r: DecisionRow) => questionKey({ taskId: r.taskId, question: r.decision.question, options: r.decision.options });
  return rows.slice(from).findLast((r) => asked(r) === asked(rows[from]!)) ?? null;
}

/**
 * These drafts, newest first, with the choice that stands on each, from the Log. One is left out when
 * its task or its row is gone, when not everyone in the brand sees its task, when the choice that
 * stands is Vizzy's pick, one that says the same, none, or one made in a coding agent's chat, and when
 * a newer draft already gave that choice (the same question drafted again). A region that doesn't
 * answer throws, so the learner tries again rather than taking a decision for gone.
 */
async function pairsOf(ctx: TenantContext, drafts: readonly OverruledDraft[], db?: FirestoreLike): Promise<DecisionPair[]> {
  if (!drafts.length) return [];
  const stores: WorkStores = db ? { controlDb: db, regionDb: () => db } : {};
  const seen = await seenByWholeBrand(ctx, stores);
  const decisionsOf = async (taskId: string) => {
    const task = await seen.task(taskId);
    return [taskId, task ? (await listTaskDecisions(task.organisationId, task.region, taskId, stores)).sort(decisionOrder) : []] as const;
  };
  // Waited for together, so when several can't be read, none fails with nobody waiting for it.
  const byTask = new Map(await Promise.all([...new Set(drafts.map((d) => d.taskId))].map(decisionsOf)));
  const given = new Set<string>();
  return drafts.flatMap(({ taskId, logId, ...d }) => {
    const row = standing(byTask.get(taskId)!, logId);
    const by = row?.decision.chosen?.by;
    const chosen = sameOption(d.options, row?.decision.options.find((o) => o.id === row.decision.chosen?.option));
    const option = (id: DecisionOptionId) => d.options.find((o) => o.id === id)!;
    if (!row || !by || !chosen || sameWords(option(chosen), option(d.pick.option)) || row.decision.chosenIn === "chat" || given.has(row.id)) return [];
    given.add(row.id);
    return [{ ...d, chosen, why: row.decision.why, by }];
  });
}

/** The brand's decisions, newest first, where its team overruled Vizzy and still does. */
async function readOverruled(ctx: TenantContext, db?: FirestoreLike): Promise<DecisionPair[]> {
  const { rows } = await listRecentAgentActionsKept(ctx, { action: WORK_DECISION_DRAFT_ACTION, state: "acted", limit: PAIRS_READ_MAX, keep: (a) => overruledDraftOf(a) !== null, ...(db ? { db } : {}) });
  return pairsOf(ctx, rows.map(overruledDraftOf).filter((d) => d !== null), db);
}

/** The names in these decisions: the brand map's stay, the team's go as [person], and every other name goes. A failed read throws, so the learner tries again. */
async function namesFor(ctx: TenantContext, pairs: readonly DecisionPair[], db?: FirestoreLike): Promise<DecisionNames> {
  const [map, team] = await Promise.all([
    brandMapOf(ctx, db),
    teamNames(
      ctx,
      pairs.map((p) => p.by),
      db,
    ),
  ]);
  return decisionNames(
    pairs.map((p) => ({ question: p.question, options: p.options.map((o) => o.label), reason: p.pick.reason, why: p.why })),
    brandTermsOf(map),
    team,
  );
}

/** One decision as the learner sees it: the question, its options by letter and Vizzy's pick with its reason, beside the option the team chose and why, where it said. Each part is as long as Work keeps it. Pure. */
export function shownDecision(d: Pick<DecisionPair, "question" | "options" | "pick" | "chosen" | "why">, names: DecisionNames): ShownPair {
  const line = (text: string, max: number, from: ArticleNames = names.written) => cleanLine(text, from, max);
  const why = d.why ? line(d.why, WORK_LIMITS.why, names.typed) : "";
  return {
    draft: [
      `Question: ${line(d.question, WORK_LIMITS.question)}`,
      ...d.options.map((o) => `(${o.id}) ${line(o.label, WORK_LIMITS.optionLabel)}`),
      `Vizzy picked: (${d.pick.option}). Why: ${line(d.pick.reason, WORK_LIMITS.reason)}`,
    ].join("\n"),
    sent: [`Chose: (${d.chosen})`, ...(why ? [`Why: ${why}`] : [])].join("\n"),
  };
}

async function prepare(ctx: TenantContext, pairs: readonly DecisionPair[], db?: FirestoreLike): Promise<PreparedPairs<DecisionPair>> {
  const names = await namesFor(ctx, pairs, db);
  return { kept: [...pairs], shown: pairs.map((p) => shownDecision(p, names)), namesSomeone: names.someoneIn };
}

/** Each id must be this brand's decision where the team overruled Vizzy, and still does, on a task everyone in the brand sees; then no learning may name a name the decisions hold. */
async function readEvidence(ctx: TenantContext, scope: string, ids: readonly string[], db?: FirestoreLike): Promise<EditEvidence | { code: string }> {
  if (scope !== SCOPE || ids.some((id) => !isAgentActionId(id))) return { code: "evidence" };
  // getAgentAction reads through forTenant: another brand's id reads as missing. A failed read
  // throws, so the writer counts an error the learner tries again, never a refusal it remembers.
  const drafts = (await Promise.all(ids.map((id) => getAgentAction(ctx, id as AgentAction["id"], { db })))).map(overruledDraftOf);
  if (!drafts.every((d) => d !== null)) return { code: "evidence" };
  const pairs = await pairsOf(ctx, drafts, db);
  if (pairs.length !== drafts.length) return { code: "evidence" };
  const names = await namesFor(ctx, pairs, db);
  const newestAt = pairs.reduce<string | null>((n, p) => (!n || p.at > n ? p.at : n), null);
  return { changed: pairs.length, newestAt, namesSomeone: names.someoneIn };
}

export const WORK_DECISION_LOOP: EditLoop<DecisionPair> = {
  ...WORK_DECISION_FACTS,
  isOn: isWorkDecisionLearningOn,
  readPairs: (ctx, scope, db) => (scope === SCOPE ? readOverruled(ctx, db) : Promise.resolve([])),
  // Another option is a whole choice, so every one is enough.
  changedEnough: () => true,
  prepare,
  readEvidence,
  words: () =>
    "about decisions on the team's own tasks, shown only where it chose another option than the one Vizzy picked: what YouGrow offered gives the question, its options by letter, and the option Vizzy picked with its reason, and what the team chose gives its option by letter, and why where it said",
  async readAt(ctx, ids, db) {
    // getAgentAction reads through forTenant: another brand's id reads as missing.
    const rows = await Promise.all(ids.map((id) => (isAgentActionId(id) ? getAgentAction(ctx, id, { db }).catch(() => null) : Promise.resolve(null))));
    return rows.flatMap((a) => (a?.actedAt ? [{ id: a.id, at: a.actedAt }] : []));
  },
};
