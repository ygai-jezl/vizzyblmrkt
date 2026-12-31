import { forTenant, type TenantContext } from "@/lib/tenant";
import { countProductEvents, isProductEventDaysEnabled } from "@/lib/metrics/dailyCounts";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ConnectionDiagnostics } from "@/lib/types/productEvent";

/**
 * What the product API's writes share: the Events-tab row TTL, the per-connection
 * diagnostics (observed traits and events, recent rejections) and health.
 */

export interface IngestRejection {
  index: number;
  messageId: string | null;
  reason: string;
}

export interface IngestSummary {
  accepted: number;
  duplicates: number;
  rejected: IngestRejection[];
  /** Accepted writes that changed nothing and left no Events row. */
  unchanged?: number;
}

/** Product events are kept this long for the debugger and analytics. */
export const EVENT_TTL_MS = 90 * 24 * 3600_000;
const MAX_OBSERVED = 200;
const MAX_REJECTIONS = 50;
/** Don't rewrite health.lastEventAt more often than this. */
const HEALTH_WRITE_INTERVAL_MS = 60_000;

/** Observed catalog + recent rejections for the setup wizard and debugger. */
export async function recordDiagnostics(
  ctx: TenantContext,
  connection: ProductConnection,
  seen: {
    observedEvents: Map<string, number>;
    observedTraits: Map<string, string>;
    summary: IngestSummary;
    now: string;
  },
  db?: FirestoreLike,
): Promise<void> {
  const unchanged = seen.summary.unchanged ?? 0;
  if (seen.observedEvents.size === 0 && seen.observedTraits.size === 0 && seen.summary.rejected.length === 0 && unchanged === 0) {
    return;
  }
  // PRODUCT_EVENT_DAYS_ENABLED: the batch's accepted events by name, added to the connection's day,
  // so the counts outlive the events' own 90-day TTL. Best effort: never fails the ingest.
  if (isProductEventDaysEnabled() && seen.observedEvents.size) {
    await countProductEvents(ctx, connection.id, Object.fromEntries(seen.observedEvents), { db, nowMs: Date.parse(seen.now) || Date.now() }).catch(() => undefined);
  }
  const merge = (cur: Omit<ConnectionDiagnostics, "id" | "tenantId">) => {
    const events = { ...cur.observedEvents };
    for (const [name, n] of seen.observedEvents) {
      const was = events[name];
      if (!was && Object.keys(events).length >= MAX_OBSERVED) continue;
      // Kept for good, whoever is erased since: results/count.ts counts a brand's number from it.
      events[name] = { count: (was?.count ?? 0) + n, firstAt: was?.firstAt ?? was?.lastAt ?? seen.now, lastAt: seen.now };
    }
    const traits = { ...cur.observedTraits };
    for (const [key, type] of seen.observedTraits) {
      if (!traits[key] && Object.keys(traits).length >= MAX_OBSERVED) continue;
      traits[key] = { type, lastAt: seen.now };
    }
    const rejections = [
      ...seen.summary.rejected.map((r) => ({ at: seen.now, messageId: r.messageId, reason: r.reason })),
      ...cur.recentRejections,
    ].slice(0, MAX_REJECTIONS);
    const unchangedWrites = unchanged > 0 ? { count: (cur.unchangedWrites?.count ?? 0) + unchanged, lastAt: seen.now } : cur.unchangedWrites;
    return {
      observedEvents: events,
      observedTraits: traits,
      recentRejections: rejections,
      ...(unchangedWrites ? { unchangedWrites } : {}),
      updatedAt: seen.now,
    };
  };
  try {
    await forTenant(ctx, db).connectionDiagnostics.upsert(
      connection.id,
      () => merge({ observedEvents: {}, observedTraits: {}, recentRejections: [], updatedAt: seen.now }),
      (cur) => merge(cur),
    );
  } catch (err) {
    const m = err instanceof Error ? err.message.slice(0, 200) : "error";
    console.warn(`[connect] diagnostics write failed for ${ctx.tenantId}/${connection.id}: ${m}`);
  }
}

/**
 * Stamp health.lastEventAt (at most once a minute), by its path, so a connection read
 * earlier can't undo another health field (a wrong secret note, the context checks).
 */
export async function touchHealth(
  ctx: TenantContext,
  connection: ProductConnection,
  summary: IngestSummary,
  nowMs: number,
  db?: FirestoreLike,
): Promise<void> {
  if (summary.accepted + summary.duplicates === 0) return;
  const last = connection.health?.lastEventAt ? Date.parse(connection.health.lastEventAt) : 0;
  if (nowMs - last < HEALTH_WRITE_INTERVAL_MS) return;
  const patch = { "health.lastEventAt": new Date(nowMs).toISOString() };
  await forTenant(ctx, db)
    .productConnections.update(connection.id, patch as unknown as Partial<ProductConnection>)
    .catch(() => {});
}
