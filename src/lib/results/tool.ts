import { readByUse, type UseAsk, type UseRead } from "@/lib/connectors/byUse";
import { isConnectorsEnabled } from "@/lib/connectors/flags";
import { feedsPlanning } from "@/lib/connectors/grants";
import type { ConnectorUse } from "@/lib/connectors/manifest";
import { connectionHref } from "@/lib/metrics/outcomes";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { CountDeps, MissingWhy, WeekMissing } from "./count";

/** The account a number comes from, and what the number says it comes from. */
export interface ToolOf {
  connectionId: string;
  source: string;
}
/** Why a tool gave nothing that can be used. `never`: it won't answer that question, however often it is asked. */
export interface NotRead {
  missing: WeekMissing;
  never?: true;
}

/** Why an answer can't be used, though the tool gave one. */
export const notUsed = ({ connectionId, source }: ToolOf, why: "partial" | "currency" | "failed" | "inexact"): NotRead => ({
  missing: { tool: source, why, since: null, href: why === "inexact" ? null : connectionHref(connectionId) },
});

/** Whether an answer is of all these days, in a shape that is read here. */
export const covers = ({ period, unreadShape }: UseRead, days: { from: string; to: string }): boolean => !unreadShape && period !== null && period.from <= days.from && period.to >= days.to;

/**
 * One question to the tool a brand's number comes from (BRAND_RESULT_ENABLED): its answer, or why there
 * is none, so nobody takes a tool that couldn't be read for one with nothing to say. When it is
 * YouGrow's own doing (a read of our records that failed, or our own limit on how often a tool is
 * asked) this throws, and is asked again later.
 */
export async function askTool(ctx: TenantContext, tool: ToolOf, use: ConnectorUse, ask: Omit<UseAsk, "connectionIds" | "across">, deps: CountDeps): Promise<{ read: UseRead } | NotRead> {
  const { connectionId, source } = tool;
  const connections = forTenant(ctx, deps.db).dataConnections;
  const missing = (why: MissingWhy, since: string | null, href: string | null = connectionHref(connectionId)): NotRead => ({ missing: { tool: source, why, since, href } });
  // Switched off on this copy, it is still there for when that ends.
  if (!isConnectorsEnabled()) return missing("off", null, null);
  const connection = await connections.getById(connectionId);
  if (!connection || connection.status !== "connected") return missing("gone", connection?.disconnectedAt ?? null, "/admin/account/connections");
  if (connection.pausedAt) return missing("paused", connection.pausedAt);
  if (!feedsPlanning(connection.grants)) return missing("not_shared", null);
  const result = await readByUse(
    ctx,
    use,
    { ...ask, connectionIds: [connectionId] },
    { db: deps.db, now: deps.now, job: "brand_result", limit: deps.limit, ...(deps.catalog ? { manifestOf: (id) => deps.catalog!().find((m) => m.id === id) ?? null } : {}), ...(deps.live ? { live: deps.live } : {}) },
  );
  const read = result.reads.find((r) => r.connectionId === connectionId);
  // Amounts can come with no currency while the question that names the account's goes unanswered. That is a failure
  // like any other, never a tool that names none.
  const failed: { code: string; ours?: true } | undefined = read?.currencyFailed ? { code: read.currencyFailed } : result.failed.find((f) => f.connectionId === connectionId);
  if (read && !failed) return { read };
  // Ours, or YouGrow's own limit on how often it asks: nothing is wrong with the tool, unless it was too slow.
  if (failed?.ours || (failed?.code === "busy" && !deps.tooSlow?.())) throw new Error(`${source} couldn't be asked: ${failed.code}`);
  // Neither an answer nor a failure: nothing this copy offers now gives it, and the tool was never asked.
  if (!failed && connection.account) return missing("off", null, null);
  const since = failed ? ((await connections.getById(connectionId))?.health.since ?? null) : null;
  return { ...missing("failed", since), ...(failed?.code === "query_refused" ? { never: true as const } : {}) };
}
