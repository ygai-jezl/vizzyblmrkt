import { getRun } from "@/lib/autopilot/runs";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { topicKey } from "@/lib/connectors/keys";
import { planningConnections } from "@/lib/connectors/signals/review";
import { signalIdFor } from "@/lib/connectors/signals/store";
import { isRuleResultsKeptEnabled } from "@/lib/loops/picks/flags";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isAgentActionId } from "@/lib/types/agentAction";
import { nextUpDocId } from "@/lib/types/autopilot";
import type { CameFrom, ContentPlan } from "@/lib/types/contentPlan";
import type { DataSignal } from "@/lib/types/dataSignal";

/**
 * Where a new article came from (RULE_RESULTS_KEPT_ENABLED, Work task 53), kept on its plan so its
 * results can be set beside it (./articleResults.ts): one of Next up's picks, a suggestion from the
 * brand's collected numbers, or a person's own idea. The autopilot says so itself
 * (src/lib/autopilot/draftSteps.ts).
 *
 * Worked out here from what the brand has stored: its picks, its sorts, and the suggestions a
 * person chose to plan from. Nothing the browser says about it is read. A read that fails leaves it
 * out ("not known") and never stops the article being made. Server only.
 */
export async function cameFromOf(
  ctx: TenantContext,
  plan: Pick<ContentPlan, "topology" | "strategy"> & { blog?: ContentPlan["blog"] },
  from: { runId?: string | null } = {},
  deps: { db?: FirestoreLike } = {},
): Promise<CameFrom | undefined> {
  if (!isRuleResultsKeptEnabled() || plan.topology.hubChannel !== "blog" || plan.strategy.objective === "email_sequence") return undefined;
  try {
    const questionId = plan.blog?.primaryRef ?? null;
    if (questionId) {
      if ((await forTenant(ctx, deps.db).nextUp.getById(nextUpDocId(ctx.tenantId)))?.picks.some((p) => p.questionId === questionId)) return "next_up";
      if (from.runId && (await getRun(ctx, from.runId, deps))?.question?.questionId === questionId) return "next_up";
    }
    return (await plannedFromSuggestion(ctx, { questionId, question: plan.blog?.primaryQuestion ?? "", hubUrl: plan.strategy.hubUrl ?? null }, deps)) ? "suggestion" : "person";
  } catch (err) {
    console.warn(`[article results] where an article came from wasn't kept for ${ctx.tenantId}:`, err instanceof Error ? err.name : "error");
    return undefined;
  }
}

/** Whether a person planned this article, or kept its question, from a suggestion. The row keeps no words once decided, so it is found by its question, or by the id its search or page makes. */
async function plannedFromSuggestion(ctx: TenantContext, a: { questionId: string | null; question: string; hubUrl: string | null }, deps: { db?: FirestoreLike }): Promise<boolean> {
  const repo = forTenant(ctx, deps.db).dataSignals;
  const rows: Array<DataSignal | null> = a.questionId ? await repo.find({ where: [["questionId", "==", a.questionId]], limit: 20 }) : [];
  const topic = topicKey(a.question);
  const page = pageOf(a.hubUrl);
  for (const conn of (await planningConnections(ctx, deps)).values()) {
    const gen = conn.collect?.gen;
    if (gen === undefined || gen === null) continue;
    if (topic) rows.push(await repo.getById(signalIdFor(ctx.tenantId, conn.id, gen, "rising_search", { topic })));
    if (page) rows.push(await repo.getById(signalIdFor(ctx.tenantId, conn.id, gen, "losing_page", page)));
  }
  for (const id of new Set(rows.flatMap((r) => (isAgentActionId(r?.agentActionId) ? [r.agentActionId] : [])))) {
    if ((await getAgentAction(ctx, id, deps))?.state === "acted") return true;
  }
  return false;
}

/** An address as a page suggestion keys it: its host and path. */
function pageOf(hubUrl: string | null): { page: string; host: string } | null {
  try {
    const u = new URL(hubUrl ?? "");
    return { page: u.pathname, host: u.host };
  } catch {
    return null;
  }
}
