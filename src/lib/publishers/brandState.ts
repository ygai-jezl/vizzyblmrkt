import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { parseBrandState, parsePublisher, PUBLISHER_LIMITS as LIMITS, type Publisher, type PublisherBrandState } from "@/lib/types/publisher";
import { dayStateId } from "./posts";

/**
 * The publishers job's own small record per brand, `pd_<tenantId>_state` in `publisher_days`
 * (beside the days it describes): where the clean up got to, when the brand's publishers next need
 * work, and the subjects that keep failing to embed, with when each was set aside. Every write is
 * a merge of the fields given.
 */

export interface StateDeps {
  db?: FirestoreLike;
  clock?: () => number;
}

/** The brand's state, or null when it has none yet. */
export async function readBrandState(ctx: TenantContext, deps: StateDeps = {}): Promise<PublisherBrandState | null> {
  return parseBrandState(await forTenant(ctx, deps.db).publisherDays.getById(dayStateId(ctx.tenantId)));
}

/** Set these fields on the brand's state (made when it has none). The reads' own fields are written only by the reads. */
export async function patchBrandState(ctx: TenantContext, patch: Partial<PublisherBrandState>, deps: StateDeps = {}): Promise<void> {
  const blank: Omit<PublisherBrandState, "readDone" | "readsByMonth"> = { cleanedThrough: null, cleanedAt: null, nextDueAt: null, finding: 0, waiting: 0, subjectFails: {}, subjectSetAsideAt: {} };
  await forTenant(ctx, deps.db).publisherDays.upsert(
    dayStateId(ctx.tenantId),
    () => ({ ...blank, ...patch }) as never,
    () => ({ ...patch }) as never,
  );
}

/** The fields the due record is worked out from: never the ring or the pending list. */
export const DUE_FIELDS = ["status", "reader", "feedUrl", "nextCheckAt", "waiting", "createdAt"] as const;

/**
 * When a brand's publishers next need work, from their schedule: the earliest next check (or retry)
 * of any that is watching or finding (one with none set is due now), how many are finding, and how
 * many posts wait to be matched. Paused publishers and those that need a person are never due. Pure.
 */
export function dueOf(publishers: ReadonlyArray<Pick<Publisher, "status" | "nextCheckAt" | "waiting">>): Pick<PublisherBrandState, "nextDueAt" | "finding" | "waiting"> {
  let next: string | null = null;
  let finding = 0;
  let waiting = 0;
  for (const p of publishers) {
    if (p.status !== "watching" && p.status !== "finding") continue;
    if (p.status === "finding") finding += 1;
    else waiting += p.waiting;
    const at = p.nextCheckAt ?? new Date(0).toISOString();
    if (next === null || at < next) next = at;
  }
  return { nextDueAt: next, finding, waiting };
}

/** The brand's publishers, as the due record reads them (a few small fields each). */
export async function duePublishers(ctx: TenantContext, deps: StateDeps = {}): Promise<Publisher[]> {
  const rows = await forTenant(ctx, deps.db).publishers.findFields(DUE_FIELDS, { limit: LIMITS.MAX_PER_BRAND + 10 });
  return rows.map((row) => parsePublisher({ ...row, tenantId: ctx.tenantId, name: "", address: "", site: "" }) as Publisher);
}

/**
 * Work the brand's due record out again from its publishers and keep it: called whenever a
 * publisher is saved (a step, a watch, a change), so the job reads a brand's publishers only when
 * something is due. Never throws: a stale record is put right on the next scan.
 */
export async function refreshBrandDue(ctx: TenantContext, deps: StateDeps = {}, known?: Publisher[]): Promise<void> {
  try {
    const publishers = known ?? (await duePublishers(ctx, deps));
    await patchBrandState(ctx, dueOf(publishers), deps);
  } catch (err) {
    console.warn(`[publishers] ${ctx.tenantId} due record not kept: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
  }
}

/**
 * One publisher read's model call, added to the month's count on the brand's state (one merged
 * increment, so reads at once never lose a count). Made with the call, before its record is saved,
 * so a read never goes uncounted; and it outlives the records, so stopping watching a publisher
 * never gives the month's reads back.
 */
export async function countBrandRead(ctx: TenantContext, month: string, deps: StateDeps = {}): Promise<void> {
  await forTenant(ctx, deps.db).publisherDays.increment(dayStateId(ctx.tenantId), { readsByMonth: { [month]: 1 } });
}
