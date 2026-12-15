import { getPageTakedown, pageTakedownId } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isSitesPublishEnabled } from "../flags";

/**
 * Whether an idea's page is taken down (SITES_PUBLISH_ENABLED; off: never). Every view of the
 * address and every sign-up asks, so the answer is kept for 30 seconds on each server: a take down
 * shows everywhere within that, and at once on the server that made it. A read that fails says
 * not taken down and is not kept, so a database hiccup never hides a brand's page.
 */

export const TAKEDOWN_TTL_MS = 30_000;
const MAX_KEPT = 5_000;
const kept = new Map<string, { at: number; down: boolean }>();

export async function isTakenDown(tenantId: string, campaignId: string, deps: { db?: FirestoreLike; nowMs?: number } = {}): Promise<boolean> {
  if (!isSitesPublishEnabled()) return false;
  const now = deps.nowMs ?? Date.now();
  const key = pageTakedownId(tenantId, campaignId);
  const hit = kept.get(key);
  if (hit && now - hit.at < TAKEDOWN_TTL_MS) return hit.down;
  let down: boolean;
  try {
    down = Boolean(await getPageTakedown(tenantId, campaignId, deps.db));
  } catch (err) {
    console.warn(`page take down read failed for ${campaignId}:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
  if (kept.size >= MAX_KEPT) kept.clear();
  kept.set(key, { at: now, down });
  return down;
}

/** Forget what this server knows about one idea, after a take down or a restore here. */
export function forgetTakedown(tenantId: string, campaignId: string): void {
  kept.delete(pageTakedownId(tenantId, campaignId));
}

/** Test hook. */
export function __resetTakedowns(): void {
  kept.clear();
}
