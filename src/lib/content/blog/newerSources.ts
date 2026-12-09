import { inTime } from "@/lib/competitors/points";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { embeddingBatch } from "@/lib/plans/meter";
import { isPublisherRefreshEnabled } from "@/lib/publishers/flags";
import { MONTH_ROWS } from "@/lib/publishers/articleStore";
import { watchedCompetitorSites } from "@/lib/publishers/competitorNames";
import { checkPressSources, MAX_PRESS_FETCHES, pagesToRead, pressArticlesAnswering, usablePress, type PressArticle, type PressDeps } from "@/lib/publishers/press";
import { listPublishers } from "@/lib/publishers/store";
import { isSearchFamilyIndexEnabled } from "@/lib/search/flags";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import type { FreshnessNewerSource, PressSource } from "@/lib/types/contentPlan";
import type { FreshnessWatchDoc } from "@/lib/types/freshness";
import { parsePublisherArticle, type PublisherArticle } from "@/lib/types/publisher";
import { isDayOnly } from "./dates";
import type { LiveArticle } from "./freshnessPages";
import { KEEP_UP, lookSince, monthsSince, pairKey, questionOf } from "./keepUp";
import { inlineLinks } from "./markdown";

/**
 * Newer sources (PUBLISHER_REFRESH_ENABLED): in the freshness watch's daily look at a brand, the
 * publisher articles read since its last look that answer the question one of its live articles
 * answers (brand search's `publisher` kind at PRESS_SIM, as the press in the article finds them),
 * and the sources they lead to, checked exactly as research checks the press's figures
 * (checkPressSources: always the original, read with its robots.txt allowing it and the figure found
 * on it, never a competitor or a platform). A source counts when its year is later than every year
 * the live article's own sources give (or, when none gives one, than the year it was last updated,
 * else published), and the article doesn't already cite it. The look counts from its last look as
 * keeping up with them does (lookSince: published since, else found since, never by when we read it;
 * the first look after the switch goes on only notes the time; a last look more than 2 days ago
 * starts again), and each publisher article is compared with a live article once (`press` on the
 * brand's watch doc, apart from `theirPoints`).
 */

export const NEWER_SOURCES = {
  /** Publisher articles a brand's look checks, at most, a day. */
  PER_DAY: 5,
  /** Pairs compared kept on the watch doc, newest first. */
  MAX_COMPARED: KEEP_UP.MAX_COMPARED,
  /** Live articles looked at in one look, at most: those on a subject a new article is on, with one not yet compared. */
  MAX_OURS: KEEP_UP.MAX_OURS,
  /** Pages a look reads, at most: as many as research reads for one question. */
  FETCHES: MAX_PRESS_FETCHES,
  /** Finding which publisher articles answer each live article's question (one lookup batch) waits this long at most. */
  QUESTION_MS: 6_000,
  QUESTION_FLOOR_MS: 2_000,
  /** Checking one publisher article's figures (reading the pages it names) waits this long at most. */
  CHECK_MS: 12_000,
  /**
   * Looks at which one publisher article's check may fail for a moment (it ran out of time, or a page
   * it names couldn't be read) and be tried again; at the last, what it found is used and it is compared.
   */
  MAX_TRIES: 3,
  /** Publisher articles whose tries are kept on the watch doc, at most. */
  MAX_TRIED: 50,
  CHECK_FLOOR_MS: 2_000,
  /** Left of the watch's tick after the look (the freshness lane has 20 seconds a tick). */
  SPARE_MS: 5_000,
} as const;

const DAY_MS = 86_400_000;

/** When a stored day or time happened, in ms; null when it can't be read. */
const msOf = (at: string | null | undefined): number | null => {
  if (!at) return null;
  const ms = isDayOnly(at) ? Date.parse(`${at}T00:00:00Z`) : Date.parse(at);
  return Number.isNaN(ms) ? null : ms;
};

/** A publisher article read since the last look, with a figure to check, as the look uses it. */
export interface NewPressArticle {
  found: PressArticle;
  /** Published, else found: a day or a time. */
  day: string;
  subjectIds: string[];
}

const FIELDS = ["publisherId", "status", "title", "url", "day", "publishedAt", "subjectIds", "stats"] as const;

/**
 * The publisher articles read, published (else found) since `since`, of the publishers the brand
 * still watches, with a figure that could lead to a source (their own research, or a page they name),
 * oldest first: one readMonth equality query a month, this month and back to `since`, reading only
 * the fields the look needs.
 */
export async function newPublisherArticles(ctx: TenantContext, since: string, now: Date, deps: { db?: FirestoreLike } = {}): Promise<NewPressArticle[]> {
  const repo = forTenant(ctx, deps.db).publisherArticles;
  const after = msOf(since) ?? now.getTime();
  const [rows, publishers] = await Promise.all([
    Promise.all(monthsSince(since, now).map((m) => repo.findFields(FIELDS, { where: [["readMonth", "==", m]], limit: MONTH_ROWS }))).then((r) => r.flat()),
    listPublishers(ctx, { db: deps.db }),
  ]);
  const watched = new Map(publishers.map((p) => [p.id, p] as const));
  const seen = new Set<string>();
  const out: NewPressArticle[] = [];
  for (const row of rows as Array<Pick<PublisherArticle, (typeof FIELDS)[number] | "id">>) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const a = parsePublisherArticle({ ...row, tenantId: ctx.tenantId });
    const publisher = a ? watched.get(a.publisherId) : undefined;
    if (!a || a.status !== "read" || !publisher) continue;
    if (!a.stats.some((s) => s.theirOwn || s.source?.url)) continue;
    const day = msOf(a.publishedAt) !== null ? a.publishedAt! : a.day;
    const ms = msOf(day);
    if (ms === null || ms < after || ms > now.getTime() + DAY_MS) continue;
    out.push({ found: { article: a, publisher: { id: publisher.id, name: publisher.name, site: publisher.site } }, day, subjectIds: a.subjectIds });
  }
  return out.sort((x, y) => (msOf(x.day) ?? 0) - (msOf(y.day) ?? 0) || x.found.article.id.localeCompare(y.found.article.id));
}

/** An address as two citations of one page match: no scheme, "www.", trailing slash or fragment. Pure. */
export function citedKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

/**
 * The year a live article's sources reach: the newest year its brief's sources give, else (none of
 * them dated) the year it was last updated, else published. Null when nothing says. Pure.
 */
export function ownYear(a: Pick<LiveArticle, "plan" | "hub">): { year: number; than: "sources" | "article" } | null {
  const years = (a.plan.blog?.sources ?? []).map((s) => s.year).filter((y): y is number => typeof y === "number");
  if (years.length) return { year: Math.max(...years), than: "sources" };
  const dates = a.hub.blog?.dates;
  const y = Number((dates?.updated?.at ?? dates?.published?.at ?? "").slice(0, 4));
  return Number.isInteger(y) && y >= 1990 ? { year: y, than: "article" } : null;
}

/** The addresses a live article already cites: its brief's sources and the links in its copy. Pure. */
export function citedBy(a: Pick<LiveArticle, "plan" | "hub">): Set<string> {
  return new Set([...(a.plan.blog?.sources ?? []).map((s) => s.url), ...inlineLinks(a.hub.body).map((l) => l.href)].map(citedKey));
}

/**
 * Whether newer sources are on for the signed-in brand: the switch, and both its grants (article
 * refresh and publisher articles). A read that fails counts as off.
 */
export async function newerSourcesOnFor(ctx: Pick<TenantContext, "tenantId">, load?: (id: string) => Promise<Tenant | null>): Promise<boolean> {
  if (!isPublisherRefreshEnabled()) return false;
  const [press, refresh] = await Promise.all([brandCanUse(ctx, "publisher_articles", load), brandCanUse(ctx, "article_refresh", load)]).catch(() => [false, false]);
  return press && refresh;
}

/** The years a fact names: a 4 digit number from 1990 to `maxYear`, standing alone (not a share), oldest first. Pure. */
export function yearsNamed(fact: string, maxYear: number): number[] {
  const out = new Set<number>();
  for (const m of (fact ?? "").matchAll(/(?<![\p{L}\p{N}.,$\u20ac\u00a3])(\d{4})(?![\p{L}\p{N}%]|[.,]\d)/gu)) {
    const y = Number(m[1]);
    if (y >= 1990 && y <= maxYear) out.add(y);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * The year a source's figure is from: the latest year its fact names up to the source's own year
 * ("In our 2025 reader survey" in a 2026 article is a 2025 figure), else the source's own year. A
 * year past the source's own is a forecast ("by 2027"), never when the figure is from, so it never
 * makes a source newer. Null for a source with no year of its own. Pure.
 */
export function figureYear(source: Pick<PressSource, "year"> & { fact?: string }, maxYear: number): number | null {
  if (typeof source.year !== "number") return null;
  const named = yearsNamed(source.fact ?? "", Math.min(maxYear, source.year));
  return named.length ? named[named.length - 1]! : source.year;
}

/** The latest year a fact may name and still be read as a year: next year, from now. */
export const maxYearAt = (now: Date) => now.getUTCFullYear() + 1;

/**
 * Whether a checked source is newer than the live article's own: its figure's year (figureYear: the
 * latest year its fact names, else its own year) later than the one the article's sources reach
 * (ownYear), and an address it doesn't already cite. Never one without a year of its own, nor one
 * whose fact names only years at or before the article's. Pure.
 */
export function isNewerSource(source: Pick<PressSource, "url" | "year"> & { fact?: string }, own: { year: number } | null, cited: ReadonlySet<string>, maxYear: number): boolean {
  const year = figureYear(source, maxYear);
  return own !== null && year !== null && year > own.year && !cited.has(citedKey(source.url));
}

/** Whether a stored day or time can be read: a publisher article's own research counts only with its date. Pure. */
export const isDated = (at: string | null | undefined): boolean => msOf(at) !== null;

/** The look's record on the brand's watch doc: keeping up with them's shape, and each publisher article's failed tries. */
export type PressLookRecord = NonNullable<FreshnessWatchDoc["press"]>;

export interface NewerSourcesDeps {
  db?: FirestoreLike;
  /** Test seam: the ids of the publisher articles (of `fresh`) answering each question, nearest first (null: couldn't look). */
  answering?: (ctx: TenantContext, questions: string[], fresh: ReadonlySet<string>) => Promise<Array<string[] | null> | null>;
  /** The press check's seams (tests): fetching originals, the competitors watched, brand search. */
  press?: PressDeps;
  /** Test seam: how long one publisher article's check may take, in place of NEWER_SOURCES.CHECK_MS. */
  checkMs?: number;
}

/**
 * Which of the new publisher articles answer each question, nearest first: the press in the article's
 * rule (pressArticlesAnswering at PRESS_SIM), asked about the new ones only, so older, nearer ones
 * never hide them; in one lookup batch.
 */
async function defaultAnswering(ctx: TenantContext, questions: string[], fresh: ReadonlySet<string>, deps: NewerSourcesDeps): Promise<Array<string[] | null> | null> {
  // Publisher articles are in brand search only with its family on: off, none answers.
  if (!isSearchFamilyIndexEnabled()) return questions.map(() => []);
  return embeddingBatch(
    ctx,
    "search_lookup",
    () =>
      Promise.all(
        questions.map(async (q) => {
          const found = await pressArticlesAnswering(ctx, q, { db: deps.db, ...deps.press }, { only: fresh }).catch(() => null);
          return found ? found.map((f) => f.article.id) : null;
        }),
      ),
    { db: deps.db },
  ).catch(() => null);
}

/** What a look found for one live article: the newer source it raised, if one. */
export interface NewerFound {
  raised: FreshnessNewerSource["raised"];
}

/**
 * The day's look (PUBLISHER_REFRESH_ENABLED): the publisher articles published since the last look
 * (PER_DAY of them, each answering the question of a live article that hasn't seen it), and the
 * sources they lead to. Which of them answer a live article's question is asked once for each live
 * article on one of their subjects, in one lookup batch bounded by time; no answer, nothing compared.
 * Each one's figures are checked once (checkPressSources), those tried fewest times first, then the
 * oldest, within NEWER_SOURCES.FETCHES pages a look and the watch's time. One whose pages don't fit
 * what is left of the look waits, untried; one whose check runs out of time, or names a page that
 * couldn't be read just now, is tried again at later looks (its tries on the watch doc), and at the
 * MAX_TRIES'th is compared with what could be read. One stuck never holds up the rest. For each pair
 * compared, a source newer than the live article's own (isNewerSource) may raise it: the newest
 * year, then the nearest publisher article. When a lookup, the competitors' list or the time runs
 * out, nothing is said about what it didn't reach and the next look tries again. Returns the look
 * record to keep (with the pairs compared, on the brand's watch doc) and what each live article found.
 */
export async function lookAtPress(
  ctx: TenantContext,
  articles: readonly LiveArticle[],
  prior: PressLookRecord | undefined,
  now: Date,
  opts: { deadlineMs?: number },
  deps: NewerSourcesDeps = {},
): Promise<{ look: PressLookRecord; found: Map<string, NewerFound> }> {
  const at = now.toISOString();
  const found = new Map<string, NewerFound>();
  const compared = prior?.compared ?? [];
  const since = lookSince(prior, now);
  // Starting again: only the time is noted. What was compared before stays compared.
  if (!prior || !since) return { look: { from: at, lookedAt: at, compared }, found };
  const done = new Set(compared);
  const comparedNow: string[] = [];
  const idOf = (t: NewPressArticle) => t.found.article.id;
  // Failed tries of the publisher articles not compared yet: kept while they are in the window.
  const tries = new Map((prior.tries ?? []).map((x) => [x.id, x.n] as const));
  const triesOf = (t: NewPressArticle) => tries.get(idOf(t)) ?? 0;
  const checked = new Map<string, PressSource[]>();
  let inWindow: ReadonlySet<string> = new Set();
  const looked = (): PressLookRecord => {
    const tried = [...tries].filter(([id, n]) => n > 0 && inWindow.has(id) && !checked.has(id)).slice(0, NEWER_SOURCES.MAX_TRIED);
    return {
      from: prior.from,
      lookedAt: at,
      compared: [...new Set([...comparedNow, ...compared])].slice(0, NEWER_SOURCES.MAX_COMPARED),
      ...(tried.length ? { tries: tried.map(([id, n]) => ({ id, n })) } : {}),
    };
  };
  const isSeen = (a: LiveArticle, t: NewPressArticle) => done.has(pairKey(a.plan.id, idOf(t)));
  const left = (spare: number, cap: number) => Math.min(cap, (opts.deadlineMs ?? Date.now() + cap + spare) - Date.now() - spare);

  const fresh = await newPublisherArticles(ctx, since, now, deps);
  inWindow = new Set(fresh.map(idOf));
  // The live articles with a clock on a subject one of them is on, with one not compared yet; then
  // MAX_OURS of them, so those already compared with all of them never take the place of one that isn't.
  const candidates = articles
    .filter((a) => {
      const subject = a.plan.blog?.subjectId;
      return Boolean(a.hub.blog?.freshness && subject && fresh.some((t) => t.subjectIds.includes(subject) && !isSeen(a, t)));
    })
    .slice(0, NEWER_SOURCES.MAX_OURS);
  if (!candidates.length) return { look: looked(), found };
  // Which publisher articles answer each candidate's question: no answer, nothing compared.
  const answering = await inTime(
    () => (deps.answering ?? ((c, qs, ids) => defaultAnswering(c, qs, ids, deps)))(ctx, candidates.map(questionOf), new Set(fresh.map(idOf))),
    left(NEWER_SOURCES.SPARE_MS, NEWER_SOURCES.QUESTION_MS),
    NEWER_SOURCES.QUESTION_FLOOR_MS,
  );
  // Not known in time: nothing is said, and the next look counts from the last one that worked.
  if (!answering) return { look: prior, found };
  const answers = new Map(candidates.map((a, i) => [a.plan.id, answering[i] ?? null] as const));
  const pairs: Array<{ theirs: NewPressArticle; ours: LiveArticle }> = [];
  const order: NewPressArticle[] = [];
  // Those tried fewest times first, then the oldest (a stable sort keeps fresh's order).
  for (const t of [...fresh].sort((x, y) => triesOf(x) - triesOf(y))) {
    if (order.length >= NEWER_SOURCES.PER_DAY) break;
    const fits = candidates.filter((a) => answers.get(a.plan.id)?.includes(idOf(t)) && !isSeen(a, t));
    if (!fits.length) continue;
    order.push(t);
    for (const a of fits) pairs.push({ theirs: t, ours: a });
  }
  if (!pairs.length) return { look: looked(), found };

  // The competitors watched, so the press never leads to one: unknown, nothing is checked.
  const competitors = await (deps.press?.competitors ?? ((c) => watchedCompetitorSites(c, { db: deps.db })))(ctx).catch(() => null);
  if (!competitors) return { look: prior, found };
  // Each publisher article's figures checked once, within the look's pages and time.
  let pages: number = NEWER_SOURCES.FETCHES;
  const checkMs = deps.checkMs ?? NEWER_SOURCES.CHECK_MS;
  const floor = Math.min(NEWER_SOURCES.CHECK_FLOOR_MS, checkMs);
  /** A check that failed for a moment: tried again at a later look, until its last try, when what it read is used. */
  const failed = (t: NewPressArticle, sources: PressSource[]) => {
    const n = triesOf(t) + 1;
    if (n < NEWER_SOURCES.MAX_TRIES) tries.set(idOf(t), n);
    else checked.set(idOf(t), sources);
  };
  for (const t of order) {
    const { usable } = usablePress([t.found], competitors);
    // A publisher that is a competitor's site: compared, and nothing of it used.
    if (!usable.length) {
      checked.set(idOf(t), []);
      continue;
    }
    // The pages it names don't fit what is left of the look's: it waits for a later look, untried.
    // Given every page of a look, it is checked as research checks one question: the first ones only.
    const need = pagesToRead(usable, competitors).length;
    if (need > pages && pages < NEWER_SOURCES.FETCHES) continue;
    // Out of the watch's time: it and those after wait for the next look, untried.
    const ms = left(NEWER_SOURCES.SPARE_MS, checkMs);
    if (!(ms >= floor)) break;
    const got = await inTime(() => checkPressSources(usable, competitors, now, { db: deps.db, ...deps.press }, { fetches: pages }), ms, floor);
    if (!got) {
      // It ran out of time: its pages may still be read, so they count against the look's.
      pages -= Math.min(need, pages);
      failed(t, []);
      continue;
    }
    pages = Math.max(0, pages - got.fetched);
    // Its own research dated only by the day we found it: never a year to trust.
    const sources = got.sources.filter((s) => s.source.kind !== "their_own" || isDated(s.from.article.publishedAt)).map((s) => s.source);
    // A page it names couldn't be read just now (it failed, or its robots.txt couldn't be read): tried again later.
    if (got.leftOut.some((l) => l.reason === "not_read" && l.url.startsWith("https://"))) {
      failed(t, sources);
      continue;
    }
    checked.set(idOf(t), sources);
  }

  // For each pair compared, the newest source newer than the live article's own; then the nearest publisher article.
  const maxYear = maxYearAt(now);
  const best = new Map<string, { source: PressSource; year: number; articleId: string; near: number; than: "sources" | "article" }>();
  for (const { theirs: t, ours: a } of pairs) {
    const sources = checked.get(idOf(t));
    if (!sources) continue;
    comparedNow.push(pairKey(a.plan.id, idOf(t)));
    if (!found.has(a.plan.id)) found.set(a.plan.id, { raised: null });
    const own = ownYear(a);
    const cited = citedBy(a);
    const near = answers.get(a.plan.id)?.indexOf(idOf(t)) ?? Number.MAX_SAFE_INTEGER;
    for (const source of sources) {
      if (!own || !isNewerSource(source, own, cited, maxYear)) continue;
      const year = figureYear(source, maxYear)!;
      const was = best.get(a.plan.id);
      if (was && (was.year > year || (was.year === year && was.near <= near))) continue;
      best.set(a.plan.id, { source, year, articleId: idOf(t), near, than: own.than });
    }
  }
  for (const [planId, b] of best) found.set(planId, { raised: { articleId: b.articleId.slice(0, 120), source: b.source, figureYear: b.year, than: b.than, at } });
  return { look: looked(), found };
}
