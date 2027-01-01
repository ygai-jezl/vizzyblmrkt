import { LIVE_LIMITS } from "@/lib/connectors/manifest";
import type { TenantContext } from "@/lib/tenant/types";
import type { CountDeps, WeekCount } from "./count";
import { lastWeekOf } from "./lastWeek";
import { namedApart } from "./app";
import { ACTIONS_SOURCE, type ResultOption, type ToolAccount } from "./options";
import { missingInWords } from "./say";
import { askTool, covers, notUsed } from "./tool";
import { lastWeek, zoneOf } from "./week";
import { RESULT_WORDS as W } from "./words";

/** What one account with a tool sees on the brand's site: each action it marks, and what it came to last week. */
export interface AccountActions extends ToolAccount {
  actions: Array<ResultOption & { said: string | null }>;
  /** Why there are none to show, and where to put that right. */
  problem?: { said: string; href?: string };
}

/** What the site calls an action, as somebody would read it: "Booking completed" for booking_completed, and any other as it is. */
const readable = (action: string): string => (/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(action) ? action[0]!.toUpperCase() + action.slice(1).replaceAll("_", " ") : action);

/**
 * What a brand can pick of what people do on its site (BRAND_RESULT_ENABLED): only what the site marks
 * as worth counting. The tool is asked now, one question for each account, with last week's count of
 * every one in the same answer, so nobody picks something that never happens without seeing it. An
 * account that can't be read says so and never hides another.
 */
export function siteActions(ctx: TenantContext, brand: { timeZone?: string | null }, accounts: readonly ToolAccount[], deps: CountDeps = {}): Promise<AccountActions[]> {
  const now = deps.now ?? new Date();
  const week = lastWeek(now, zoneOf(brand.timeZone));
  return Promise.all(
    accounts.map(async ({ connectionId, source }): Promise<AccountActions> => {
      const tool = { connectionId, source };
      try {
        const answer = await askTool(ctx, tool, ACTIONS_SOURCE.use, { measures: ACTIONS_SOURCE.measures, by: "action", period: { from: week.from, to: week.to }, limit: LIVE_LIMITS.maxRows }, { ...deps, now });
        if ("missing" in answer) {
          const { href } = answer.missing;
          return { ...tool, actions: [], problem: { said: missingInWords(answer.missing, week.timeZone), ...(href ? { href } : {}) } };
        }
        const { read } = answer;
        const often = new Map(read.rows.flatMap(({ keys, m }) => (keys.action && typeof m.ga4Actions === "number" ? [[keys.action, m.ga4Actions] as const] : [])));
        const names = namedApart(new Map([...often.keys()].map((action) => [action, readable(action)])));
        // As a week of one of them is counted (count.ts).
        const countOf = (value: number): WeekCount => {
          if (!covers(read, week)) return { state: "missing", ...notUsed(tool, "partial") };
          if (read.inexact && !value) return { state: "missing", ...notUsed(tool, "inexact") };
          return { state: "counted", value, ...(read.inexact ? { inexact: true } : {}) };
        };
        return { ...tool, actions: [...often].map(([action, n]) => ({ number: { kind: "action", connectionId, action }, name: names.get(action)!, source, said: lastWeekOf(countOf(n), "action", week, now) })) };
      } catch (err) {
        console.warn("[results] what the site marks is unavailable:", err instanceof Error ? err.message : err);
        return { ...tool, actions: [], problem: { said: W.notChecked } };
      }
    }),
  );
}
