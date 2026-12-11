import type { embedForSearch } from "@/lib/agents/embeddings";
import { monthOf } from "@/lib/competitors/articles";
import { articleParts, closeness, COVERED, embedTexts, inTime } from "@/lib/competitors/points";
import { competitorArticlesAnswering } from "@/lib/competitors/planning";
import { listCompetitors } from "@/lib/competitors/store";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { CompetitorArticle } from "@/lib/types/competitor";
import type { FreshnessTheirPoints } from "@/lib/types/contentPlan";
import type { FreshnessWatchDoc } from "@/lib/types/freshness";
import { figureSet } from "./figures";
import { THEIR_NEW_POINTS_MIN } from "./theirNewPoints";
import { isDayOnly } from "./dates";
import type { LiveArticle } from "./freshnessPages";
import { outlineArticle } from "./outline";

/**
 * Keep up with them (REFRESH_THEIR_POINTS_ENABLED): in the freshness watch's daily look at a brand,
 * the competitor articles read since its last look that answer a question one of its live articles
 * answers, by the rule research and Next up's Them chip use: near the live article's main question
 * in meaning, at MIN_SIM. A competitor article on the same subject but another question is never
 * compared, as its points are about something else. Only articles read for their points (reader version 4, with points) count, and only
 * ones published since the last look (else found since, when they have no date; never by when we
 * read them, which a read again keeps as it was). The first look after the switch goes on only
 * notes the time, so nothing written before then is ever raised.
 */

export const KEEP_UP = {
  /** Competitor articles a brand's look compares, at most, a day. */
  PER_DAY: 5,
  /**
   * Their articles are often found days after they are published (a news page is checked weekly),
   * so the look also counts ones published this long before it, never before the first look; each
   * is compared with a live article once (`compared` on the brand's watch doc).
   */
  LAG_DAYS: 8,
  /** A last look further back than this (the switch was off, a grant missing, a rollback) starts again: the look only notes the time. */
  STALE_DAYS: 2,
  /** Pairs compared kept on the watch doc, newest first. */
  MAX_COMPARED: 300,
  /** Months read back, at most (this one, and those back to the window's start). */
  MAX_MONTHS: 3,
  /** Live articles of the brand's looked at in one look, at most: those on a subject one of their new articles is on. */
  MAX_OURS: 6,
  /** Finding which of their articles answer each live article's question (one lookup batch) waits this long at most. */
  QUESTION_MS: 6_000,
  QUESTION_FLOOR_MS: 2_000,
  /**
   * The compare's embedding batch waits this long at most, and leaves this much of the watch's tick
   * (the freshness lane has 20 seconds a tick; a look cut short goes on at the next one).
   */
  COMPARE_MS: 12_000,
  SPARE_MS: 5_000,
} as const;

const DAY_MS = 86_400_000;
/** Records read per month, at most: as listRecentReadArticles reads a month. */
const MONTH_LIMIT = 1_000;

/** A competitor article read for its points, as the look uses it. */
export interface TheirNewArticle {
  id: string;
  competitorId: string;
  competitor: string;
  title: string;
  url: string;
  /** Published, else found: a day or a time. */
  day: string;
  publishedAt: string | null;
  question: string;
  subjectIds: string[];
  points: string[];
}

export type LookRecord = NonNullable<FreshnessWatchDoc["theirPoints"]>;

/** When a stored day or time happened, in ms; null when it can't be read. */
const msOf = (at: string | null | undefined): number | null => {
  if (!at) return null;
  const ms = isDayOnly(at) ? Date.parse(`${at}T00:00:00Z`) : Date.parse(at);
  return Number.isNaN(ms) ? null : ms;
};

/**
 * Where the look starts counting from: its last look less LAG_DAYS, never before its first. Null
 * when it starts again and only notes the time: the first look after the switch goes on, and one
 * whose last look is more than STALE_DAYS ago (the switch was off, a grant missing, or a rollback),
 * so nothing published while it wasn't looking is ever raised. Pure.
 */
export function lookSince(prior: LookRecord | undefined, now: Date): string | null {
  if (!prior) return null;
  const from = msOf(prior.from);
  const last = msOf(prior.lookedAt);
  if (from === null || last === null || now.getTime() - last > KEEP_UP.STALE_DAYS * DAY_MS) return null;
  return new Date(Math.min(now.getTime(), Math.max(from, last - KEEP_UP.LAG_DAYS * DAY_MS))).toISOString();
}

/**
 * Whether an article published (else found) on `day` is in a look's window: from `since` to a day
 * past now. A day with no time counts from the start of the day `since` is on, since it can't be
 * placed before or after `since` within it: else the articles dated the day a watch began, or began
 * again, would fall before every window from then on, and never be compared. Pure.
 */
export function inLookWindow(day: string | null | undefined, since: string, now: Date): boolean {
  const ms = msOf(day);
  if (ms === null) return false;
  const after = msOf(since) ?? now.getTime();
  const from = isDayOnly(day!) ? after - (after % DAY_MS) : after;
  return ms >= from && ms <= now.getTime() + DAY_MS;
}

/** The key of a pair compared: our live article and their article. */
export const pairKey = (planId: string, theirId: string) => `${planId}/${theirId}`;

/** The months read for a look counting from `since`: back to its month, MAX_MONTHS at most. Pure. */
export function monthsSince(since: string, now: Date): string[] {
  const out: string[] = [];
  const first = monthOf(new Date(since));
  for (let i = 0; i < KEEP_UP.MAX_MONTHS; i++) {
    const m = monthOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)));
    out.push(m);
    if (m <= first) break;
  }
  return out;
}

const FIELDS = ["competitorId", "status", "version", "readBy", "title", "url", "publishedAt", "queuedAt", "question", "subjectIds", "points"] as const;

/**
 * The competitor articles read for their points, published (else found) since `since`, of the
 * competitors still on the brand's list, oldest first: the readMonth query the monthly cap uses,
 * for this month and back to `since`, reading only the fields the look needs.
 */
export async function newCompetitorArticles(ctx: TenantContext, since: string, now: Date, deps: { db?: FirestoreLike } = {}): Promise<TheirNewArticle[]> {
  const repo = forTenant(ctx, deps.db).competitorArticles;
  const [rows, competitors] = await Promise.all([
    Promise.all(monthsSince(since, now).map((m) => repo.findFields(FIELDS, { where: [["readMonth", "==", m]], limit: MONTH_LIMIT }))).then((r) => r.flat()),
    listCompetitors(ctx, { db: deps.db }),
  ]);
  const names = new Map(competitors.map((c) => [c.id, c.name] as const));
  const seen = new Set<string>();
  const out: TheirNewArticle[] = [];
  for (const a of rows as Array<Pick<CompetitorArticle, (typeof FIELDS)[number] | "id">>) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    const points = (a.points ?? []).filter((p) => typeof p === "string" && p.trim());
    // Read for its points: a page read at version 4 or later, with some.
    if (a.status !== "read" || a.readBy === "google" || (a.version ?? 0) < 4 || !points.length || !names.has(a.competitorId)) continue;
    const day = a.publishedAt ?? a.queuedAt;
    if (!inLookWindow(day, since, now)) continue;
    out.push({
      id: a.id,
      competitorId: a.competitorId,
      competitor: names.get(a.competitorId)!,
      title: a.title ?? "",
      url: a.url ?? "",
      day,
      publishedAt: a.publishedAt ?? null,
      question: a.question ?? "",
      subjectIds: a.subjectIds ?? [],
      points,
    });
  }
  return out.sort((x, y) => (msOf(x.day) ?? 0) - (msOf(y.day) ?? 0) || x.id.localeCompare(y.id));
}

/** The question a live article answers: its main question, else its title. Pure. */
export const questionOf = (a: LiveArticle): string => (a.plan.blog?.primaryQuestion?.trim() || outlineArticle(a.hub.body).title || a.plan.name).slice(0, 300);

/**
 * The live articles worth asking about: those with a clock on a subject one of the new competitor
 * articles is on (a cheap first cut, read from the records already in hand) and not yet compared
 * with that article (`isSeen`); then MAX_OURS of them, in the order their articles came, so those
 * already compared with all of them never take the place of one that isn't. Pure.
 */
export function candidateArticles<T extends Pick<TheirNewArticle, "subjectIds">>(
  fresh: readonly T[],
  ours: readonly LiveArticle[],
  isSeen: (a: LiveArticle, t: T) => boolean = () => false,
): LiveArticle[] {
  return ours
    .filter((a) => {
      const subject = a.plan.blog?.subjectId;
      return Boolean(a.hub.blog?.freshness && subject && fresh.some((t) => t.subjectIds.includes(subject) && !isSeen(a, t)));
    })
    .slice(0, KEEP_UP.MAX_OURS);
}

export interface KeepUpDeps {
  db?: FirestoreLike;
  /** Test seam: brand search's embedder. */
  embed?: typeof embedForSearch;
  /** Test seam: the ids of the competitor articles answering each question (null: couldn't look). */
  answering?: (ctx: TenantContext, questions: string[]) => Promise<Array<Set<string> | null> | null>;
}

/** Which competitor articles answer each question: PR B's rule (competitorArticlesAnswering). */
async function defaultAnswering(ctx: TenantContext, questions: string[], deps: KeepUpDeps): Promise<Array<Set<string> | null> | null> {
  const found = await competitorArticlesAnswering(ctx, questions, { db: deps.db });
  return found ? found.map((list) => (list ? new Set(list.map((a) => a.id)) : null)) : null;
}

/** What a look found for one live article: the competitor article that raised it, if one did. */
export interface LookFound {
  raised: FreshnessTheirPoints["raised"];
}

/**
 * The day's look (REFRESH_THEIR_POINTS_ENABLED): the competitor articles published since the last
 * look (PER_DAY of them, each answering the question of a live article that hasn't seen it),
 * compared with those live articles. Which of their articles answer a live article's question is
 * asked once for each live article on one of their subjects, in one lookup batch bounded by time;
 * no answer, no compare. Their points (as questions) against our article's parts (as titled
 * documents), from the stored copy, never a page fetch: the measured setup and COVERED, in one
 * embedding batch for every distinct text, bounded by the watch's time. A competitor article that
 * covers THEIR_NEW_POINTS_MIN or more points ours doesn't raises it. When meaning can't be read for
 * a pair, or the batch runs out of time, nothing is said about it: it isn't marked compared, and a
 * later look tries again. Returns the look record to keep (with the pairs compared, on the brand's
 * watch doc) and what each live article found.
 */
export async function lookAtTheirs(
  ctx: TenantContext,
  articles: readonly LiveArticle[],
  prior: LookRecord | undefined,
  now: Date,
  opts: { deadlineMs?: number },
  deps: KeepUpDeps = {},
): Promise<{ look: LookRecord; found: Map<string, LookFound> }> {
  const at = now.toISOString();
  const found = new Map<string, LookFound>();
  const compared = prior?.compared ?? [];
  const since = lookSince(prior, now);
  // Starting again: only the time is noted. What was compared before stays compared.
  if (!prior || !since) return { look: { from: at, lookedAt: at, compared }, found };
  const done = new Set(compared);
  const comparedNow: string[] = [];
  const looked = () => ({ from: prior.from, lookedAt: at, compared: [...new Set([...comparedNow, ...compared])].slice(0, KEEP_UP.MAX_COMPARED) });

  const isSeen = (a: LiveArticle, t: TheirNewArticle) => done.has(pairKey(a.plan.id, t.id));
  const fresh = await newCompetitorArticles(ctx, since, now, deps);
  const candidates = candidateArticles(fresh, articles, isSeen);
  if (!candidates.length) return { look: looked(), found };
  // Which of their articles answer each candidate's question: no answer, no compare.
  const questionMs = Math.min(KEEP_UP.QUESTION_MS, (opts.deadlineMs ?? Date.now() + KEEP_UP.QUESTION_MS + KEEP_UP.SPARE_MS) - Date.now() - KEEP_UP.SPARE_MS);
  const answering = await inTime(() => (deps.answering ?? ((c, qs) => defaultAnswering(c, qs, deps)))(ctx, candidates.map(questionOf)), questionMs, KEEP_UP.QUESTION_FLOOR_MS);
  // Not known in time: nothing is said, and the next look counts from the last one that worked.
  if (!answering) return { look: prior, found };
  const answers = new Map(candidates.map((a, i) => [a.plan.id, answering[i] ?? null] as const));
  const ours = new Map<string, LiveArticle>();
  const pairs: Array<{ theirs: TheirNewArticle; ours: LiveArticle }> = [];
  let taken = 0;
  for (const t of fresh) {
    if (taken >= KEEP_UP.PER_DAY) break;
    const fits = candidates.filter((a) => answers.get(a.plan.id)?.has(t.id) && !isSeen(a, t));
    if (!fits.length) continue;
    taken += 1;
    for (const a of fits) {
      ours.set(a.plan.id, a);
      pairs.push({ theirs: t, ours: a });
    }
  }
  if (!pairs.length) return { look: looked(), found };

  // Every distinct point and part once. A point holding a number never counts.
  const pointsOf = (t: TheirNewArticle) => [...new Set(t.points.map((p) => p.trim()).filter((p) => p && !figureSet(p).size))];
  const partsByPlan = new Map([...ours.values()].map((a) => [a.plan.id, articleParts(a.hub.body)] as const));
  const points = [...new Set(pairs.flatMap((p) => pointsOf(p.theirs)))];
  const parts = [...new Set([...partsByPlan.values()].flat())];
  const ms = Math.min(KEEP_UP.COMPARE_MS, (opts.deadlineMs ?? Date.now() + KEEP_UP.COMPARE_MS + KEEP_UP.SPARE_MS) - Date.now() - KEEP_UP.SPARE_MS);
  const vectors = await inTime(() => embedTexts(ctx, { points, parts }, deps), ms);
  // Not known in time: nothing is said, and the next look counts from the last one that worked.
  if (!vectors) return { look: prior, found };
  const pointVector = new Map(points.map((p, i) => [p, vectors.points[i] ?? null] as const));
  const partVector = new Map(parts.map((p, i) => [p, vectors.parts[i] ?? null] as const));

  for (const { theirs: t, ours: a } of pairs) {
    const theirPoints = pointsOf(t);
    const ourParts = partsByPlan.get(a.plan.id) ?? [];
    // Can't tell for this pair: any point or part without meaning, or an article with no parts.
    if (!theirPoints.length || !ourParts.length || theirPoints.some((p) => !pointVector.get(p)) || ourParts.some((x) => !partVector.get(x))) continue;
    const missing = theirPoints.filter((p) => !ourParts.some((x) => closeness(pointVector.get(p)!, partVector.get(x)!) >= COVERED));
    const f = found.get(a.plan.id) ?? { raised: null };
    comparedNow.push(pairKey(a.plan.id, t.id));
    if (missing.length >= THEIR_NEW_POINTS_MIN && (!f.raised || missing.length >= f.raised.missing.length)) {
      f.raised = { articleId: t.id, competitor: t.competitor.slice(0, 120), title: t.title.slice(0, 300), url: t.url.slice(0, 2000), publishedAt: t.publishedAt ?? t.day, missing: missing.slice(0, 8), at };
    }
    found.set(a.plan.id, f);
  }
  return { look: looked(), found };
}
