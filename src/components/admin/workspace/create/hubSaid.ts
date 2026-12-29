import type { ContentNode } from "@/lib/types/contentPlan";

/**
 * What the canvas says once Generate hub (Generate the issue, on an issue of the brand's newsletter)
 * is done, from the hub as it came back: never "drafted" when nothing was written. `hasRest`: whether
 * the plan has other pieces the hub's approval opens (an issue is only its hub). Pure + client-safe.
 */
export function hubSaid(hub: Pick<ContentNode, "body" | "status" | "warnings"> | undefined, hasRest: boolean, issue = false): string {
  const piece = issue ? "issue" : "hub";
  // A hub left empty on purpose says why; without that, the request never got an answer.
  if (!hub || hub.status === "error" || (!hub.body.trim() && !hub.warnings.length)) return `The ${piece} wasn't written. Generate it again to try once more.`;
  if (!hub.body.trim()) return `There was nothing to put in it yet. Click the ${piece} to see why.`;
  return hasRest && !issue ? "Hub drafted. Review it, then approve it to build the spokes." : "Drafted. Click it to read it.";
}
