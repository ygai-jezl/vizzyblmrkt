import { isAutopilotEnabled, isNextUpKeepUpEnabled } from "@/lib/autopilot/flags";
import { countStamped } from "@/lib/loops/decisions";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandMapPageFacts } from "@/lib/types/brandMapPage";
import { NEXT_UP_DONE_KEPT, nextUpDocId, type NextUpDoc, type NextUpDone, type NextUpPick, type NextUpTaken } from "@/lib/types/autopilot";

/**
 * Picks leaving Next up (src/lib/nextUp). Kept apart from pick.ts, which reads half the app, so
 * the article paths that call the page row hook stay light: this reads only the tenant layer, the
 * types and the loops counters.
 *
 * Next up keeps up (NEXT_UP_KEEP_UP_ENABLED): once a pick's question has an article, the pick
 * moves to Done lately (`done`, newest first, 10 kept), writing and then live. A pick a run takes,
 * or one added to a live article's refresh, waits unseen (`taken`) until an article answers it, so
 * nothing unwritten is ever said to be done. Its stamp counts
 * kept once, as when a person uses it: usedPick takes the stamp off, so a pick used by hand and
 * then written counts nothing more. When the last pick leaves, the record says when it is due new
 * picks (`refillAt`); the autopilot lane refills it, so this needs CREATE_ARTICLE_AUTOPILOT_ENABLED.
 * Off: picks leave only as before.
 */

export interface DoneDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

/** Why a pick leaves for Done lately: its question's state and, once known, the article that answers it. */
export interface Retire {
  questionId: string;
  state: NextUpDone["state"];
  planId?: string | null;
  workspaceId?: string | null;
  url?: string | null;
  liveAt?: string | null;
}

const nowOf = (deps: DoneDeps) => (deps.now ?? (() => new Date()))();

/** A pick of a map question, which an article can answer: never a refresh or a combine. Pure. */
export const isQuestionPick = (p: Pick<NextUpPick, "questionId" | "kind">): boolean => p.kind !== "refresh" && p.kind !== "combine" && !p.questionId.includes(":");

/** The map questions a page row answers: its main question and each section's, by id. Pure. */
export function rowQuestionIds(row: Pick<BrandMapPageFacts, "primaryRef" | "questions">): string[] {
  return [...new Set([row.primaryRef, ...(row.questions ?? []).map((q) => q.ref)].filter((id): id is string => Boolean(id)))];
}

/**
 * The patch that empties the list says when new picks are due, only where the autopilot lane
 * (CREATE_ARTICLE_AUTOPILOT_ENABLED) will give them, so the card never promises new picks that won't come.
 */
const refillWhenEmpty = (picks: NextUpPick[], at: string): { refillAt?: string } => (picks.length || !isAutopilotEnabled() ? {} : { refillAt: at });

/** The record's patch for a change worked out by withDone. Pure. */
export const donePatch = (next: NonNullable<ReturnType<typeof withDone>>): Partial<NextUpDoc> => ({
  picks: next.picks,
  done: next.done,
  ...(next.taken ? { taken: next.taken } : {}),
  ...(next.refillAt ? { refillAt: next.refillAt } : {}),
});

/**
 * The record after picks leave for Done lately, and done entries brought up to date, or null when
 * nothing changes. A pick that leaves, or a taken one whose article now exists, goes to the top of
 * Done lately. An entry already there is updated when this is its article (or it has none yet), or
 * when another article answers its question live first; it is never moved back from live by
 * another article. Pure.
 */
export function withDone(
  cur: Pick<NextUpDoc, "picks" | "done" | "taken">,
  retire: Retire[],
  at: string,
): { picks: NextUpPick[]; done: NextUpDone[]; taken?: NextUpTaken[]; left: NextUpPick[]; refillAt?: string } | null {
  let picks = [...cur.picks];
  let done = [...(cur.done ?? [])];
  let taken = cur.taken ? [...cur.taken] : undefined;
  const left: NextUpPick[] = [];
  let changed = false;
  for (const r of retire) {
    const pick = picks.find((p) => p.questionId === r.questionId && isQuestionPick(p));
    const waiting = pick || done.some((d) => d.questionId === r.questionId) ? undefined : taken?.find((t) => t.questionId === r.questionId);
    const from = pick ?? waiting;
    if (from) {
      if (pick) {
        picks = picks.filter((p) => p !== pick);
        left.push(pick);
      } else taken = taken!.filter((t) => t !== waiting);
      done = [
        {
          questionId: from.questionId,
          question: from.question,
          planId: r.planId ?? null,
          workspaceId: r.workspaceId ?? null,
          state: r.state,
          url: r.url ?? null,
          at,
          ...(r.liveAt ? { liveAt: r.liveAt } : {}),
        },
        ...done.filter((d) => d.questionId !== from.questionId),
      ];
      changed = true;
      continue;
    }
    const i = done.findIndex((d) => d.questionId === r.questionId);
    if (i < 0) continue;
    const entry = done[i]!;
    const ours = !entry.planId || !r.planId || entry.planId === r.planId;
    const takesOver = !ours && r.state === "live" && entry.state !== "live";
    if (!ours && !takesOver) continue;
    const next: NextUpDone = {
      ...entry,
      planId: r.planId ?? entry.planId,
      workspaceId: r.planId ? (r.workspaceId ?? null) : entry.workspaceId,
      state: r.state,
      url: r.url ?? (takesOver ? null : entry.url),
      ...(r.liveAt ? { liveAt: r.liveAt } : {}),
    };
    if (JSON.stringify(next) === JSON.stringify(entry)) continue;
    done = done.map((d, k) => (k === i ? next : d));
    changed = true;
  }
  if (!changed) return null;
  return { picks, done: done.slice(0, NEXT_UP_DONE_KEPT), ...(taken ? { taken } : {}), left, ...(left.length ? refillWhenEmpty(picks, at) : {}) };
}

/**
 * More to write in the same transaction, from the picks still on the list and the record as it is
 * (chips.ts: their numbers, and when they were checked), or null for nothing more.
 */
export type AlsoPatch = (picks: NextUpPick[], cur: NextUpDoc) => Partial<Pick<NextUpDoc, "picks" | "checkedAt">> | null;

/**
 * Move picks to Done lately, or bring their done entries up to date (NEXT_UP_KEEP_UP_ENABLED), in
 * one transaction with whatever `also` adds, then count each pick that left kept against its
 * stamp. The record as saved, or null when nothing changed. Off: nothing is read or written.
 */
export async function retirePicks(ctx: TenantContext, retire: Retire[], deps: DoneDeps = {}, also?: AlsoPatch): Promise<NextUpDoc | null> {
  if (!isNextUpKeepUpEnabled() || (!retire.length && !also)) return null;
  const at = nowOf(deps).toISOString();
  let left: NextUpPick[] = [];
  const doc = await forTenant(ctx, deps.db).nextUp.claim(nextUpDocId(ctx.tenantId), (cur) => {
    // Each attempt of the transaction decides afresh; the last one is what was written.
    left = [];
    const next = retire.length ? withDone(cur, retire, at) : null;
    const extra = also?.(next?.picks ?? cur.picks, cur) ?? null;
    if (!next && !extra) return null;
    left = next?.left ?? [];
    return { ...(next ? donePatch(next) : {}), ...extra };
  });
  if (!doc) return null;
  for (const p of left) await countStamped(ctx, p.made, { kept: 1 }, { db: deps.db });
  return doc;
}

/**
 * The page row hook (writePageRow, right after a row is written): an article row whose main
 * question, or one of its sections' questions, is one of Next up's picks takes the pick to Done
 * lately, writing while planned, drafted or approved and live once it is live; a later write of
 * the row brings its done entry up to date. The record is read first, so a row about none of them
 * writes nothing. Best effort: never throws, so it never fails the article.
 */
export async function pickWritten(ctx: TenantContext, row: Pick<BrandMapPageFacts, "kind" | "primaryRef" | "questions" | "planId" | "workspaceId" | "state" | "url" | "liveAt">, deps: DoneDeps = {}): Promise<boolean> {
  if (!isNextUpKeepUpEnabled() || row.kind !== "article") return false;
  try {
    const ids = rowQuestionIds(row);
    if (!ids.length) return false;
    const doc = await forTenant(ctx, deps.db).nextUp.getById(nextUpDocId(ctx.tenantId));
    if (!doc) return false;
    const ours = ids.filter((id) => doc.picks.some((p) => p.questionId === id && isQuestionPick(p)) || (doc.done ?? []).some((d) => d.questionId === id));
    if (!ours.length) return false;
    const state: NextUpDone["state"] = row.state === "live" ? "live" : "writing";
    const saved = await retirePicks(
      ctx,
      ours.map((questionId) => ({ questionId, state, planId: row.planId, workspaceId: row.workspaceId, url: row.url, liveAt: row.liveAt })),
      deps,
    );
    return Boolean(saved);
  } catch (err) {
    console.warn("[next up] moving a written pick to Done lately failed", err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
}

/**
 * Take one pick off the stored list, saying why: `declined` for Not now, `kept` when it is used (a
 * run takes it, or it is added to an article). Once it is off, the pick counts that against its
 * stamp (learning loops step 5), so each pick counts once.
 *
 * With NEXT_UP_KEEP_UP_ENABLED, a question pick taken as kept waits unseen (`taken`) until an
 * article answers it: a run may stop at sorted, fail, or a refresh never be applied, so nothing is
 * said to be done yet. The page row hook moves it to Done lately once its article exists. A list
 * left empty says when new picks are due.
 */
export async function dropPick(ctx: TenantContext, questionId: string, as: "kept" | "declined", deps: DoneDeps = {}): Promise<NextUpDoc | null> {
  const keepUp = isNextUpKeepUpEnabled();
  const at = nowOf(deps).toISOString();
  let dropped: NextUpPick | undefined;
  const doc = await forTenant(ctx, deps.db).nextUp.claim(nextUpDocId(ctx.tenantId), (cur) => {
    dropped = cur.picks.find((p) => p.questionId === questionId);
    if (!dropped) return null;
    const picks = cur.picks.filter((p) => p.questionId !== questionId);
    const taken: NextUpTaken[] | null =
      keepUp && as === "kept" && isQuestionPick(dropped)
        ? [{ questionId, question: dropped.question, at }, ...(cur.taken ?? []).filter((t) => t.questionId !== questionId)].slice(0, NEXT_UP_DONE_KEPT)
        : null;
    return { picks, ...(taken ? { taken } : {}), ...(keepUp ? refillWhenEmpty(picks, at) : {}) };
  });
  if (doc && dropped) await countStamped(ctx, dropped.made, { [as]: 1 }, { db: deps.db });
  return doc;
}
