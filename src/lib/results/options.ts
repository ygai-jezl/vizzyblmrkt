import { canSendEvent } from "@/lib/connect/v2/contract";
import { coverageOf, MAX_CONNECTIONS } from "@/lib/connectors/outcomes";
import { isConnectorsChatEnabled } from "@/lib/connectors/flags";
import type { ConnectorManifest } from "@/lib/connectors/manifest";
import { listConnectors } from "@/lib/connectors/registry";
import { liveProductConnections } from "@/lib/insights/overview";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { coverageFor, givesSource, type OutcomeSource } from "@/lib/metrics/outcomes";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { numberKey, RESULT_NAME_MAX, type ResultNumber } from "@/lib/types/brandResult";
import type { DataConnection } from "@/lib/types/dataConnection";
import type { ProductConnection } from "@/lib/types/productConnection";
import { dayInWords } from "./say";
import { OUR_NAME, RESULT_WORDS as W } from "./words";

/**
 * What a brand can pick as its one number (BRAND_RESULT_ENABLED): only what YouGrow can count for it
 * now, so nobody types a number. Sign-ups are always there. Payments, an app's own events and what
 * people do on the brand's site say what is missing until they can be counted. A save must be one of
 * these, and takes its name from here.
 *
 * Reads kept records only: it never calls a tool. What a site marks takes a call, so that list comes
 * once somebody asks for it (siteActions.ts).
 */
export interface ResultOption {
  number: ResultNumber;
  /** What screens call it: "Payments taken", or an app event's own label. */
  name: string;
  /** Where it comes from: YouGrow, a product's name, or a tool's, with whose account it is when the brand has several there. */
  source: string;
}

/** What a tool gives while it can't be read: what is in the way, and where to put it right. */
export type ToolToCome =
  /** A tool gives it, but the team and Vizzy can't both read it, or it turned YouGrow down. */
  | { state: "not_shared" | "failed"; tool: string; href: string }
  | { state: "not_connected"; could: Array<{ tool: string; href: string }> }
  | { state: "unread" };

/** One option for each account that can be read. They are never added together: one may be a copy somebody tried first. */
export type PaymentsChoice = { state: "ready"; tool: string; options: ResultOption[] } | ToolToCome;

/** An account with a tool that can be read, and what a number from it says it comes from. */
export interface ToolAccount {
  connectionId: string;
  source: string;
}
export type SiteChoice = { state: "ready"; tool: string; accounts: ToolAccount[] } | ToolToCome;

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
  /** What people do on the brand's site. Null when no tool this copy offers sees it. */
  site: SiteChoice | null;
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
/** What a site marks as worth counting, by its name, from whichever tool sees it. */
export const ACTIONS_SOURCE: OutcomeSource = { use: "signals.traffic", measures: ["ga4Actions"], by: "action", siteOnly: false };

/** A name with what tells it apart after it, which is never the part that is cut off. */
const toldApart = (name: string, end: string) => name.slice(0, RESULT_NAME_MAX - end.length).trimEnd() + end;

/** What each thing a tool or an app names is called, by that name: its own words, with the name after them where two say the same. */
export function namedApart(words: ReadonlyMap<string, string>): Map<string, string> {
  const said = [...words.values()];
  return new Map([...words].map(([name, label]) => [name, label !== name && said.filter((x) => x === label).length > 1 ? toldApart(label, ` (${name})`) : label]));
}

/**
 * A tool's name, and whose account it is too when the brand has connected more than one there. One that
 * isn't shared counts for that: the only one offered may be the wrong one. The day it was connected tells
 * apart two of one name, never the account's own id, which Connections shows to admins only.
 */
function accountWith(tool: string, id: string, connections: readonly DataConnection[]): string {
  const own = connections.find((c) => c.id === id)!;
  const others = connections.filter((c) => c.id !== id && c.connectorId === own.connectorId);
  if (!others.length) return tool;
  const nameOf = (c: DataConnection) => {
    const whose = c.label && c.label !== tool ? c.label : c.accountName;
    return whose ? W.toolFor(tool, whose) : tool;
  };
  const name = nameOf(own);
  if (name !== tool && !others.some((c) => nameOf(c) === name)) return name;
  const day = own.createdAt.slice(0, 10);
  return toldApart(name, W.connectedOn(`${dayInWords(day)} ${day.slice(0, 4)}`));
}

/** The accounts that give one kind of number and can be read now, or what is missing until one can. */
function accountsAt(source: OutcomeSource, connections: readonly DataConnection[], catalog: readonly ConnectorManifest[]): SiteChoice {
  const c = coverageFor({ it: { sources: [source] } }, connections.map((x) => coverageOf(x)), catalog)[0]!;
  if (c.state === "not_connected") return { state: "not_connected", could: c.could.map((x) => ({ tool: x.name, href: x.href })) };
  if (c.state !== "measured") return { state: c.state, tool: c.connector, href: c.href };
  const readable = [c, ...c.alsoConnected];
  return {
    state: "ready",
    tool: [...new Set(readable.map((x) => x.connector))].join(" or "),
    accounts: readable.map((x) => ({ connectionId: x.connectionId, source: accountWith(x.connector, x.connectionId, connections) })),
  };
}

/** What a brand's connected tools give. */
async function toolChoices(ctx: TenantContext, deps: OptionDeps): Promise<Pick<ResultOptions, "payments" | "site">> {
  const catalog = (deps.catalog ?? listConnectors)();
  // Both the team and Vizzy must be able to read a tool, and a copy where Vizzy reads no connection has no way to let it.
  const offered = (source: OutcomeSource) => isConnectorsChatEnabled() && catalog.some((m) => givesSource(m, source));
  const [paid, seen] = [offered(PAYMENTS_SOURCE), offered(ACTIONS_SOURCE)];
  if (!paid && !seen) return { payments: null, site: null };
  try {
    const connections = await forTenant(ctx, deps.db).dataConnections.find({ where: [["status", "==", "connected"]], limit: MAX_CONNECTIONS });
    const payments = paid ? accountsAt(PAYMENTS_SOURCE, connections, catalog) : null;
    return {
      payments:
        payments?.state === "ready"
          ? { state: "ready", tool: payments.tool, options: payments.accounts.map((a) => ({ number: { kind: "payments", connectionId: a.connectionId }, name: W.payments, source: a.source })) }
          : payments,
      site: seen ? accountsAt(ACTIONS_SOURCE, connections, catalog) : null,
    };
  } catch (err) {
    const to = unread("tools", err);
    return { payments: paid ? to : null, site: seen ? to : null };
  }
}

/** What a shop or an app can send that can be counted, by its name and what it is called. Its catalog can name sign-ups and steps too: those reach YouGrow as a person's state, never as an event to count. */
export function countableEvents(p: Pick<ProductConnection, "catalog">): Map<string, string> {
  return namedApart(new Map((p.catalog?.events ?? []).filter((e) => canSendEvent(e.name)).map((e) => [e.name, e.label?.trim() || e.name])));
}

async function appChoice(ctx: TenantContext, deps: OptionDeps): Promise<AppChoice | null> {
  if (!isLifecycleEnabled()) return null;
  const live = liveProductConnections(await forTenant(ctx, deps.db).productConnections.find({ limit: 100 }));
  if (!live.length) return { state: "no_product", href: "/admin/products" };
  const options = live.flatMap((p) => [...countableEvents(p)].map(([event, name]): ResultOption => ({ number: { kind: "event", connectionId: p.id, event }, name, source: p.name })));
  if (options.length) return { state: "ready", options };
  return { state: "no_events", product: live[0]!.name, href: `/admin/products/${encodeURIComponent(live[0]!.id)}` };
}

/** What the brand's own shops and apps send that can be counted, on its own: an idea's steps count these too (src/lib/ideas/stepChoices.ts). */
export function appOptions(ctx: TenantContext, deps: OptionDeps = {}): Promise<AppChoice | null> {
  return appChoice(ctx, deps).catch((err): AppChoice => unread("app events", err));
}

/** What this brand can pick now. A list that can't be read says so, and never hides the others. */
export async function resultOptions(ctx: TenantContext, deps: OptionDeps = {}): Promise<ResultOptions> {
  const [tools, app] = await Promise.all([toolChoices(ctx, deps), appOptions(ctx, deps)]);
  return { signups: { number: { kind: "signups" }, name: W.signups, source: OUR_NAME }, ...tools, app };
}

function unread(what: string, err: unknown): { state: "unread" } {
  console.warn(`[results] what a brand can pick, ${what} unavailable:`, err instanceof Error ? err.message : err);
  return { state: "unread" };
}

/** Every number this brand can pick now, in the order they are shown, but for what its site marks. */
export function pickable(o: ResultOptions): ResultOption[] {
  return [o.signups, ...(o.payments?.state === "ready" ? o.payments.options : []), ...(o.app?.state === "ready" ? o.app.options : [])];
}

/** The option a number's key (numberKey) names, or null when this brand can't pick it now. */
export function optionFor(o: ResultOptions, key: string): ResultOption | null {
  return pickable(o).find((x) => numberKey(x.number) === key) ?? null;
}
