import type { ContentNode } from "@/lib/types/contentPlan";

/** What the piece in the middle is called: an issue of the brand's newsletter, a LinkedIn post on its own, or a hub. */
export type HubWord = "hub" | "issue" | "post";

/**
 * What the canvas says once Generate hub (Generate the issue, or the post) is done, from the hub as
 * it came back: never "drafted" when nothing was written. `hasRest`: whether the plan has other
 * pieces the hub's approval opens (an issue is only its hub). Pure + client-safe.
 */
export function hubSaid(hub: Pick<ContentNode, "body" | "status" | "warnings"> | undefined, hasRest: boolean, piece: HubWord = "hub"): string {
  // A hub left empty on purpose says why; without that, the request never got an answer.
  if (!hub || hub.status === "error" || (!hub.body.trim() && !hub.warnings.length)) return `The ${piece} wasn't written. Generate it again to try once more.`;
  if (!hub.body.trim()) return `There was nothing to put in it yet. Click the ${piece} to see why.`;
  return hasRest && piece !== "issue" ? `${piece === "post" ? "Post" : "Hub"} drafted. Review it, then approve it to build the spokes.` : "Drafted. Click it to read it.";
}
