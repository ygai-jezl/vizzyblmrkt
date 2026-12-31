import { todayIn } from "@/lib/connectors/period";
import type { TenantContext } from "@/lib/tenant/types";
import type { ResultNumber } from "@/lib/types/brandResult";
import { countWeek, type CountDeps, type CountedBrand, type WeekCount } from "./count";
import type { ResultOption } from "./options";
import { missingInWords, valueInWords } from "./say";
import { lastWeek, readyOn, zoneOf, type ResultWeek } from "./week";
import { RESULT_WORDS as W } from "./words";

/** A count of last week in words: "14 last week", or why there is none. Null when there was nothing to count yet. */
export function lastWeekOf(count: WeekCount, kind: ResultNumber["kind"], week: ResultWeek, now: Date): string | null {
  if (count.state === "before") return null;
  // Until the week is ready its tool may not have finished it: east of UTC, Sunday isn't over there on Monday morning.
  const early = todayIn(now, week.timeZone) < readyOn(week);
  if (count.state === "missing") return early && count.missing.why === "partial" ? W.lastNotIn : missingInWords(count.missing, week.timeZone);
  const value = valueInWords(count.value, count.currency);
  const said = W.lastWeek(count.inexact ? W.about(value) : value);
  // What sees the site goes on adding to a day for up to two after it.
  return early && kind === "action" ? W.soFar(said) : said;
}

/**
 * What something a brand could pick came to last week (BRAND_RESULT_ENABLED), in words, so it picks
 * knowing that YouGrow can count it. Counted for this look only, and never kept. Throws when our own
 * records couldn't be read.
 */
export async function lastWeekInWords(ctx: TenantContext, brand: CountedBrand & { timeZone?: string | null }, option: ResultOption, deps: CountDeps = {}): Promise<string | null> {
  const now = deps.now ?? new Date();
  const week = lastWeek(now, zoneOf(brand.timeZone));
  return lastWeekOf(await countWeek(ctx, brand, { ...option, at: now.toISOString() }, week, { ...deps, now }), option.number.kind, week, now);
}
