import { canSendEvent } from "@/lib/connect/v2/contract";
import { liveCoverage } from "@/lib/connectors/outcomes";
import { isConnectorsEnabled } from "@/lib/connectors/flags";
import type { ConnectorManifest } from "@/lib/connectors/manifest";
import { liveProductConnections } from "@/lib/insights/overview";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import type { CoverageTable, OutcomeSource } from "@/lib/metrics/outcomes";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { numberKey, type ResultNumber } from "@/lib/types/brandResult";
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
  /** Where it comes from: YouGrow, a tool's name or a product's. */
  source: string;
}

export type PaymentsChoice =
  | { state: "ready"; option: ResultOption }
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

async function paymentsChoice(ctx: TenantContext, deps: OptionDeps): Promise<PaymentsChoice | null> {
  if (!isConnectorsEnabled()) return null;
  const [c] = await liveCoverage(ctx, deps, PAYMENTS);
  if (!c) return null;
  if (c.state === "measured") return { state: "ready", option: { number: { kind: "payments", connectionId: c.connectionId }, name: W.payments, source: c.connector } };
  if (c.state !== "not_connected") return { state: c.state, tool: c.connector, href: c.href };
  return c.could.length ? { state: "not_connected", could: c.could.map((x) => ({ tool: x.name, href: x.href })) } : null;
}

async function appChoice(ctx: TenantContext, deps: OptionDeps): Promise<AppChoice | null> {
  if (!isLifecycleEnabled()) return null;
  const live = liveProductConnections(await forTenant(ctx, deps.db).productConnections.find({ limit: 100 }));
  if (!live.length) return { state: "no_product", href: "/admin/products" };
  const options = live.flatMap((p) => {
    // Its catalog can name sign-ups and steps too. Those reach YouGrow as a person's state, never as an event to count.
    const events = new Map((p.catalog?.events ?? []).filter((e) => canSendEvent(e.name)).map((e) => [e.name, e] as const));
    return [...events.values()].map((e): ResultOption => ({ number: { kind: "event", connectionId: p.id, event: e.name }, name: e.label?.trim() || e.name, source: p.name }));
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
  return [o.signups, ...(o.payments?.state === "ready" ? [o.payments.option] : []), ...(o.app?.state === "ready" ? o.app.options : [])];
}

/** The option a number's key (numberKey) names, or null when this brand can't pick it now. */
export function optionFor(o: ResultOptions, key: string): ResultOption | null {
  return pickable(o).find((x) => numberKey(x.number) === key) ?? null;
}
