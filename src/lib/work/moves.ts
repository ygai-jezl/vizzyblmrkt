import { bringWorkAlong, listBrandsWithWorkLeft, putOffWorkLeft, WORK_MOVE_RETRY_MS, type WorkStores } from "@/lib/tenant";

/**
 * The scheduled run that finishes what a brand's move left behind (src/lib/tenant/workMoves.ts), run by
 * the lifecycle tick (src/app/api/admin/lifecycle/tick/route.ts) while PLANS_ENABLED is on, whatever
 * WORK_ENABLED says. One query finds the brands that are due, which is nearly always none. Each brand is
 * looked through within what is left of the run's time: a big one stops there and carries on next time.
 *
 * Its lines name brands and organisations by id only, never a task.
 */
export const WORK_MOVES = {
  /** Brands a run. The rest are due still. */
  BRANDS: 20,
  /** Nothing starts with less than this left. */
  MIN_LEFT_MS: 3_000,
} as const;

export interface WorkMovesResult {
  /** Brands looked through. */
  brands: number;
  /** Tasks taken along. */
  tasks: number;
  /** Brands with an organisation still to be looked through. */
  left: number;
}

export async function finishWorkMoves({ deadlineMs }: { deadlineMs: number }, deps: { stores?: WorkStores; clock?: () => number } = {}): Promise<WorkMovesResult> {
  const clock = deps.clock ?? Date.now;
  const enough = () => deadlineMs - clock() < WORK_MOVES.MIN_LEFT_MS;
  const out: WorkMovesResult = { brands: 0, tasks: 0, left: 0 };
  for (const id of await listBrandsWithWorkLeft(new Date(clock()), WORK_MOVES.BRANDS, deps.stores?.controlDb)) {
    if (enough()) break;
    out.brands += 1;
    try {
      const { tasks, left, why } = await bringWorkAlong(id, "system", deps.stores, { now: new Date(clock()), enough });
      out.tasks += tasks;
      if (left.length) out.left += 1;
      if (tasks) console.info(`[work-moves] ${tasks} of ${id}'s tasks taken along, left behind by a move that stopped part way`);
      if (why) console.warn(`[work-moves] ${id} still has Work in ${left.join(", ")}, looked for again in half an hour: ${why}`);
      else if (left.length && enough()) console.info(`[work-moves] ${id} isn't through yet, and the next run carries on: ${left.join(", ")}`);
    } catch (err) {
      out.left += 1;
      console.warn(`[work-moves] ${id} couldn't be looked through, and is tried again in half an hour:`, err instanceof Error ? err.message.slice(0, 200) : "error");
      await putOffWorkLeft(id, new Date(clock() + WORK_MOVE_RETRY_MS).toISOString(), deps.stores?.controlDb).catch(() => {});
    }
  }
  return out;
}
