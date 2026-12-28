import { isBrandFiguresEnabled } from "@/lib/brandFigures/flags";
import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { ConnectionCatalog, ProductConnection } from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";

/**
 * The day each step and event of a product first reached YouGrow (BRAND_FIGURES_ENABLED). A share of
 * the people who did something in their first week is right only when it was already arriving as those
 * weeks began: a product that starts to send a step later sends it for the people who come back, and
 * everyone else would count as someone who didn't do it. Nothing else says when that was. The time a
 * step was done comes from the product's own database, and a record moves on with every write
 * (metrics/productTotals.ts). A day for a name, and nothing about anyone.
 */

/** How a step and an event are named among the arrivals. */
export const stepKey = (id: string) => `s:${id}`;
export const eventKey = (name: string) => `e:${name}`;

/** The most kept, beside the ones the Catalog names. */
const MAX_ARRIVALS = 200;

/** The steps a write says somebody finished, their own or at one of their clinics or workspaces. Read as sent, so anything else in it is passed over. */
export function stepsSent(patch: unknown): string[] {
  const of = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const done = (steps: unknown) => Object.entries(of(steps)).filter(([, at]) => typeof at === "string").map(([id]) => id);
  const p = of(patch);
  return [...new Set([...done(p.steps), ...Object.values(of(p.entities)).flatMap((e) => done(of(e).steps))])];
}

/** Keeps the day of each of these the first time it comes from somebody who counts: never staff trying it out. Never fails a write. */
export async function recordArrivals(
  ctx: TenantContext,
  connection: Pick<ProductConnection, "id"> & { catalog?: Pick<ConnectionCatalog, "events" | "onboardingSteps"> },
  sent: readonly { user: Pick<ProductUser, "excluded"> | null | undefined; keys: readonly string[] }[],
  o: { db?: FirestoreLike; now: string },
): Promise<void> {
  if (!isBrandFiguresEnabled()) return;
  const keys = [...new Set(sent.flatMap((s) => (s.user && !s.user.excluded ? s.keys : [])))];
  if (!keys.length) return;
  const named = new Set([...(connection.catalog?.onboardingSteps ?? []).map((s) => stepKey(s.id)), ...(connection.catalog?.events ?? []).map((e) => eventKey(e.name))]);
  const withNew = (was: Record<string, string> = {}): Record<string, string> => {
    const next = { ...was };
    for (const k of keys) if (!next[k] && (named.has(k) || Object.keys(next).length < MAX_ARRIVALS)) next[k] = o.now;
    return next;
  };
  try {
    const diagnostics = forTenant(ctx, o.db).connectionDiagnostics;
    const was = (await diagnostics.getById(connection.id))?.arrivedBy ?? {};
    // Nearly every write brings nothing new.
    if (Object.keys(withNew(was)).length === Object.keys(was).length) return;
    await diagnostics.upsert(
      connection.id,
      () => ({ observedEvents: {}, observedTraits: {}, recentRejections: [], arrivedBy: withNew(), updatedAt: o.now }),
      (cur) => ({ arrivedBy: withNew(cur.arrivedBy), updatedAt: o.now }),
    );
  } catch (err) {
    console.warn(`[connect] a first arrival wasn't kept for ${ctx.tenantId}/${connection.id}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
  }
}
