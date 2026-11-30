import { hasLiveWorkKeyIn } from "@/lib/tenant";
import { isWorkKeysEnabled } from "../flags";
import { nowOf, type WorkDeps, type WorkScope } from "../scope";

/**
 * Whether the organisation builds software (K's Work slice, decision 23): a brand the person sees
 * has a connected repo, or one of those brands has a live Work key. Only then do Work's screens
 * show Connect an AI app, the foot line about Work keys, a task's Agent can build, Next for the
 * agent and Copy for your coding agent, the list's chips from coding agents, and Sessions. So a
 * bakery or a plant shop with no repo and no key sees Work as it always was.
 *
 * Off (WORK_KEYS_ENABLED) it is false with no read. The repos are on the scope already; the key
 * half is one read with limit 1 (hasLiveWorkKeyIn), and only when no brand has a repo. A read that
 * fails says no, so a screen never fails for it.
 *
 * The brands are the ones the person sees: an owner's whole organisation, or a member's own brand
 * in the brand view, which is all their Work screens show.
 */
export async function buildsSoftware(scope: WorkScope, deps: WorkDeps = {}): Promise<boolean> {
  if (!isWorkKeysEnabled()) return false;
  if (scope.brands.some((b) => b.repos.length > 0)) return true;
  try {
    return await hasLiveWorkKeyIn(
      scope.brands.map((b) => b.id),
      nowOf(deps),
      deps.controlDb,
    );
  } catch (err) {
    console.warn("[work] the live key read failed", err instanceof Error ? err.message : err);
    return false;
  }
}
