import { readPicks } from "@/lib/loops/picks/keep";
import { habitOf } from "@/lib/loops/picks/rule";
import { isWorkKindLearningOn } from "./flags";
import type { KindHabits } from "./measureKind";
import { brandIn, type WorkBrand, type WorkDeps, type WorkScope } from "./scope";
import { KIND_RULES, type KindRule } from "./types";

/**
 * The kind of win a brand's team keeps setting where Work's rule suggests one
 * (WORK_KIND_LEARNING_ENABLED, Work task 54): counted, by the rule that matched, from the choices
 * src/lib/work/service.ts keeps. The add page, the task page and the server on save all read it here,
 * so what a person sees suggested is what is kept as suggested. Server only.
 */

/** The brand whose choices a task's kind is kept with and suggested from: its own, or for a whole business task the one the person works in. */
export function kindBrandOf(scope: WorkScope, brandId: string | null | undefined): WorkBrand | undefined {
  return brandId ? brandIn(scope, brandId) : scope.session;
}

/**
 * What the team keeps setting for each of these rules, in the brand's own region; a rule with nothing
 * settled has no entry. Empty while it is off. A read that fails leaves the rule's own suggestion.
 */
export async function kindHabits(brand: WorkBrand | undefined, deps: WorkDeps, rules: readonly KindRule[] = KIND_RULES): Promise<KindHabits> {
  if (!brand || !rules.length || !isWorkKindLearningOn()) return {};
  try {
    const kept = await readPicks({ tenantId: brand.id, region: brand.region, source: "system" }, "work_measure_kind", rules, deps.regionDb?.(brand.region));
    return Object.fromEntries(
      rules.flatMap((rule, i) => {
        const habit = habitOf(kept[i]!);
        return habit ? [[rule, habit]] : [];
      }),
    );
  } catch (err) {
    console.warn("[work] reading the kinds of win a team keeps setting failed:", err instanceof Error ? err.name : "error");
    return {};
  }
}
