import { canSendEvent } from "@/lib/connect/v2/contract";
import { coverageOf, MAX_CONNECTIONS } from "@/lib/connectors/outcomes";
import { isConnectorsEnabled } from "@/lib/connectors/flags";
import type { ConnectorManifest } from "@/lib/connectors/manifest";
import { listConnectors } from "@/lib/connectors/registry";
import { liveProductConnections } from "@/lib/insights/overview";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { coverageFor, type CoverageTable, type OutcomeSource } from "@/lib/metrics/outcomes";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { numberKey, type ResultNumber } from "@/lib/types/brandResult";
import type { DataConnection } from "@/lib/types/dataConnection";
import { OUR_NAME, RESULT_WORDS as W } from "./words";

/**
 * What a brand can pick as its one number (BRAND_RESULT_ENABLED): only what YouGrow can count for it
 * now, so nobody types a number. Sign-ups are always there. Payments and an app's own events say what
 * is missing until they can be counted. A save must be one of these, and takes its name from here.
 *
 * Reads kept records only: it never calls a tool.
 */
export interface ResultOption {
  number: ResultNumber;
  /** What screens call it: "Payments taken", or an app event's own label. */
  name: string;
  /** Where it comes from: YouGrow, a product's name, or a tool's, with whose account it is when the brand has several there. */
  source: string;
}

export type PaymentsChoice =
  /** One for each account that can be read. They are never added together: one may be a copy somebody tried first. */
  | { state: "ready"; tool: string; options: ResultOption[] }
  /** A tool gives them, but the team and Vizzy can't both read it, or it turned YouGrow down. */
  | { state: "not_shared" | "failed"; tool: string; href: string }
  | { state: "not_connected"; could: Array<{ tool: string; href: string }> }
  | { state: "unread" };

export type AppChoice =
  | { state: "ready"; options: ResultOption[] }
  | { state: "no_product"; href: string }
  /** The product is connected, but its catalog names no events it can send. */
  | { state: "no_events"; product: string; href: string }
  | { state: "unread" };

export interface ResultOptions {
  signups: ResultOption;
  /** Null when no tool this copy offers gives them. */
  payments: PaymentsChoice | null;
  /** Null when this copy has no Products. */
  app: AppChoice | null;
}

export interface OptionDeps {
  db?: FirestoreLike;
  /** The connectors offered in this build (registry.ts listConnectors; tests pass their own). */
  catalog?: () => readonly ConnectorManifest[];
}

/** Payments taken by day, from whichever tool gives them. */
export const PAYMENTS_SOURCE: OutcomeSource = { use: "signals.revenue", measures: ["monthlyRevenue"], by: "day", siteOnly: false };
const PAYMENTS: CoverageTable<"payments"> = { payments: { sources: [PAYMENTS_SOURCE] } };

/**
 * A tool's name, and whose account it is too when the brand has connected more than one there. One that
 * isn't shared counts for that: the only one offered may be the wrong one.
 */
function accountWith(tool: string, id: string, connections: readonly DataConnection[]): string {
  const own = connections.find((c) => c.id === id)!;
  const others = connections.filter((c) => c.id !== id && c.connectorId === own.connectorId);
  if (!others.length) return tool;
  const nameOf = (c: DataConnection) => (c.label && c.label !== tool ? c.label : c.account);
  const name = nameOf(own);
  return W.toolFor(tool, name !== own.account && others.some((c) => nameOf(c) === name) ? `${name} (${own.account})` : name);
}

async function paymentsChoice(ctx: TenantContext, deps: OptionDeps): Promise<PaymentsChoice | null> {
  if (!isConnectorsEnabled()) return null;
  const connections = await forTenant(ctx, deps.db).dataConnections.find({ where: [["status", "==", "connected"]], limit: MAX_CONNECTIONS });
  const [c] = coverageFor(PAYMENTS, connections.map((x) => coverageOf(x)), (deps.catalog ?? listConnectors)());
  if (!c) return null;
  if (c.state === "measured") {
    const readable = [c, ...c.alsoConnected];
    return {
      state: "ready",
      tool: [...new Set(readable.map((x) => x.connector))].join(" or "),
      options: readable.map((x) => ({ number: { kind: "payments", connectionId: x.connectionId }, name: W.payments, source: accountWith(x.connector, x.connectionId, connections) })),
    };
  }
  if (c.state !== "not_connected") return { state: c.state, tool: c.connector, href: c.href };
  return c.could.length ? { state: "not_connected", could: c.could.map((x) => ({ tool: x.name, href: x.href })) } : null;
}

async function appChoice(ctx: TenantContext, deps: OptionDeps): Promise<AppChoice | null> {
  if (!isLifecycleEnabled()) return null;
  const live = liveProductConnections(await forTenant(ctx, deps.db).productConnections.find({ limit: 100 }));
  if (!live.length) return { state: "no_product", href: "/admin/products" };
  const options = live.flatMap((p) => {
    // Its catalog can name sign-ups and steps too. Those reach YouGrow as a person's state, never as an event to count.
    const events = new Map((p.catalog?.events ?? []).filter((e) => canSendEvent(e.name)).map((e) => [e.name, e.label?.trim() || e.name] as const));
    // Two with one label say which is which by their own names too.
    const nameOf = (event: string, label: string) => (label !== event && [...events.values()].filter((x) => x === label).length > 1 ? `${label} (${event})` : label);
    return [...events].map(([event, label]): ResultOption => ({ number: { kind: "event", connectionId: p.id, event }, name: nameOf(event, label), source: p.name }));
  });
  if (options.length) return { state: "ready", options };
  return { state: "no_events", product: live[0]!.name, href: `/admin/products/${encodeURIComponent(live[0]!.id)}` };
}

/** What this brand can pick now. A list that can't be read says so, and never hides the others. */
export async function resultOptions(ctx: TenantContext, deps: OptionDeps = {}): Promise<ResultOptions> {
  const [payments, app] = await Promise.all([
    paymentsChoice(ctx, deps).catch((err): PaymentsChoice => unread("payments", err)),
    appChoice(ctx, deps).catch((err): AppChoice => unread("app events", err)),
  ]);
  return { signups: { number: { kind: "signups" }, name: W.signups, source: OUR_NAME }, payments, app };
}

function unread(what: string, err: unknown): { state: "unread" } {
  console.warn(`[results] what a brand can pick, ${what} unavailable:`, err instanceof Error ? err.message : err);
  return { state: "unread" };
}

/** Every number this brand can pick now, in the order they are shown. */
export function pickable(o: ResultOptions): ResultOption[] {
  return [o.signups, ...(o.payments?.state === "ready" ? o.payments.options : []), ...(o.app?.state === "ready" ? o.app.options : [])];
}

/** The option a number's key (numberKey) names, or null when this brand can't pick it now. */
export function optionFor(o: ResultOptions, key: string): ResultOption | null {
  return pickable(o).find((x) => numberKey(x.number) === key) ?? null;
}
