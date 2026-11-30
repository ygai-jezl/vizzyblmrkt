import { isNextUpKeepUpEnabled } from "@/lib/autopilot/flags";
import { theirArticlesOn, windowStart } from "@/lib/competitors/coverage";
import { questionsNow, type QuestionNow } from "@/lib/contentStrategy/questions";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { NextUpChip, NextUpDoc, NextUpPick, NextUpPickNumbers } from "@/lib/types/autopilot";
import { mapChipText, THEIR_COUNT_CHIP, theirChipText } from "./chipText";
import { isQuestionPick, retirePicks, withDone, type Retire } from "./done";

/**
 * Next up's chips stay true (NEXT_UP_KEEP_UP_ENABLED). A pick's chips are words saved when it was
 * chosen; its numbers are kept beside them. When the card reads Next up, at most once an hour per
 * brand and with no AI (Vizzy too, in memory only), the numbers are worked out again and the chips
 * said again from them: the subject's questions answered (questionsNow, the picks' subjects first
 * on a small map), when its last article went live (from those rows, or the subject record on a
 * moved map), and the watched competitors' articles on it in the 90 days before, counted as at pick
 * time. "Yours" stays as chosen: it came from brand search. A pick whose question now has an article
 * leaves for Done lately. A question no longer on the map, and refresh and combine picks, are left
 * as chosen.
 */

/** How often the numbers are worked out again, at most. */
export const CHECK_EVERY_MS = 60 * 60_000;

export interface ChipDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** Test seams. */
  questions?: typeof questionsNow;
  theirs?: typeof theirArticlesOn;
}

/** The Brand map chip and the Competitors count said again from the numbers; any other chip as chosen. Pure. */
export function chipNow(chip: NextUpChip, n: NextUpPickNumbers, now: Date): NextUpChip {
  if (chip.kind === "map" && chip.label === "Brand map") return { ...chip, text: mapChipText(n.answered, n.total, n.lastArticleAt, now) };
  if (chip.kind === "them" && chip.label === "Competitors" && n.theirArticles !== null && THEIR_COUNT_CHIP.test(chip.text)) return { ...chip, text: theirChipText(n.theirArticles) };
  return chip;
}

/** Whether the pick's competitor count was read: its numbers say so, or (chosen before they were kept) its chips show it. */
const countsThem = (p: NextUpPick) => (p.numbers ? p.numbers.theirArticles !== null : p.chips.some((c) => c.kind === "them" && THEIR_COUNT_CHIP.test(c.text)));

/** Where a pick whose question has an article goes under Done lately. */
const doneState = (q: QuestionNow): Retire["state"] => (q.state === "answered" ? "live" : "writing");

/**
 * A pick found answered on read, with the article that answers it when a row names it (so deleting
 * that article takes it off Done lately again). Not `written`: it counts nothing for the loops,
 * since nothing shows the article came from the pick. Pure.
 */
export const retiredBy = (q: QuestionNow): Retire => ({
  questionId: q.id,
  state: doneState(q),
  planId: q.page?.planId ?? null,
  workspaceId: q.page?.workspaceId ?? null,
  url: q.page?.state === "live" ? q.page.url : null,
});

/**
 * A pick's numbers now, or null when they can't be known: on a moved map whose subject hasn't kept
 * its last live article yet, a pick chosen before numbers were kept is left as it was. Pure.
 */
export function numbersNow(pick: NextUpPick, q: QuestionNow, theirs: Map<string, number> | null, nowMs: number): NextUpPickNumbers | null {
  const before = pick.numbers;
  const lastArticleAt = q.lastLiveAt !== undefined ? q.lastLiveAt : before ? before.lastArticleAt : undefined;
  if (lastArticleAt === undefined) return null;
  const counted = countsThem(pick) && theirs !== null;
  return {
    answered: q.answered,
    total: q.total,
    lastArticleAt,
    theirArticles: counted ? (theirs.get(q.subjectId) ?? 0) : (before?.theirArticles ?? null),
    since: counted ? windowStart(nowMs) : (before?.since ?? null),
  };
}

/**
 * The picks' questions now, each with the article answering it when it isn't open: on a small map
 * only their subjects are worked out, then any question not found there (moved to another subject
 * since) is looked for on the whole map.
 */
async function questionsOf(ctx: TenantContext, picks: NextUpPick[], deps: ChipDeps): Promise<Map<string, QuestionNow>> {
  const read = deps.questions ?? questionsNow;
  const ids = picks.map((p) => p.questionId);
  const qs = await read(ctx, ids, { db: deps.db }, { subjectIds: [...new Set(picks.map((p) => p.subjectId))], pages: true });
  const missing = ids.filter((id) => !qs.has(id));
  if (missing.length) for (const [id, q] of await read(ctx, missing, { db: deps.db }, { pages: true })) qs.set(id, q);
  return qs;
}

/** What checking Next up's numbers again found: the picks whose question now has an article, and each open pick's numbers now. */
export interface NextUpCheck {
  retire: Retire[];
  fresh: Map<string, NextUpPickNumbers>;
  now: Date;
}

/**
 * Check Next up's numbers again when an hour has passed since they last were
 * (NEXT_UP_KEEP_UP_ENABLED). Reads only; null when there is nothing to check yet, or when the map
 * couldn't be read (picks, but none of their questions found), so a failed read is never saved as
 * a check.
 */
export async function checkNextUp(ctx: TenantContext, doc: NextUpDoc, deps: ChipDeps = {}): Promise<NextUpCheck | null> {
  const now = (deps.now ?? (() => new Date()))();
  const checked = doc.checkedAt ? Date.parse(doc.checkedAt) : Number.NaN;
  if (Number.isFinite(checked) && now.getTime() - checked < CHECK_EVERY_MS) return null;
  const picks = doc.picks.filter(isQuestionPick);
  const qs = picks.length ? await questionsOf(ctx, picks, deps) : new Map<string, QuestionNow>();
  if (picks.length && !qs.size) return null;
  const counted = picks.filter((p) => countsThem(p) && qs.get(p.questionId)?.state === "open");
  const theirs = counted.length
    ? await (deps.theirs ?? theirArticlesOn)(ctx, counted.map((p) => qs.get(p.questionId)!.subjectId), now.getTime(), { db: deps.db }).catch(() => null)
    : null;
  const retire: Retire[] = [];
  const fresh = new Map<string, NextUpPickNumbers>();
  for (const p of picks) {
    const q = qs.get(p.questionId);
    if (!q) continue;
    if (q.state !== "open") {
      retire.push(retiredBy(q));
      continue;
    }
    const numbers = numbersNow(p, q, theirs, now.getTime());
    if (numbers) fresh.set(p.questionId, numbers);
  }
  return { retire, fresh, now };
}

/** Picks with their numbers now, each pick's chips said again from the pick as it is. Pure. */
export function withFresh(picks: NextUpPick[], check: Pick<NextUpCheck, "fresh" | "now">): NextUpPick[] {
  return picks.map((p) => {
    const numbers = check.fresh.get(p.questionId);
    return numbers ? { ...p, numbers, chips: p.chips.map((c) => chipNow(c, numbers, check.now)) } : p;
  });
}

/**
 * Next up as the card reads it, with its numbers checked again when an hour has passed since they
 * last were (NEXT_UP_KEEP_UP_ENABLED): written back with the time, in one transaction that also
 * takes a pick whose question now has an article to Done lately. Only while the list is the one
 * that was checked: one chosen again meanwhile (Choose again, a refill) keeps its own numbers. Best
 * effort: on any failure the record is returned as stored. Off: the record as stored, nothing read.
 */
export async function keepNextUpTrue(ctx: TenantContext, doc: NextUpDoc | null, deps: ChipDeps = {}): Promise<NextUpDoc | null> {
  if (!doc || !isNextUpKeepUpEnabled()) return doc;
  try {
    const check = await checkNextUp(ctx, doc, deps);
    if (!check) return doc;
    const saved = await retirePicks(ctx, check.retire, { db: deps.db, now: () => check.now }, (left, cur) =>
      cur.at === doc.at ? { picks: withFresh(left, check), checkedAt: check.now.toISOString() } : null,
    );
    return saved ?? doc;
  } catch (err) {
    console.warn("[next up] checking the chips again failed", err instanceof Error ? err.message.slice(0, 200) : "error");
    return doc;
  }
}

/**
 * Next up as Vizzy reads it (get_next_up stays read only): the card's check worked out in memory and
 * never written, so a chat retires nothing and counts nothing. The card's next read saves it. Best
 * effort: on any failure, the record as stored. Off: as stored.
 */
export async function nextUpView(ctx: TenantContext, doc: NextUpDoc | null, deps: ChipDeps = {}): Promise<NextUpDoc | null> {
  if (!doc || !isNextUpKeepUpEnabled()) return doc;
  try {
    const check = await checkNextUp(ctx, doc, deps);
    if (!check) return doc;
    const at = check.now.toISOString();
    const next = withDone(doc, check.retire, at);
    return {
      ...doc,
      picks: withFresh(next?.picks ?? doc.picks, check),
      ...(next ? { done: next.done } : {}),
      checkedAt: at,
    };
  } catch (err) {
    console.warn("[next up] checking the chips for Vizzy failed", err instanceof Error ? err.message.slice(0, 200) : "error");
    return doc;
  }
}

/**
 * Before the autopilot takes a pick (NEXT_UP_KEEP_UP_ENABLED): every question pick whose question
 * already has an article, planned, written or live, leaves for Done lately, so a run never writes
 * it again. The record as it is now. Best effort: on a failure, the record as given. Off: as given.
 */
export async function retireWritten(ctx: TenantContext, doc: NextUpDoc, deps: ChipDeps = {}): Promise<NextUpDoc> {
  if (!isNextUpKeepUpEnabled()) return doc;
  const picks = doc.picks.filter(isQuestionPick);
  if (!picks.length) return doc;
  try {
    const qs = await questionsOf(ctx, picks, deps);
    const retire = picks.flatMap((p): Retire[] => {
      const q = qs.get(p.questionId);
      return q && q.state !== "open" ? [retiredBy(q)] : [];
    });
    return (retire.length ? await retirePicks(ctx, retire, deps) : null) ?? doc;
  } catch (err) {
    console.warn("[next up] checking picks before a run took one failed", err instanceof Error ? err.message.slice(0, 200) : "error");
    return doc;
  }
}
