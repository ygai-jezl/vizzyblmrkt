import { isBrandFiguresEnabled } from "@/lib/brandFigures/flags";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { ConnectionCatalog, ProductConnection } from "@/lib/types/productConnection";
import type { ConnectionDiagnostics } from "@/lib/types/productEvent";
import type { ProductUser } from "@/lib/types/productUser";

/**
 * Since when each step and event of a product has been arriving (BRAND_FIGURES_ENABLED). A share of
 * the people who did something in their first week is right only when it was already arriving as those
 * weeks began: a product that starts to send a step later sends it for the people who come back, and
 * everyone else would count as someone who didn't do it. Nothing else says when that was. The time a
 * step was done comes from the product's own database, and a record moves on with every write
 * (metrics/productTotals.ts).
 *
 * It takes ARRIVED_FROM different accounts: one or two can be the team trying it out before it is
 * live for everyone. Kept per name: how many it has come from so far, up to that, and the day it got
 * there. Nothing about anyone.
 */

/** How many different accounts a step or an event has come from before it counts as arriving. */
export const ARRIVED_FROM = 10;

/** How a step and an event are named among the arrivals. */
export const stepKey = (id: string) => `s:${id}`;
export const eventKey = (name: string) => `e:${name}`;

/** The most kept, beside the ones the Catalog names. */
const MAX_ARRIVALS = 200;

type Arrivals = NonNullable<ConnectionDiagnostics["arrivals"]>;
type Product = Pick<ProductConnection, "id"> & { catalog?: Pick<ConnectionCatalog, "events" | "onboardingSteps"> };

const fields = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
/** The steps finished in something that holds them, its own or a clinic's or a workspace's in it. */
const stepsIn = (held: unknown, done: (v: unknown) => boolean): string[] => {
  const of = (steps: unknown) => Object.entries(fields(steps)).filter(([, v]) => done(v)).map(([id]) => id);
  const h = fields(held);
  return [...new Set([...of(h.steps), ...Object.values(fields(h.entities)).flatMap((e) => of(fields(e).steps))])];
};

/** The steps a write says somebody finished. Read as sent, so anything else in it is passed over. */
export const stepsSent = (patch: unknown): string[] => stepsIn(patch, (at) => typeof at === "string");

/** The steps somebody has now and didn't before a write. */
export function newSteps(before: Pick<ProductUser, "steps" | "entities"> | null, after: Pick<ProductUser, "steps" | "entities">): string[] {
  const had = new Set(stepsIn(before, Boolean));
  return stepsIn(after, Boolean).filter((id) => !had.has(id));
}

const failed = (ctx: TenantContext, connectionId: string, err: unknown) =>
  console.warn(`[connect] an arrival wasn't kept for ${ctx.tenantId}/${connectionId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);

/** Counts what somebody did for the first time, unless the product leaves them out. Never fails a write. */
export async function recordArrivals(
  ctx: TenantContext,
  connection: Product,
  did: readonly { user: Pick<ProductUser, "excluded"> | null | undefined; keys: readonly string[] }[],
  o: { db?: FirestoreLike; now: string },
): Promise<void> {
  if (!isBrandFiguresEnabled()) return;
  const from = new Map<string, number>();
  for (const { user, keys } of did) if (user && !user.excluded) for (const k of new Set(keys)) from.set(k, (from.get(k) ?? 0) + 1);
  if (!from.size) return;
  const named = new Set([...(connection.catalog?.onboardingSteps ?? []).map((s) => stepKey(s.id)), ...(connection.catalog?.events ?? []).map((e) => eventKey(e.name))]);
  const counted = (was: Arrivals = {}): Arrivals => {
    const next = { ...was };
    for (const [k, more] of from) {
      if (next[k]?.day || (!next[k] && !named.has(k) && Object.keys(next).length >= MAX_ARRIVALS)) continue;
      const accounts = Math.min(ARRIVED_FROM, (next[k]?.accounts ?? 0) + more);
      next[k] = { accounts, ...(accounts >= ARRIVED_FROM ? { day: o.now.slice(0, 10) } : {}) };
    }
    return next;
  };
  try {
    const diagnostics = forTenant(ctx, o.db).connectionDiagnostics;
    const was = (await diagnostics.getById(connection.id))?.arrivals;
    // Once each has its day there is nothing more to keep.
    if ([...from.keys()].every((k) => was?.[k]?.day)) return;
    await diagnostics.upsert(
      connection.id,
      () => ({ observedEvents: {}, observedTraits: {}, recentRejections: [], arrivals: counted(), updatedAt: o.now }),
      (cur) => ({ arrivals: counted(cur.arrivals), updatedAt: o.now }),
    );
  } catch (err) {
    failed(ctx, connection.id, err);
  }
}

/** Keeps that something was arriving by a day, when what shows it is held only for a while. An earlier day stays. Never throws. */
export async function keepArrival(ctx: TenantContext, connectionId: string, key: string, day: string, o: { db?: FirestoreLike; now: string }): Promise<void> {
  if (!isBrandFiguresEnabled()) return;
  const kept = (was: Arrivals = {}): Arrivals => (was[key]?.day && was[key].day <= day ? was : { ...was, [key]: { accounts: ARRIVED_FROM, day } });
  try {
    await forTenant(ctx, o.db).connectionDiagnostics.upsert(
      connectionId,
      () => ({ observedEvents: {}, observedTraits: {}, recentRejections: [], arrivals: kept(), updatedAt: o.now }),
      (cur) => ({ arrivals: kept(cur.arrivals), updatedAt: o.now }),
    );
  } catch (err) {
    failed(ctx, connectionId, err);
  }
}
