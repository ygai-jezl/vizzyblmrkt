import type { ContentPlan } from "@/lib/types/contentPlan";

/**
 * Whether a plan on the newsletter's Issues tab is written, or null when it isn't an issue: one that
 * is only its Newsletter hub (Work task 57). An issue has no spokes to count and no step that runs
 * on its own, so its row says this instead of the hub and spokes other drafts show. Pure +
 * client-safe.
 */
export function issueWritten(plan: Pick<ContentPlan, "graph">): boolean | null {
  const [hub, ...rest] = plan.graph.nodes;
  if (!hub || rest.length || hub.type !== "hub" || hub.channel !== "newsletter") return null;
  return hub.status === "generated" || hub.status === "approved";
}
