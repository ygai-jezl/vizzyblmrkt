import type { ContentPlan } from "@/lib/types/contentPlan";

/** Whether a plan is a week's issue of the brand's newsletter, by the id issue.ts gives one. Pure + client-safe. */
export const isIssuePlan = (planId: string): boolean => /^issue_\d{4}-\d{2}-\d{2}$/.test(planId);

/**
 * Whether a plan on the newsletter's Issues tab is written, or null when it isn't an issue: a week's
 * issue, or any draft that is only its Newsletter hub (Work task 57). An issue has no spokes to count
 * and no step that runs on its own, so its row says this instead of the hub and spokes other drafts
 * show, even when someone added posts to its canvas. Pure + client-safe.
 */
export function issueWritten(plan: Pick<ContentPlan, "id" | "graph">): boolean | null {
  const nodes = plan.graph.nodes;
  const hub = nodes.find((n) => n.type === "hub" && n.channel === "newsletter");
  if (!isIssuePlan(plan.id) && !(hub && nodes.length === 1)) return null;
  return hub?.status === "generated" || hub?.status === "approved";
}
