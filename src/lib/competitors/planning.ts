import { theirFiguresIn } from "@/lib/content/blog/figures";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { embeddingBatch } from "@/lib/plans/meter";
import type { TenantContext } from "@/lib/tenant/types";
import type { ArticleFormat, CompetitorArticle } from "@/lib/types/competitor";
import type { BlogTheirCoverage } from "@/lib/types/contentPlan";
import { articlesOnSubject, competitorArticlesNear, nearestCompetitorArticles, type ArticleStoreDeps } from "./articles";
import type { Competitor } from "@/lib/types/competitor";
import { isCompetitorArticlesPlanningEnabled, isCompetitorCoverageEnabled } from "./flags";
import { groupByMeaning, type PointDeps } from "./points";
import { listCompetitors } from "./store";
import { FORMAT_LABEL } from "./view";

/**
 * What competitors wrote, for planning (COMPETITOR_ARTICLES_PLANNING_ENABLED): the angles they
 * already took on a subject or question, the questions their articles answer, and the numbers
 * they cite from outside sources. A competitor's own data is never offered as a fact: only a
 * number an outside page backs, as a lead that research checks again at that page.
 *
 * Everything here came from a competitor's page through a model, so callers put it inside a
 * fence marked UNTRUSTED DATA.
 */

export interface PlanningDeps extends ArticleStoreDeps {
  /** Whether this brand has the feature (tests). */
  canUse?: (ctx: TenantContext) => Promise<boolean>;
}

/**
 * A competitor article that answers the question (COMPETITOR_COVERAGE_ENABLED): one competitorContext
 * found near it in meaning, at MIN_SIM, from a competitor still watched. Its points are in our words
 * with no figures; its headings are theirs, for the screen only.
 */
export interface FoundArticle {
  id: string;
  competitor: string;
  title: string;
  url: string;
  publishedAt: string | null;
  points: string[];
  headings: string[];
  /** For the bar (CREATE_BLOG_BAR_ENABLED): counts and labels only, never their words or figures. */
  format: ArticleFormat | null;
  angle: string;
  /** Words in the article, or null when not known (read through Google). */
  words: number | null;
  /** How many headings it has. Only the count: the headings themselves are their words. */
  sections: number;
  /**
   * How many figures it backs with an outside page, and how many come from its own data or customers.
   * Null when read through Google, which gives no figures, so none is never taken for "uses none".
   */
  evidence: { outside: number; own: number } | null;
  /** How many outside pages it links as sources, or null when read through Google. */
  sources: number | null;
}

export interface TakenAngle {
  competitor: string;
  title: string;
  angle: string;
  question: string;
  format: ArticleFormat | null;
  publishedAt: string | null;
}

export interface OutsideStat {
  figure: string;
  about: string;
  url: string;
  domain: string;
}

export interface CompetitorContext {
  angles: TakenAngle[];
  stats: OutsideStat[];
  /**
   * The articles near the question, nearest first (COMPETITOR_COVERAGE_ENABLED; absent while off), for
   * theirCoverage. Null when they couldn't be looked for (meaning, the index or the competitors
   * couldn't be read), so a failed look is never taken for "none answer it".
   */
  found?: FoundArticle[] | null;
}

/** Articles offered to one planning step, at most. */
const MAX_ANGLES = 6;
const MAX_STATS = 6;
/** Their articles on one question read for what they cover, at most. */
export const MAX_COVERAGE_ARTICLES = 5;
/**
 * How close in meaning an article must be to count as on the same question, on brand search
 * (measured with scripts/measure-question-dupes.ts on gemini-embedding-001 on 2026-11-27, ADR-0025:
 * an article that answers the question scored 0.723 to 0.767, one that doesn't 0.569 to 0.639).
 * 0.66 sits just above the highest that doesn't, so a question is never called uncovered by a
 * strict cut-off.
 */
export const MIN_SIM = 0.66;

/** What competitors wrote on a subject or near a question, or null (switch off, not granted, nothing found). */
export async function competitorContext(
  ctx: TenantContext,
  ask: { subjectId?: string | null; text?: string | null },
  deps: PlanningDeps = {},
): Promise<CompetitorContext | null> {
  if (!isCompetitorArticlesPlanningEnabled()) return null;
  if (!(await (deps.canUse ?? ((c) => brandCanUse(c, "competitor_articles")))(ctx).catch(() => false))) return null;
  const text = (ask.text ?? "").trim();
  // What they cover needs to know a failed look from an empty one; off, both read as none, as before.
  const covering = isCompetitorCoverageEnabled();
  const nearBy = { limit: MAX_ANGLES, minSim: MIN_SIM };
  const [onSubject, nearOrNull, listed] = await Promise.all([
    ask.subjectId ? articlesOnSubject(ctx, ask.subjectId, deps).catch(() => []) : Promise.resolve([] as CompetitorArticle[]),
    text
      ? covering
        ? competitorArticlesNear(ctx, text, nearBy, deps).catch(() => null)
        : nearestCompetitorArticles(ctx, text, nearBy, deps).catch(() => [])
      : Promise.resolve([]),
    listCompetitors(ctx, deps).catch((): Competitor[] | null => (covering ? null : [])),
  ]);
  const near = nearOrNull ?? [];
  const competitors = listed ?? [];
  const lookFailed = covering && (nearOrNull === null || listed === null);
  const names = new Map(competitors.map((c) => [c.id, c.name]));
  // Nearest the question first, then the subject's newest; each article once, and only from competitors still watched.
  const seen = new Set<string>();
  const articles = [...near.map((n) => n.article), ...onSubject].filter((a) => names.has(a.competitorId) && (seen.has(a.id) ? false : (seen.add(a.id), true)));
  if (!articles.length) return lookFailed ? { angles: [], stats: [], found: null } : null;

  const angles = articles
    .filter((a) => a.angle || a.question)
    .slice(0, MAX_ANGLES)
    .map((a) => ({ competitor: names.get(a.competitorId)!, title: a.title, angle: a.angle, question: a.question, format: a.format, publishedAt: a.publishedAt }));
  const statKeys = new Set<string>();
  const stats = articles
    .flatMap((a) => a.stats.filter((s) => !s.theirOwn && s.source).map((s) => ({ figure: s.figure, about: s.about, url: s.source!.url, domain: s.source!.domain })))
    .filter((s) => {
      const key = `${s.figure}|${s.domain}`;
      return statKeys.has(key) ? false : (statKeys.add(key), true);
    })
    .slice(0, MAX_STATS);
  // What they cover (COMPETITOR_COVERAGE_ENABLED): the articles near the question that the angles came
  // from, kept for theirCoverage, so it needs no second search. Off: as before.
  if (!covering) return { angles, stats };
  if (lookFailed) return { angles, stats, found: null };
  const found = near
    .map((n) => n.article)
    .filter((a) => names.has(a.competitorId))
    .slice(0, MAX_COVERAGE_ARTICLES)
    .map((a) => foundArticle(a, names.get(a.competitorId)!));
  return { angles, stats, found };
}

/** One article found, with the counts the bar reads and none of its words beyond the title. */
function foundArticle(a: CompetitorArticle, competitor: string): FoundArticle {
  const read = a.readBy !== "google";
  const stats = a.stats ?? [];
  return {
    id: a.id,
    competitor,
    title: a.title,
    url: a.url,
    publishedAt: a.publishedAt,
    points: a.points ?? [],
    headings: a.headings ?? [],
    format: a.format ?? null,
    angle: a.angle ?? "",
    words: read && a.words > 0 ? a.words : null,
    sections: (a.headings ?? []).length,
    evidence: read ? { outside: stats.filter((s) => !s.theirOwn && s.source).length, own: stats.filter((s) => s.theirOwn).length } : null,
    sources: read ? (a.sources ?? []).length : null,
  };
}

/** Their articles looked at per question for Next up's Them chip, at most. */
const ON_QUESTION_LIMIT = 20;

/**
 * For each question, how many articles of competitors still watched answer it (near it in meaning, at
 * MIN_SIM) and the day the newest counts on (published, else read), in one lookup batch on the meter
 * (COMPETITOR_COVERAGE_ENABLED). A slot is null when that question couldn't be looked up; null for
 * all while off or for a brand without competitor articles.
 */
export async function theirArticlesOnQuestions(
  ctx: TenantContext,
  questions: string[],
  deps: PlanningDeps = {},
): Promise<Array<{ articles: number; newestAt: string | null } | null> | null> {
  if (!isCompetitorCoverageEnabled() || !questions.length) return null;
  if (!(await (deps.canUse ?? ((c) => brandCanUse(c, "competitor_articles")))(ctx).catch(() => false))) return null;
  const names = new Set((await listCompetitors(ctx, deps).catch(() => [])).map((c) => c.id));
  const answering = await competitorArticlesAnswering(ctx, questions, deps);
  if (!answering) return null;
  return answering.map((near) => {
    if (!near) return null;
    const days = near.filter((a) => names.has(a.competitorId)).map((a) => a.publishedAt ?? a.readAt?.slice(0, 10) ?? "");
    return { articles: days.length, newestAt: days.filter(Boolean).sort().at(-1) ?? null };
  });
}

/**
 * For each question, the competitor articles that answer it: near it in meaning at MIN_SIM, the rule
 * research and Next up's Them chip use, ON_QUESTION_LIMIT at most, in one lookup batch on the meter.
 * A slot is null when that question couldn't be looked up; null for all when the batch failed. No
 * switch or grant is checked here: callers check their own.
 */
export async function competitorArticlesAnswering(ctx: TenantContext, questions: string[], deps: PlanningDeps = {}): Promise<Array<CompetitorArticle[] | null> | null> {
  if (!questions.length) return [];
  const minSim = MIN_SIM;
  return embeddingBatch(
    ctx,
    "search_lookup",
    () =>
      Promise.all(
        questions.map(async (q) => {
          const near = await competitorArticlesNear(ctx, q, { limit: ON_QUESTION_LIMIT, minSim }, deps).catch(() => null);
          return near ? near.map((n) => n.article) : null;
        }),
      ),
    { db: deps.db },
  ).catch(() => null);
}

/**
 * What a brief says competitors cover, for writing and checking it: only with the switch on and for
 * a brand that has competitor articles. Null otherwise, so nothing stored earlier is used while off.
 */
export async function briefCoverage(
  ctx: TenantContext,
  brief: { theirCoverage?: BlogTheirCoverage },
  deps: Pick<PlanningDeps, "canUse"> = {},
): Promise<BlogTheirCoverage | null> {
  if (!isCompetitorCoverageEnabled() || !brief.theirCoverage) return null;
  const granted = await (deps.canUse ?? ((c) => brandCanUse(c, "competitor_articles")))(ctx).catch(() => false);
  return granted ? brief.theirCoverage : null;
}

/** A heading kept for the screen, at most this long. */
const HEADING_CHARS = 200;

/** What theirCoverage says when the look succeeded and no article answers the question. */
export const NONE_COVER = "none" as const;
export type TheirCoverageOutcome = BlogTheirCoverage | typeof NONE_COVER | null;

/** Whether theirCoverage found what they cover (not "none", not unknown). */
export const isCoverage = (c: TheirCoverageOutcome | undefined): c is BlogTheirCoverage => typeof c === "object" && c !== null;

/**
 * What competitors' articles on one question cover (COMPETITOR_COVERAGE_ENABLED), from the articles
 * competitorContext found near it (5 at most, from competitors still watched): their points grouped
 * by meaning in one embedding batch (points.ts), most made first, none with a figure, and their
 * pages to beat. An article with no points yet (read before reader version 4) lends its headings,
 * for the screen only. NONE_COVER when the look succeeded and no article answers the question
 * (competitorContext found nothing: pass its null); null while off, or when the look failed, so a
 * caller keeps what it had rather than guess. What nobody answers is worked out by research, which
 * knows the brief's questions.
 */
export async function theirCoverage(ctx: TenantContext, c: CompetitorContext | null, deps: PointDeps & { now?: () => Date } = {}): Promise<TheirCoverageOutcome> {
  if (!isCompetitorCoverageEnabled()) return null;
  if (!c) return NONE_COVER;
  if (c.found === null) return null;
  if (!c.found?.length) return NONE_COVER;
  const articles = c.found.slice(0, MAX_COVERAGE_ARTICLES);
  const made = articles.flatMap((a) => a.points.map((text) => ({ text, by: a.competitor })));
  const points = made.length ? await groupByMeaning(ctx, made, deps) : [];
  return {
    points: points.map((p) => ({ text: p.text, by: p.by.slice(0, 5) })),
    pages: articles.map((a) => ({
      title: one(a.title).slice(0, 300),
      competitor: a.competitor.slice(0, 120),
      publishedAt: a.publishedAt,
      url: a.url.slice(0, 2000),
      ...(!a.points.length && a.headings.length ? { headings: a.headings.slice(0, 8).map((h) => one(h).slice(0, HEADING_CHARS)) } : {}),
    })),
    at: (deps.now ?? (() => new Date()))().toISOString(),
  };
}

const one = (s: string) => s.replace(/\s+/g, " ").trim();

/** The angles taken, one line each: "- Rival (case study, 2026-11-16): Better forms beat more traffic." */
export function anglesBlock(c: CompetitorContext | null): string {
  return (c?.angles ?? [])
    .filter((a) => a.angle)
    .map((a) => `- ${one(a.competitor)} (${[a.format ? FORMAT_LABEL[a.format].toLowerCase() : "", a.publishedAt ?? ""].filter(Boolean).join(", ")}): ${one(a.angle)}`)
    .join("\n");
}

/** The questions their articles answer, one line each. */
export function questionsBlock(c: CompetitorContext | null): string {
  return [...new Set((c?.angles ?? []).map((a) => one(a.question)).filter(Boolean))].map((q) => `- ${q}`).join("\n");
}

/**
 * The figures in what competitors wrote, read as an article's claims are (theirFiguresIn): their
 * titles, angles and questions, and the numbers they cite with what each is about. Never their
 * names. A writer shown any of these may only state one a source of the brand's backs.
 */
export function theirFiguresOf(c: CompetitorContext | null): string[] {
  return theirFiguresIn([...(c?.angles ?? []).flatMap((a) => [a.title, a.angle, a.question]), ...(c?.stats ?? []).flatMap((s) => [s.figure, s.about])]);
}

/** Outside numbers they cite, with the page each came from, one line each. */
export function statsBlock(c: CompetitorContext | null): string {
  return (c?.stats ?? []).map((s) => `- ${one(s.figure)}${s.about ? ` (${one(s.about)})` : ""}: ${s.url}`).join("\n");
}
