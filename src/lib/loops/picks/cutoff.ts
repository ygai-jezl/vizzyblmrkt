import { LOOP_RULES } from "../registry";

/**
 * When a team's own answers say one of YouGrow's fixed numbers should be another (Work task 53,
 * ADR-0060), by plain counting. Three rules use it: the cut offs of suggestions from Search Console's
 * numbers, the reasons that make an article due a refresh, and how long an investor is quiet.
 *
 * It only ever makes an offer: a number changes when an admin accepts it. Every number here is in
 * LOOP_RULES with its reason, and ./cutoff.test.ts holds the first of them to offering nothing at
 * least 19 times in 20 when the answers have nothing to do with the number. Pure and client safe.
 */

/** One answer: the number its suggestion was made from, and whether the team used it or dismissed it. */
export interface CutoffAnswer {
  at: number;
  used: boolean;
}

/** What a rule's kept answers say beside the answers themselves (Kept in ./keep.ts). */
export interface AnswersSince {
  /** The day someone kept the number as it was, and how many answers came after that. */
  saidNo: string | null;
  sinceNo: number;
  /** How many answers came after the number last changed, or all of them. */
  sinceChange: number;
}

export interface CutoffOffer {
  /** The number now, and the one offered. */
  from: number;
  to: number;
  /** Answers below the higher of the two that say so, oldest number first: how many, and how many were dismissed. */
  below: { of: number; dismissed: number };
  /** For a higher number, the answers from it up, and how many were used. Null for a lower one. */
  above: { of: number; used: number } | null;
}

const used = (a: readonly CutoffAnswer[]) => a.filter((x) => x.used).length;

/** Whether an offer may show again: nobody kept the number as it is, or LOOP_RULES.offerRest answers came since. */
export const rested = (k: Pick<AnswersSince, "saidNo" | "sinceNo">): boolean => k.saidNo === null || k.sinceNo >= LOOP_RULES.offerRest;

/** The numbers a rule may use, lowest first: YouGrow's own, then the ones it may offer. */
export const cutoffLadder = (own: number): number[] => [own, ...LOOP_RULES.cutoffTimes.map((t) => t * own)];

/**
 * The number a team's answers point to, or null. `answers` are oldest first, as they are kept; `own`
 * is YouGrow's number and `now` the one in use.
 *
 * It looks after LOOP_RULES.cutoffLooks.first answers since the number last changed, then after
 * every ten more, at the answers there were then: the same offer shows until the next look. Answers
 * from before that change say nothing, so a number an admin put back is never offered on them again.
 *
 * - Lower, tried first, as showing more is the safer mistake: the next one down, once enough of the
 *   suggestions still shown between the two were used.
 * - Higher: the lowest one that nearly every answer below it was dismissed and enough from it up
 *   were used. Answers below the number in use are left out: only 1 in 5 of those is shown.
 */
export function cutoffOffer(answers: readonly CutoffAnswer[], since: AnswersSince, own: number, now: number): CutoffOffer | null {
  const { cutoffLooks: looks, cutoffBelow, cutoffFrom } = LOOP_RULES;
  if (since.sinceChange < looks.first || !rested(since)) return null;
  const late = since.sinceChange % looks.every;
  const seen = answers.slice(0, answers.length - late).slice(-Math.min(looks.newest, since.sinceChange - late));
  const enoughUsed = (a: readonly CutoffAnswer[]) => a.length >= cutoffFrom.answers && used(a) >= cutoffFrom.used * a.length;
  const ladder = cutoffLadder(own);

  const lower = ladder.filter((n) => n < now).at(-1);
  if (lower !== undefined) {
    const between = seen.filter((a) => a.at >= lower && a.at < now);
    if (enoughUsed(between)) return { from: now, to: lower, below: { of: between.length, dismissed: between.length - used(between) }, above: null };
  }
  const open = seen.filter((a) => a.at >= now);
  for (const to of ladder.filter((n) => n > now)) {
    const below = open.filter((a) => a.at < to);
    const above = open.filter((a) => a.at >= to);
    const dismissed = below.length - used(below);
    if (below.length >= cutoffBelow.answers && dismissed >= cutoffBelow.dismissed * below.length && enoughUsed(above)) {
      return { from: now, to, below: { of: below.length, dismissed }, above: { of: above.length, used: used(above) } };
    }
  }
  return null;
}

/**
 * How many of the newest answers said the same thing, once enough did: `hits` of the last `of`, all
 * given since the rule last changed. Null while there are too few, they don't agree, or someone kept
 * the rule as it is a short while ago. Oldest first.
 */
export function mostOf(answers: readonly boolean[], since: AnswersSince, need: { of: number; hits: number }): { hits: number; of: number } | null {
  if (since.sinceChange < need.of || !rested(since)) return null;
  const last = answers.slice(-need.of);
  const hits = last.filter(Boolean).length;
  return last.length === need.of && hits >= need.hits ? { hits, of: need.of } : null;
}

/**
 * Whether a suggestion below the number a team accepted still shows: LOOP_RULES.cutoffStillShown,
 * picked by the suggestion's own id, so the same ones come through every day.
 */
export function stillShown(id: string): boolean {
  const n = Number.parseInt(id.slice(-8), 16);
  return Number.isInteger(n) && n % LOOP_RULES.cutoffStillShown === 0;
}
