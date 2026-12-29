import { isBrandFiguresEnabled } from "@/lib/brandFigures/flags";
import { entitiesFor } from "@/lib/lifecycle/entities";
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
 * live for everyone. Kept per name: how many have it so far, up to that, and the day it got there.
 * Until then an account that loses it, is deleted or turns out to be staff is taken off again, so one
 * that starts over every night is still one. Nothing about anyone.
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
export type Account = Pick<ProductUser, "status" | "excluded" | "steps" | "milestones" | "entities">;

const fields = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** The steps a write says somebody finished, and at which of their clinics or workspaces. Read as sent, so anything else in it is passed over. */
export function stepsSent(patch: unknown): { step: string; entityId: string | null }[] {
  const done = (held: unknown, entityId: string | null) =>
    Object.entries(fields(fields(held).steps)).flatMap(([step, at]) => (typeof at === "string" ? [{ step, entityId }] : []));
  return [...done(patch, null), ...Object.entries(fields(fields(patch).entities)).flatMap(([id, e]) => done(e, id))];
}

/** What an account has done that counts, as a first week's share counts it: nothing for one the product leaves out, and no step of a clinic or a workspace they only joined. */
function doneBy(u: Account | null): Set<string> {
  if (!u || u.status !== "active" || u.excluded) return new Set();
  const own = entitiesFor(u, { kind: null, includeJoined: false }).map((x) => x.entity.steps);
  return new Set([...[u.steps, ...own].flatMap((steps) => Object.keys(steps ?? {}).map(stepKey)), ...Object.keys(u.milestones ?? {}).map(eventKey)]);
}

/** What one account's write means for what is arriving: 1 for each thing it hadn't done before, -1 for each it has no longer. Never fails a write or an erase: a record it can't read says nothing. */
export function arrivalChange(before: Account | null, after: Account | null): ReadonlyMap<string, number> {
  if (!isBrandFiguresEnabled()) return new Map();
  try {
    const [had, has] = [doneBy(before), doneBy(after)];
    return new Map([...[...has].filter((k) => !had.has(k)).map((k) => [k, 1] as const), ...[...had].filter((k) => !has.has(k)).map((k) => [k, -1] as const)]);
  } catch {
    return new Map();
  }
}

const failed = (ctx: TenantContext, connectionId: string, err: unknown) =>
  console.warn(`[connect] an arrival wasn't kept for ${ctx.tenantId}/${connectionId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);

/** Counts the accounts each thing has come from. Never fails a write. */
export async function recordArrivals(ctx: TenantContext, connection: Product, changes: readonly ReadonlyMap<string, number>[], o: { db?: FirestoreLike; now: string }): Promise<void> {
  if (!isBrandFiguresEnabled()) return;
  const sum = new Map<string, number>();
  for (const change of changes) for (const [k, n] of change) sum.set(k, (sum.get(k) ?? 0) + n);
  const more = [...sum].filter(([, n]) => n !== 0);
  if (!more.length) return;
  const named = new Set([...(connection.catalog?.onboardingSteps ?? []).map((s) => stepKey(s.id)), ...(connection.catalog?.events ?? []).map((e) => eventKey(e.name))]);
  const counted = (was: Arrivals = {}): Arrivals => {
    const next = { ...was };
    for (const [k, n] of more) {
      const accounts = Math.min(ARRIVED_FROM, Math.max(0, (next[k]?.accounts ?? 0) + n));
      if (next[k]?.day || (!next[k] && (!accounts || (!named.has(k) && Object.keys(next).length >= MAX_ARRIVALS)))) continue;
      next[k] = { accounts, ...(accounts >= ARRIVED_FROM ? { day: o.now.slice(0, 10) } : {}) };
    }
    return next;
  };
  try {
    const diagnostics = forTenant(ctx, o.db).connectionDiagnostics;
    const was = (await diagnostics.getById(connection.id))?.arrivals;
    // Once each has its day there is nothing more to keep.
    if (more.every(([k, n]) => was?.[k]?.day || (n < 0 && !was?.[k]?.accounts))) return;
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
