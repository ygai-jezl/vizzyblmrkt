import { createHash } from "node:crypto";
import { z } from "zod";
import { forTenant } from "@/lib/tenant";
import { addToLoopDay, loopDayId, pickCountsTtlAt, picksTtlAt, readLoopDays, readLoopDaysTx, runLoopsTransaction, setLoopDayTx, ttlMs } from "@/lib/tenant/loops";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { FOLLOWUP_DAYS_MAX, PICK_PLACES, PickDay, QuietAnswerSchema, type FollowUpPick, type PickEntry, type PickPlace, type PickSituation, type QuietAnswer } from "@/lib/types/loopPicks";
import { OPTION_ID } from "@/lib/types/recordField";
import { LOOP_RULES } from "../registry";
import type { AnswersSince } from "./cutoff";
import { isPicksKeptEnabled, isRuleResultsKeptEnabled } from "./flags";

/**
 * Keeping what people pick beside what was suggested (PICKS_KEPT_ENABLED, Work task 54), in the
 * brand's own region. The counting learner (./rule.ts) reads some of it back, each place behind its
 * own switch; the rest waits.
 *
 * - One document per situation (src/lib/types/loopPicks.ts), with its newest choices: the counting
 *   learner needs only those. A thing chosen for twice keeps one choice, its last.
 * - Beside the choices, the day a person said no to a suggestion counted from them, so it stays away
 *   a while. It goes when they do.
 * - And how many answers a situation has had in all (RULE_RESULTS_KEPT_ENABLED), with how many it had
 *   at that last no, and when what they suggest was last changed, as only its newest choices are kept:
 *   an offer (./cutoff.ts) waits for so many more of them.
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
  refresh_due: LOOP_RULES.picksKept,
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

/** The day a person last said no to what a stored document's choices suggest, or null. */
function saidNoOf(d: unknown): string | null {
  const p = PickDay.safeParse((d as { saidNo?: unknown } | null | undefined)?.saidNo);
  return p.success ? p.data : null;
}

const Count = z.number().int().min(0);
const countOf = (d: unknown, k: "n" | "nAtNo" | "nAtChange"): number | null => {
  const p = Count.safeParse((d as Record<string, unknown> | null | undefined)?.[k]);
  return p.success ? p.data : null;
};
interface Besides {
  saidNo: string | null;
  /** Every answer there has been, how many of them at the last no, and at the last change. */
  n: number | null;
  nAtNo: number | null;
  nAtChange: number | null;
}
/** What a stored document holds beside its choices, with what a write changes: only what it has. */
const besides = (d: unknown, change: Partial<Besides>) => {
  const all: Besides = { saidNo: saidNoOf(d), n: countOf(d, "n"), nAtNo: countOf(d, "nAtNo"), nAtChange: countOf(d, "nAtChange"), ...change };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null));
};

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
        // A choice changed for the same thing is still one answer. Ones from before the count start it.
        const had = countOf(doc?.d, "n") ?? (isRuleResultsKeptEnabled() ? kept.length : null);
        const again = before && pieceOf(mine) !== null ? kept.indexOf(before) : -1;
        const n = had === null ? null : had + (again < 0 ? 1 : 0);
        // One given again since a no or a change is new to it, so it no longer counts among those before: they are the ones ahead of the newest n - mark.
        const mark = (k: "nAtNo" | "nAtChange") => {
          const m = countOf(doc?.d, k);
          return m !== null && had !== null && again >= 0 && again < kept.length - (had - m) ? m - 1 : m;
        };
        setLoopDayTx(txn, ctx, id, { picks: withPick(place, kept, mine), ...besides(doc?.d, { n, nAtNo: mark("nAtNo"), nAtChange: mark("nAtChange") }) }, { ttlAt: picksTtlAt(now) }, deps.db);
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
  return (await readKept(ctx, place, situations, db)).map((k) => k.picks);
}

/** What a situation keeps: its choices, oldest first, and the day a person last said no to what they suggest. */
export interface Kept<P extends PickPlace> extends AnswersSince {
  picks: PickEntry<P>[];
  /**
   * Every answer it has had. How many of them came after that last no is `sinceNo` (all of them when
   * nobody said no; for a no from before they were counted, those on a later day), and after what
   * they suggest last changed, `sinceChange`.
   */
  answers: number;
}

function keptOf<P extends PickPlace>(place: P, d: unknown): Kept<P> {
  const picks = picksOf(place, d);
  const answers = countOf(d, "n") ?? picks.length;
  const saidNo = saidNoOf(d);
  const atNo = countOf(d, "nAtNo");
  return { picks, saidNo, answers, sinceNo: saidNo && atNo === null ? picks.filter((p) => p.on > saidNo).length : Math.max(0, answers - (atNo ?? 0)), sinceChange: Math.max(0, answers - (countOf(d, "nAtChange") ?? 0)) };
}

/** The same read, with the day a person said no beside each situation's choices. */
export async function readKept<P extends PickPlace>(ctx: TenantContext, place: P, situations: readonly PickSituation<P>[], db?: FirestoreLike): Promise<Kept<P>[]> {
  const docs = await readLoopDays(ctx, situations.map((s) => loopDayId.picks(ctx.tenantId, place, s as string)), db);
  return docs.map((doc) => keptOf(place, doc?.d));
}

/**
 * Keep that a person said no to what these choices suggest, so it stays away LOOP_RULES.quietDays
 * (staysAway in ./rule.ts). Only the day, and how many answers there were, beside the choices and gone when they go: with none left
 * there is nothing to hold back. Throws when it can't be saved, as a person pressed a button for it.
 */
export async function sayNo<P extends PickPlace>(ctx: TenantContext, place: P, situation: PickSituation<P>, deps: PickDeps = {}): Promise<void> {
  await decide(ctx, loopDayId.picks(ctx.tenantId, place, PICK_PLACES[place].situation.parse(situation) as string), "no", (d) => picksOf(place, d), deps);
}

/**
 * Keep that what these choices suggest has just changed (an admin took an offer, or put the number
 * back), so only answers from here on count toward changing it again, and an earlier no is over.
 * Throws when it can't be saved, as sayNo does.
 */
export async function startAgain<P extends PickPlace>(ctx: TenantContext, place: P, situation: PickSituation<P>, deps: PickDeps = {}): Promise<void> {
  await decide(ctx, loopDayId.picks(ctx.tenantId, place, PICK_PLACES[place].situation.parse(situation) as string), "change", (d) => picksOf(place, d), deps);
}

/** Say no, or that it changed, beside a document's choices. Nothing to do when there are none. */
async function decide(ctx: TenantContext, id: string, said: "no" | "change", read: (d: unknown) => unknown[], deps: PickDeps): Promise<void> {
  const now = deps.now ?? new Date();
  await runLoopsTransaction(
    ctx,
    async (txn) => {
      const [doc] = await readLoopDaysTx(txn, ctx, [id], deps.db);
      if (!doc) return;
      // The day they go stays the one their last choice set: neither is a choice.
      const goes = ttlMs(doc.ttlAt);
      const picks = read(doc.d);
      const n = countOf(doc.d, "n") ?? (isRuleResultsKeptEnabled() ? picks.length : null);
      const change = said === "no" ? { saidNo: now.toISOString().slice(0, 10), n, nAtNo: n } : { saidNo: null, n, nAtNo: null, nAtChange: n };
      setLoopDayTx(txn, ctx, id, { picks, ...besides(doc.d, change) }, { ttlAt: goes === null ? picksTtlAt(now) : new Date(goes) }, deps.db);
    },
    deps.db,
  );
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

const quietAnswersId = (ctx: TenantContext) => loopDayId.picks(ctx.tenantId, "investor_quiet", "last");

function quietAnswersOf(d: unknown): QuietAnswer[] {
  const stored = (d as { picks?: unknown } | null | undefined)?.picks;
  return Array.isArray(stored) ? stored.flatMap((e) => QuietAnswerSchema.safeParse(e).data ?? []) : [];
}

/**
 * Keep what a person did with one follow-up raised because it went quiet (RULE_RESULTS_KEPT_ENABLED),
 * after the ones before it: its days and followed up or dismissed, nothing else, and when they go
 * says only a month. In order, they could still be matched to the follow-ups the brand closed last,
 * which name their investor: so they stay in the brand, and only a count is ever shown. Beside
 * them, how many there have been. Never throws.
 */
export async function keepQuietAnswer(ctx: TenantContext, input: { days: number; pick: FollowUpPick }, deps: PickDeps = {}): Promise<boolean> {
  if (!isPicksKeptEnabled() || !isRuleResultsKeptEnabled()) return false;
  const answer = QuietAnswerSchema.safeParse({ days: Math.min(input.days, FOLLOWUP_DAYS_MAX), picked: input.pick });
  if (!answer.success) return false;
  try {
    const id = quietAnswersId(ctx);
    const now = deps.now ?? new Date();
    await runLoopsTransaction(
      ctx,
      async (txn) => {
        const [doc] = await readLoopDaysTx(txn, ctx, [id], deps.db);
        const before = quietAnswersOf(doc?.d);
        const n = (countOf(doc?.d, "n") ?? before.length) + 1;
        setLoopDayTx(txn, ctx, id, { picks: [...before, answer.data].slice(-LOOP_RULES.quietAnswersKept), ...besides(doc?.d, { n }) }, { ttlAt: pickCountsTtlAt(now) }, deps.db);
      },
      deps.db,
    );
    return true;
  } catch (err) {
    console.warn("[picks] keeping a follow-up's answer failed:", err instanceof Error ? err.name : "error");
    return false;
  }
}

/** A brand's answers to quiet follow-ups, oldest first, with how many there have been, and since the last no and the last change. */
export async function readQuietAnswers(ctx: TenantContext, db?: FirestoreLike): Promise<{ picks: QuietAnswer[]; answers: number } & AnswersSince> {
  const [doc] = await readLoopDays(ctx, [quietAnswersId(ctx)], db);
  const picks = quietAnswersOf(doc?.d);
  const answers = countOf(doc?.d, "n") ?? picks.length;
  const since = (k: "nAtNo" | "nAtChange") => Math.max(0, answers - (countOf(doc?.d, k) ?? 0));
  return { picks, answers, saidNo: saidNoOf(doc?.d), sinceNo: since("nAtNo"), sinceChange: since("nAtChange") };
}

/** An admin kept how long an investor is quiet as it is ("no"), or it has just changed: sayNo and startAgain for those answers. */
export async function answerQuietOffer(ctx: TenantContext, said: "no" | "change", deps: PickDeps = {}): Promise<void> {
  await decide(ctx, quietAnswersId(ctx), said, quietAnswersOf, deps);
}
