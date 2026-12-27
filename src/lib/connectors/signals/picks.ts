import { keepPick, type PickDeps } from "@/lib/loops/picks/keep";
import type { TenantContext } from "@/lib/tenant/types";
import { DATA_SIGNAL_RULES } from "@/lib/types/dataSignal";
import { SIGNAL_NUMBERS } from "@/lib/types/loopPicks";

/** Search Console's own numbers among a suggestion's, or null when it has none. */
function searchNumbers(v: unknown): Partial<Record<(typeof SIGNAL_NUMBERS)[number], number>> | null {
  const given = (v ?? {}) as Record<string, unknown>;
  const kept = Object.fromEntries(SIGNAL_NUMBERS.flatMap((k) => (typeof given[k] === "number" ? [[k, given[k]]] : [])));
  return Object.keys(kept).length ? kept : null;
}

/**
 * What a person did with a suggestion from collected numbers, or with a question one proposed on the
 * brand map, beside the numbers it was made from (PICKS_KEPT_ENABLED, Work task 54): planned an
 * article from it, kept its question, or dismissed it. By the rule that made it, from the row or the
 * proposal as it was before its values were cleared.
 *
 * Search Console's numbers only, never the search or the page, and never another connection's
 * numbers shown beside them: what is kept goes when Search Console's data is erased
 * (src/lib/connectors/erase.ts), and nothing says it came from anywhere else. Never throws.
 */
export async function keepSignalPick(ctx: TenantContext, made: unknown, picked: "planned" | "kept" | "dismissed", deps: PickDeps = {}): Promise<void> {
  const s = (made ?? {}) as { rule?: unknown; numbers?: unknown; before?: unknown };
  const rule = DATA_SIGNAL_RULES.find((r) => r === s.rule);
  const numbers = searchNumbers(s.numbers);
  if (rule && numbers) await keepPick(ctx, "data_signals", rule, { picked, numbers, before: searchNumbers(s.before) }, deps);
}
