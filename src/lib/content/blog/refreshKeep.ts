import { isBlogRefreshEnabled } from "@/lib/brandMap/flags";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ContentGraph, ContentPlan } from "@/lib/types/contentPlan";
import { readReview } from "./refreshReview";
import { readVersions } from "./versions";

/**
 * Apply changes an article's copy on the server (BLOG_REFRESH_ENABLED). A page that didn't hear
 * back from it, or a second tab, still holds the copy Apply replaced, and its next save would put
 * that copy back over the applied one. So for a while after an Apply, a save that sends exactly
 * the copy Apply kept as a version keeps the applied copy instead, with its status and stamp, and
 * says so, so the page takes it. Restore in Versions is the way back to the old copy.
 * /help/write-and-schedule#refresh explains it.
 */
export const KEEP_APPLIED_MS = 30 * 60_000;

export type KeptGraph = { graph: ContentGraph; kept: string[] };

export async function keepAppliedCopy(
  ctx: TenantContext,
  plan: ContentPlan,
  graph: ContentGraph,
  deps: { db?: FirestoreLike; now?: () => Date } = {},
): Promise<KeptGraph> {
  const asSent: KeptGraph = { graph, kept: [] };
  if (!isBlogRefreshEnabled() || plan.topology.hubChannel !== "blog") return asSent;
  const review = await readReview(ctx, plan.id, deps);
  if (!review || review.state !== "applied" || review.workspaceId !== plan.workspaceId) return asSent;
  const appliedAt = Date.parse(review.updatedAt);
  const now = (deps.now ?? (() => new Date()))().getTime();
  if (!Number.isFinite(appliedAt) || now - appliedAt > KEEP_APPLIED_MS) return asSent;
  const stored = plan.graph.nodes.find((n) => n.id === review.nodeId);
  const sent = graph.nodes.find((n) => n.id === review.nodeId);
  if (!stored || !sent || sent.body === stored.body) return asSent;
  // The copy Apply replaced is the version it kept: the newest, unless something replaced the copy since.
  const replaced = (await readVersions(ctx, plan.id, deps))?.versions[0];
  if (!replaced || replaced.reason !== "apply" || replaced.body !== sent.body) return asSent;
  const nodes = graph.nodes.map((n) => {
    if (n.id !== stored.id) return n;
    const { made: _sentMade, ...rest } = n;
    return { ...rest, body: stored.body, status: stored.status, ...(stored.made ? { made: stored.made } : {}) };
  });
  return { graph: { ...graph, nodes }, kept: [stored.id] };
}
