import { todayIn } from "@/lib/connectors/period";
import type { TenantContext } from "@/lib/tenant/types";
import { countWeek, type CountDeps, type CountedBrand } from "./count";
import type { ResultOption } from "./options";
import { missingInWords, valueInWords } from "./say";
import { lastWeek, readyOn, zoneOf } from "./week";
import { RESULT_WORDS as W } from "./words";

/**
 * What something a brand could pick came to last week (BRAND_RESULT_ENABLED), in words, so it picks
 * knowing that YouGrow can count it: "14 last week", or why it can't be. Null when there was nothing
 * to count yet. Counted for this look only, and never kept. Throws when our own records couldn't be read.
 */
export async function lastWeekInWords(ctx: TenantContext, brand: CountedBrand & { timeZone?: string | null }, option: ResultOption, deps: CountDeps = {}): Promise<string | null> {
  const [now, zone] = [deps.now ?? new Date(), zoneOf(brand.timeZone)];
  const week = lastWeek(now, zone);
  const count = await countWeek(ctx, brand, { ...option, at: now.toISOString() }, week, { ...deps, now });
  if (count.state === "counted") return W.lastWeek(valueInWords(count.value, count.currency));
  if (count.state === "before") return null;
  // Until the week is ready its tool may not have finished it: east of UTC, Sunday isn't over there on Monday morning.
  if (count.missing.why === "partial" && todayIn(now, zone) < readyOn(week)) return W.lastNotIn;
  return missingInWords(count.missing, zone);
}
