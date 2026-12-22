import type { TenantContext } from "@/lib/tenant/types";
import type { ContentGraph, ContentNode } from "@/lib/types/contentPlan";
import type { Made } from "@/lib/types/loopStamp";
import { workflowDraftId, type DraftPart } from "@/lib/types/aiDraft";
import { keepDraft, pairDraft, type DraftDeps } from "../keep";

/** What a piece is, not what it says: its role, channel and angle, and a wait's time or a split's label. Its words count under their own kinds. */
function pieceText(n: ContentNode): string {
  const timing = n.waitConfig ? `${n.waitConfig.amount} ${n.waitConfig.unit}` : "";
  return [n.role, n.channel, n.framework ?? "", timing, n.conditionConfig?.label ?? ""].filter(Boolean).join(" ");
}

/**
 * A laid out workflow as parts (Work task 56): each piece and each link between two pieces, by id,
 * sorted so where they sit in the saved lists never reads as a change. A post deleted reads as
 * removed, an email added as added, a piece moved to another channel as changed. Pure.
 */
export function workflowParts(graph: Pick<ContentGraph, "nodes" | "edges">): DraftPart[] {
  const pieces = graph.nodes.map((n) => ({ key: `piece:${n.id}`, kind: `${n.type}:${n.channel}`, text: pieceText(n) }));
  const links = graph.edges.map((e) => ({ key: `link:${e.source}>${e.target}`, kind: "link", text: e.label ?? "" }));
  const byKey = (a: DraftPart, b: DraftPart) => a.key.localeCompare(b.key);
  return [...pieces.sort(byKey), ...links.sort(byKey)];
}

/** Keep what the AI laid out for a plan, after the plan is saved with it. Only for a graph the model laid out (one with a made stamp). Never throws. */
export async function keepWorkflow(
  ctx: TenantContext,
  args: { workspaceId: string; planId: string; graph: ContentGraph; made: Made | undefined },
  deps: DraftDeps = {},
): Promise<boolean> {
  if (!args.made) return false;
  const { graph } = args;
  return keepDraft(ctx, { id: workflowDraftId(args.planId), kind: "architect", parts: () => workflowParts(graph), made: args.made, workspaceId: args.workspaceId, planId: args.planId }, deps);
}

/**
 * Pair it with the plan as the team uses it, when its first piece is scheduled in Distribute: the
 * first moment the team commits to that shape. Later pieces scheduled add nothing (pairDraft pairs
 * a version once). Never throws.
 */
export async function pairScheduledWorkflow(ctx: TenantContext, args: { planId: string; graph: ContentGraph; keptBefore: string }, deps: DraftDeps = {}): Promise<boolean> {
  const { graph } = args;
  return Boolean(await pairDraft(ctx, { id: workflowDraftId(args.planId), parts: () => workflowParts(graph), trigger: "schedule", keptBefore: args.keptBefore }, deps));
}
