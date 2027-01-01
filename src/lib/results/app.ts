import { canSendEvent } from "@/lib/connect/v2/contract";
import { liveProductConnections } from "@/lib/insights/overview";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { RESULT_NAME_MAX } from "@/lib/types/brandResult";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ResultOption } from "./options";

/**
 * What a brand's own shops and apps send that YouGrow can count: as the brand's one number (options.ts,
 * count.ts) and in the steps of its ideas (src/lib/ideas/steps.ts). It reads YouGrow's own records only,
 * and never a connected tool.
 */

export type AppChoice =
  | { state: "ready"; options: ResultOption[] }
  | { state: "no_product"; href: string }
  /** The product is connected, but its catalog names no events it can send. */
  | { state: "no_events"; product: string; href: string }
  | { state: "unread" };

export interface AppDeps {
  db?: FirestoreLike;
}

/** A name with what tells it apart after it, which is never the part that is cut off. */
export const toldApart = (name: string, end: string) => name.slice(0, RESULT_NAME_MAX - end.length).trimEnd() + end;

/** What each thing a tool or an app names is called, by that name: its own words, with the name after them where two say the same. */
export function namedApart(words: ReadonlyMap<string, string>): Map<string, string> {
  const said = [...words.values()];
  return new Map([...words].map(([name, label]) => [name, label !== name && said.filter((x) => x === label).length > 1 ? toldApart(label, ` (${name})`) : label]));
}

/** What a shop or an app can send that can be counted, by its name and what it is called. Its catalog can name sign-ups and steps too: those reach YouGrow as a person's state, never as an event to count. */
export function countableEvents(p: Pick<ProductConnection, "catalog">): Map<string, string> {
  return namedApart(new Map((p.catalog?.events ?? []).filter((e) => canSendEvent(e.name)).map((e) => [e.name, e.label?.trim() || e.name])));
}

async function appChoice(ctx: TenantContext, deps: AppDeps): Promise<AppChoice | null> {
  if (!isLifecycleEnabled()) return null;
  const live = liveProductConnections(await forTenant(ctx, deps.db).productConnections.find({ limit: 100 }));
  if (!live.length) return { state: "no_product", href: "/admin/products" };
  const options = live.flatMap((p) => [...countableEvents(p)].map(([event, name]): ResultOption => ({ number: { kind: "event", connectionId: p.id, event }, name, source: p.name })));
  if (options.length) return { state: "ready", options };
  return { state: "no_events", product: live[0]!.name, href: `/admin/products/${encodeURIComponent(live[0]!.id)}` };
}

/** What the brand's own shops and apps send that can be counted, on its own: an idea's steps count these too (src/lib/ideas/stepChoices.ts). */
export function appOptions(ctx: TenantContext, deps: AppDeps = {}): Promise<AppChoice | null> {
  return appChoice(ctx, deps).catch((err): AppChoice => {
    console.warn("[results] what a brand can pick, app events unavailable:", err instanceof Error ? err.message : err);
    return { state: "unread" };
  });
}

/**
 * From when an app's action can be counted: the earliest moment it is known to have sent one, which is
 * never before it was connected. Null while it never has. The oldest event here can't say it alone: they
 * are kept for 90 days, and a person's go when they are erased, such as whoever built the app and tried it.
 */
export async function actionSince(ctx: TenantContext, product: Pick<ProductConnection, "id" | "createdAt">, event: string, db?: FirestoreLike): Promise<string | null> {
  const { productEvents, connectionDiagnostics } = forTenant(ctx, db);
  const [[oldest], diagnostics] = await Promise.all([
    productEvents.findFields(["receivedAt"], { where: [["connectionId", "==", product.id], ["event", "==", event]], orderBy: [["receivedAt", "asc"]], limit: 1 }),
    connectionDiagnostics.getById(product.id),
  ]);
  const seen = diagnostics?.observedEvents?.[event];
  const [first = null] = [oldest?.receivedAt, seen?.firstAt, seen?.lastAt].filter((at) => at !== undefined).sort();
  return first && first <= product.createdAt ? product.createdAt : first;
}
