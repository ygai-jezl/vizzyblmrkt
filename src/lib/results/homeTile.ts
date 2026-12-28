import type { Tile } from "@/lib/nav/homeTiles";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ResultPick } from "@/lib/types/brandResult";
import { isBrandResultEnabled } from "./flags";
import { changeInWords, missingInWords, nextInWords, valueInWords, weekInWords } from "./say";
import { readResultView, type ResultView } from "./view";
import { RESULT_WORDS as W } from "./words";

/** Where the number lives, and where it is picked. */
export const RESULT_HREF = "/admin/analytics";

function hintOf({ week, next, change, timeZone }: ResultView): string {
  if (!week) return next ? nextInWords(next, timeZone) : "";
  if (week.missing) return `${weekInWords(week)}. ${missingInWords(week.missing, timeZone)}`;
  return change === null ? weekInWords(week) : `${weekInWords(week)}. ${changeInWords(change, week.currency)}`;
}

/**
 * The brand's one number as the first tile on Home (BRAND_RESULT_ENABLED), leading to its week on
 * Insights: the same week the card there shows, by its own dates. With nothing picked, an admin is
 * pointed to the question and a member sees Home as it was.
 */
export async function numberTile(
  ctx: TenantContext,
  brand: { createdAt: string; timeZone?: string | null; resultPick?: ResultPick } | null,
  deps: { db?: FirestoreLike; now?: Date } = {},
): Promise<Tile | null> {
  if (!isBrandResultEnabled() || !brand) return null;
  if (!brand.resultPick) return ctx.role === "admin" ? { label: W.homePick, value: "—", hint: W.homePickHint, href: RESULT_HREF } : null;
  const view = await readResultView(ctx, brand, deps).catch((err: unknown) => {
    console.warn("[results] Home's number unavailable:", err instanceof Error ? err.message : err);
    return null;
  });
  const value = view?.week?.value ?? null;
  return { label: brand.resultPick.name, value: value === null ? "—" : valueInWords(value, view!.week!.currency), hint: view ? hintOf(view) : W.homeUnread, href: RESULT_HREF };
}
