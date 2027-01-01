import type { Campaign, IdeaStatus } from "@/lib/types/campaign";

/** The statuses that offer to close the waitlist. */
export const CLOSING_STATUSES: readonly IdeaStatus[] = ["parked", "killed"];

/** Whether its brand is done with an idea: it was archived, parked or killed. */
export function ideaIsOver(idea: Pick<Campaign, "archivedAt" | "idea">): boolean {
  return !!idea.archivedAt || (!!idea.idea?.status && CLOSING_STATUSES.includes(idea.idea.status));
}
