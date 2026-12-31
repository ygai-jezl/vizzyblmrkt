import { createHash } from "node:crypto";
import { numberKey, type ResultNumber } from "@/lib/types/brandResult";
import type { ResultWeekDoc } from "@/lib/types/resultWeek";
import { regionalStoreFor } from "./ontologyEvents";
import { TenantCollection, type WhereClause } from "./repository";
import type { FirestoreLike, TenantContext } from "./types";

/**
 * The weeks of a brand's one number (BRAND_RESULT_ENABLED), and their only writer. A row may wait,
 * and once it is kept it never changes, however often the week is looked at again. What takes one
 * away is Disconnect, for the weeks counted from that tool, and Change property, for those of the
 * account it read before: both promise to delete what came from it.
 *
 * forTenant gives them read only, so a write that skips this file fails typecheck.
 */
export const RESULT_WEEKS = "result_weeks";

/** One row for each number in each week. The number's part is a hash: an event's name can hold any letter. */
export function resultWeekId(tenantId: string, week: string, number: ResultNumber): string {
  return `rw_${tenantId}_${week}_${createHash("sha256").update(numberKey(number)).digest("hex").slice(0, 12)}`;
}

const weeksOf = (ctx: TenantContext, db?: FirestoreLike) => new TenantCollection<ResultWeekDoc>(regionalStoreFor(ctx, db), RESULT_WEEKS, ctx.tenantId);

/** A number's rows for these weeks, by week. A week with no row isn't there. */
export async function readResultWeeks(ctx: TenantContext, number: ResultNumber, weeks: readonly string[], db?: FirestoreLike): Promise<Map<string, ResultWeekDoc>> {
  const stored = weeksOf(ctx, db);
  const rows = await Promise.all(weeks.map((week) => stored.getById(resultWeekId(ctx.tenantId, week, number))));
  return new Map(rows.flatMap((row) => (row ? [[row.week, row] as const] : [])));
}

export type ResultWeekWrite = Omit<ResultWeekDoc, "id" | "tenantId" | "createdAt" | "updatedAt">;

/** Writes a week, unless it is already kept. Gives the row as it then stands. */
export async function writeResultWeek(ctx: TenantContext, row: ResultWeekWrite, at: string, db?: FirestoreLike): Promise<ResultWeekDoc> {
  const { doc } = await weeksOf(ctx, db).upsert(
    resultWeekId(ctx.tenantId, row.week, row.number),
    () => ({ ...row, createdAt: at, updatedAt: at }),
    (there) => (there.state === "kept" ? null : { ...row, updatedAt: at }),
  );
  return doc;
}

/** Deletes the weeks counted from one tool's connection: all of them, or those of the accounts it read before, by their generations. */
export async function eraseResultWeeks(ctx: TenantContext, connectionId: string, gens: "all" | readonly number[], db?: FirestoreLike): Promise<number> {
  const theirs: WhereClause = ["number.connectionId", "==", connectionId];
  if (gens === "all") return weeksOf(ctx, db).deleteWhere([theirs]);
  let erased = 0;
  for (const gen of new Set(gens)) erased += await weeksOf(ctx, db).deleteWhere([theirs, ["gen", "==", gen]]);
  return erased;
}
