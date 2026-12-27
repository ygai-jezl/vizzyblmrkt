import { createHash } from "node:crypto";
import { forTenant } from "@/lib/tenant";
import { addToLoopDay, loopDayId, pickCountsTtlAt, picksTtlAt, readLoopDays, readLoopDaysTx, runLoopsTransaction, setLoopDayTx } from "@/lib/tenant/loops";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { PICK_PLACES, type FollowUpPick, type PickEntry, type PickPlace, type PickSituation } from "@/lib/types/loopPicks";
import { OPTION_ID } from "@/lib/types/recordField";
import { LOOP_RULES } from "../registry";
import { isPicksKeptEnabled } from "./flags";

/**
 * Keeping what people pick beside what was suggested (PICKS_KEPT_ENABLED, Work task 54), in the
 * brand's own region. Nothing learns from it yet.
 *
 * - One document per situation (src/lib/types/loopPicks.ts), with its newest choices: the counts
 *   learner needs only those. A thing chosen for twice keeps one choice, its last.
 * - Every choice is held to its place's strict shape first, so one with a word in it is dropped,
 *   never trimmed to fit.
 * - A choice is kept after the person's own action is saved, and never fails it: anything that goes
 *   wrong is logged without the choice and forgotten.
 * Server only.
 */

export interface PickDeps {
  db?: FirestoreLike;
  now?: Date;
}

/** How many choices a situation keeps: a suggestion from numbers keeps more, as a cut off is moved by their spread. */
const KEEP: Record<PickPlace, number> = {
  work_measure_kind: LOOP_RULES.picksKept,
  image_style_pick: LOOP_RULES.picksKept,
  image_style_suggestion: LOOP_RULES.picksKept,
  lifecycle_lines: LOOP_RULES.picksKept,
  data_signals: LOOP_RULES.signalPicksKept,
};

/** The first 12 hex of a hash of these ids: a piece's name, or a journey email's, that says nothing by itself. */
export function pickHash(...ids: readonly string[]): string {
  return createHash("sha256").update(JSON.stringify(ids)).digest("hex").slice(0, 12);
}

/** The choices a stored document holds that still fit their place, oldest first. Pure. */
export function picksOf<P extends PickPlace>(place: P, d: unknown): PickEntry<P>[] {
  const stored = (d as { picks?: unknown } | null | undefined)?.picks;
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((e) => {
    const p = PICK_PLACES[place].entry.safeParse(e);
    return p.success ? [p.data as PickEntry<P>] : [];
  });
}

/** The thing a choice was made for, or null in a place that names none. */
function pieceOf<P extends PickPlace>(e: PickEntry<P>): string | null {
  return "piece" in e ? e.piece : null;
}

/** A situation's choices with one more: the same piece's last choice goes, and so do the oldest past the place's limit. Pure. */
export function withPick<P extends PickPlace>(place: P, picks: readonly PickEntry<P>[], pick: PickEntry<P>): PickEntry<P>[] {
  const mine = pieceOf(pick);
  return [...picks.filter((e) => mine === null || pieceOf(e) !== mine), pick].slice(-KEEP[place]);
}

/**
 * Keep one choice. Never throws; false when it wasn't kept (the switch off, a value that doesn't
 * fit, or a failed write). With `onlyReplaces`, for a default that may be nobody's choice, only in
 * place of another choice kept for the same piece: one that says the same keeps its day and its place.
 */
export async function keepPick<P extends PickPlace>(ctx: TenantContext, place: P, situation: PickSituation<P>, pick: Omit<PickEntry<P>, "on">, deps: PickDeps = {}, how: { onlyReplaces?: boolean } = {}): Promise<boolean> {
  if (!isPicksKeptEnabled()) return false;
  try {
    const now = deps.now ?? new Date();
    const key = PICK_PLACES[place].situation.safeParse(situation);
    const entry = PICK_PLACES[place].entry.safeParse({ ...pick, on: now.toISOString().slice(0, 10) });
    if (!key.success || !entry.success) {
      console.warn(`[picks] a choice in ${place} didn't fit its shape, so it wasn't kept`);
      return false;
    }
    const id = loopDayId.picks(ctx.tenantId, place, key.data as string);
    const mine = entry.data as PickEntry<P>;
    return await runLoopsTransaction(
      ctx,
      async (txn) => {
        const [doc] = await readLoopDaysTx(txn, ctx, [id], deps.db);
        const kept = picksOf(place, doc?.d);
        const before = kept.find((e) => pieceOf(e) === pieceOf(mine));
        if (how.onlyReplaces && (!before || before.picked === mine.picked)) return false;
        setLoopDayTx(txn, ctx, id, { picks: withPick(place, kept, mine) }, { ttlAt: picksTtlAt(now) }, deps.db);
        return true;
      },
      deps.db,
    );
  } catch (err) {
    console.warn(`[picks] keeping a choice in ${place} failed:`, err instanceof Error ? err.name : "error");
    return false;
  }
}

/** A brand's kept choices for these situations of a place, oldest first; a situation with none is an empty list. */
export async function readPicks<P extends PickPlace>(ctx: TenantContext, place: P, situations: readonly PickSituation<P>[], db?: FirestoreLike): Promise<PickEntry<P>[][]> {
  const docs = await readLoopDays(ctx, situations.map((s) => loopDayId.picks(ctx.tenantId, place, s as string)), db);
  return docs.map((doc) => picksOf(place, doc?.d));
}

/**
 * Let a place's kept choices go, whatever the switch says. For numbers a connection was the source
 * of, when what it collected is erased: a choice doesn't say which connection, so all of the place's
 * go. Throws when it can't, so the erase that asked is tried again.
 */
export async function forgetPicks<P extends PickPlace>(ctx: TenantContext, place: P, situations: readonly PickSituation<P>[], db?: FirestoreLike): Promise<void> {
  const ids = situations.map((s) => loopDayId.picks(ctx.tenantId, place, s as string));
  const kept = await readLoopDays(ctx, ids, db);
  await Promise.all(kept.flatMap((doc) => (doc ? [forTenant(ctx, db).loopDays.delete(doc.id)] : [])));
}

/** The most days a follow-up is counted at: anything longer counts there, so one odd date never makes a count of its own. */
const FOLLOWUP_DAYS_MAX = 90;

/**
 * Count one follow-up a person dealt with, by its board stage and how many days it had been quiet or
 * past its date. Counts only, added with no read: nothing kept names the investor, the follow-up or
 * the day it was decided, and when the counts go says only a month. Never throws.
 */
export async function countFollowUpPick(ctx: TenantContext, input: { stage: string; due: "quiet" | "next_step"; days: number; pick: FollowUpPick }, deps: PickDeps = {}): Promise<boolean> {
  if (!isPicksKeptEnabled()) return false;
  if (!OPTION_ID.test(input.stage) || !Number.isInteger(input.days) || input.days < 0) return false;
  const days = `d${Math.min(input.days, FOLLOWUP_DAYS_MAX)}`;
  try {
    const now = deps.now ?? new Date();
    await addToLoopDay(ctx, loopDayId.picks(ctx.tenantId, "investor_quiet", "counts"), { n: { [input.stage]: { [input.due]: { [days]: { [input.pick]: 1 } } } } }, { ttlAt: pickCountsTtlAt(now) }, deps.db);
    return true;
  } catch (err) {
    console.warn("[picks] counting a follow-up failed:", err instanceof Error ? err.name : "error");
    return false;
  }
}
