import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";

/**
 * Whether a page asking to sign someone up is an idea's open preview (./preview.ts), for the origin
 * check every waitlist part goes through (../cors.ts). On its own so that check stays light.
 */

/** How long an answer about a preview is kept on one server: a flood of requests reads the record a few times a minute. */
const KEPT_MS = 10_000;
const MAX_KEPT = 2_000;
const kept = new Map<string, { until: number; id: string | null; expiresAt: number }>();

/** Whether `previewId` is the idea's own preview, still open: a sign up from there is a test. */
export async function isOpenPreview(ctx: TenantContext, campaignId: string, previewId: string, nowMs: number, deps: { db?: FirestoreLike } = {}): Promise<boolean> {
  const key = `${ctx.tenantId}/${campaignId}`;
  let hit = kept.get(key);
  if (!hit || hit.until <= nowMs) {
    const preview = (await forTenant(ctx, deps.db).builtPages.getById(campaignId))?.preview;
    hit = { until: nowMs + KEPT_MS, id: preview?.id ?? null, expiresAt: preview ? Date.parse(preview.expiresAt) : 0 };
    if (kept.size >= MAX_KEPT) kept.clear();
    kept.set(key, hit);
  }
  return hit.id === previewId && hit.expiresAt > nowMs;
}

/** Test hook. */
export function __resetPreviews(): void {
  kept.clear();
}
