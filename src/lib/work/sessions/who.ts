import type { WorkScope } from "../scope";
import type { WorkSession } from "./types";

/**
 * Who opens a coding session's transcript and removes it (K's Work slice, decisions S13 and S14):
 * the session's person, the admins of the brand its key was made in, and the organisation's owners,
 * worked out live from the reader's Work scope. An agent reads as its person, so a member's key
 * opens only that member's own transcripts. While its brand is stopped, its owners don't see it.
 * Kept apart from the service so the transcript code reads it with no loop between them.
 */
export function opensSession(scope: Pick<WorkScope, "organisationId" | "userId" | "owner" | "ctx" | "session" | "stoppedBrandIds">, s: Pick<WorkSession, "organisationId" | "userId" | "brandId">): boolean {
  if (s.organisationId !== scope.organisationId || scope.stoppedBrandIds.includes(s.brandId)) return false;
  if (s.userId === scope.userId || scope.owner) return true;
  return scope.ctx.role === "admin" && scope.session.id === s.brandId;
}
