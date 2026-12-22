import { listOpenAgentActionsFrom } from "@/lib/ontology/agentActions";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { AgentAction } from "@/lib/types/agentAction";
import { WORK_DECISION_DRAFT_ACTION, decisionDraftOf, type DecisionDraft } from "./draft";
import { WORK_SUGGEST_ACTION, actionKeyOf, suggestionOf, type SuggestedTask } from "./suggestion";

/**
 * What coding agents have waiting in one brand (Work task 41): their task suggestions, or the
 * decisions they drafted, still waiting, not past their expiry, and readable (a key, and a task or
 * a draft, that parse). The limit on what may wait (10 of each a brand, in keyTools.ts), Review's
 * From your coding agents, Vizzy's view of waiting suggestions and a task's drafts all read this
 * one list, so a person can always see, and clear, every row the limit counts.
 *
 * Before, the limit was a raw count of every waiting row, while Review read 20 rows in no set
 * order and left out expired and unreadable ones, so agents could be refused at 10 with fewer on
 * screen and nothing left to clear.
 *
 * Equality reads only (action, state proposed, agent), sorted newest first in memory, so no
 * composite index. Expired rows stay waiting until the sweep declines them (expireAgentActions), so
 * the read takes ten times the limit, which leaves room for them without hiding a live row.
 */

/** Rows read per list: ten times the limit of 10. */
export const WAITING_READ = 100;

export type WaitingKey = NonNullable<ReturnType<typeof actionKeyOf>>;
export interface WaitingSuggestion {
  a: AgentAction;
  s: SuggestedTask;
  key: WaitingKey;
}
export interface WaitingDraft {
  a: AgentAction;
  d: DecisionDraft;
  key: WaitingKey;
}

interface WaitingRead {
  /** Now, as an ISO instant: rows whose expiry is at or before it are left out. */
  now: string;
  db?: FirestoreLike;
}

/** Coding agents' task suggestions waiting in the brand, newest first. */
export async function waitingAgentSuggestions(ctx: TenantContext, o: WaitingRead): Promise<WaitingSuggestion[]> {
  const rows = await listOpenAgentActionsFrom(ctx, { action: WORK_SUGGEST_ACTION, agent: "coding_agent", limit: WAITING_READ, now: o.now, db: o.db });
  return rows.flatMap((a) => {
    const key = actionKeyOf(a);
    const s = suggestionOf(a);
    return key && s ? [{ a, s, key }] : [];
  });
}

/** Decisions coding agents drafted that wait in the brand, newest first. */
export async function waitingAgentDrafts(ctx: TenantContext, o: WaitingRead): Promise<WaitingDraft[]> {
  const rows = await listOpenAgentActionsFrom(ctx, { action: WORK_DECISION_DRAFT_ACTION, agent: "coding_agent", limit: WAITING_READ, now: o.now, db: o.db });
  return rows.flatMap((a) => {
    const key = actionKeyOf(a);
    const d = decisionDraftOf(a);
    return key && d ? [{ a, d, key }] : [];
  });
}
