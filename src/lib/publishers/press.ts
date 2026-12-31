import { fetchHtml, mayFetch, robotsFor, type FetchDeps, type Robots } from "@/lib/competitors/fetch";
import { groupByMeaning, type PointDeps } from "@/lib/competitors/points";
import { decodeEntities } from "@/lib/competitors/titles";
import { withoutTracking } from "@/lib/content/blog/brief";
import { figureSet, normalizeFigure, wordingShared, wordsOf } from "@/lib/content/blog/figures";
import { OLD_SOURCE_YEARS, oldFigureYears } from "@/lib/content/blog/freshness";
import { htmlToText } from "@/lib/content/create/siteText";
import { siteOf } from "@/lib/knowledge/site";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { embeddingBatch } from "@/lib/plans/meter";
import { articleIdOfRef } from "@/lib/search/family";
import { embedForFamily, nearestFamily, type FamilyDeps } from "@/lib/search/familyIndex";
import { isSearchFamilyIndexEnabled } from "@/lib/search/flags";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ArticleStat } from "@/lib/types/competitor";
import {
  BlogPressSchema,
  MAX_PRESS_LEFT_OUT,
  MAX_PRESS_PER_PAGE,
  MAX_PRESS_SOURCES,
  type BlogPress,
  type PressLeftOut,
  type PressSource,
} from "@/lib/types/contentPlan";
import { parsePublisherArticle, type Publisher, type PublisherArticle } from "@/lib/types/publisher";
import { watchedCompetitorSites, type WatchedCompetitorSite } from "./competitorNames";
import { isPublisherSourcesEnabled } from "./flags";
import { isNeverOriginal } from "./platforms";
import { listPublishers } from "./store";

/**
 * The press in the article (PUBLISHER_SOURCES_ENABLED): what the publisher articles a brand had read
 * say on one question, for research to keep on the brief, the writer to cover and cite, and Vizzy to
 * read.
 *
 * 1. Which articles: those near the question in meaning in brand search, under the `publisher` kind,
 *    named (it is never in the default kinds), at PRESS_SIM, from publishers still watched, read, the
 *    nearest MAX_PRESS_ARTICLES. Another brand's index and records are never read (forTenant(ctx)).
 * 2. Their points, grouped by meaning as competitors' are (src/lib/competitors/points.ts), in our
 *    words with no figures, with the publishers that make each; and their pages.
 * 3. Sources, always the original. A figure from the publication's own survey, study or data
 *    (`theirOwn`) is cited to its own article, as its own sentence. A figure it took from a page it
 *    names is cited to that page, and only once we have read the page (its robots.txt allowing it)
 *    and found the figure on it: the page's own sentence holding it is the fact. A figure with
 *    neither is no source. MAX_PRESS_FETCHES pages a look at most.
 * 4. Never kept: a watched competitor's site, as the original or as the publisher (then nothing from
 *    that article is used), and a big platform (isNeverOriginal: Google, Microsoft and Apple's own
 *    docs, blogs and newsrooms may be originals, their search, stores and forums never); nor a figure
 *    from two or more years ago.
 *    Each figure left out is kept with why (`leftOut`), so the brief can say it.
 *
 * Everything here came from other people's pages: callers fence it as UNTRUSTED DATA.
 */

/**
 * How close in meaning an article must be to answer the question: MIN_SIM in
 * src/lib/competitors/planning.ts (0.66, measured on brand search with
 * scripts/measure-question-dupes.ts, ADR-0025), the cut-off competitorArticlesAnswering uses there.
 * Publishers may not import planning.ts (eslint.config.mjs), so press.test.ts keeps the two the same.
 */
export const PRESS_SIM = 0.66;
/** Their articles on one question read for what they say, at most. */
export const MAX_PRESS_ARTICLES = 5;
/**
 * How far one lookup reaches when a caller asks only about some articles (`only`): brand search's
 * most records a lookup returns (MAX_NEAREST_RECORDS), so a new article behind older, nearer ones is
 * still found.
 */
export const PRESS_REACH = 50;
/** Pages a publication names fetched in one look, at most, so research stays fast. */
export const MAX_PRESS_FETCHES = 6;
/** The look waited on this long at most, by research and by Vizzy's read. */
export const PRESS_MS = 20_000;
/** Pages fetched side by side. */
const FETCHES_AT_ONCE = 6;
/** An address a brief's source may have (its schema's HttpsUrl). */
const CITABLE_URL = /^https:\/\/[^\s<>"']+$/i;

export interface PressDeps extends FamilyDeps, PointDeps, FetchDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** Whether this brand has publisher articles (tests). */
  canUse?: (ctx: TenantContext) => Promise<boolean>;
  /** The competitors the brand watches, by site (tests); null when they can't be read. */
  competitors?: (ctx: TenantContext) => Promise<WatchedCompetitorSite[] | null>;
}

/** What the press says, `NO_PRESS` when the look succeeded and there is nothing (or the brand hasn't the feature), null when it couldn't be told. */
export const NO_PRESS = "none" as const;
export type PressOutcome = BlogPress | typeof NO_PRESS | null;

/** Whether the look found what the press says (not none, not unknown). */
export const isPress = (p: PressOutcome | undefined): p is BlogPress => typeof p === "object" && p !== null;

const one = (s: string) => s.replace(/\s+/g, " ").trim();

/** A publisher article that answers the question, with its publisher. */
export interface PressArticle {
  article: PublisherArticle;
  publisher: Pick<Publisher, "id" | "name" | "site">;
}

/**
 * The publisher articles that answer a question: brand search's `publisher` kind, named, at PRESS_SIM,
 * nearest first, read and from publishers still watched, MAX_PRESS_ARTICLES at most. With `only`, just
 * those articles, every one of them that answers, looked for as far as PRESS_REACH (the freshness
 * watch asks about the ones published since its last look, which older, nearer ones would hide). Null
 * when meaning, the index, the publishers or an article couldn't be read, so a failed look is never
 * taken for "none answer it". No switch or grant is checked here: callers check their own.
 */
export async function pressArticlesAnswering(ctx: TenantContext, text: string, deps: PressDeps = {}, opts: { only?: ReadonlySet<string> } = {}): Promise<PressArticle[] | null> {
  const only = opts.only;
  if (only && !only.size) return [];
  // One lookup batch on the meter (embedForFamily's own batch joins it).
  const [vector] = await embeddingBatch(ctx, "search_lookup", () => embedForFamily(ctx, [text], { query: true }, deps), { db: deps.db }).catch(() => [null]);
  if (!vector) return null;
  const keep = (h: { ref: string }) => {
    const id = articleIdOfRef(h.ref);
    return id !== null && (!only || only.has(id));
  };
  const hits = await nearestFamily(ctx, ["publisher"], vector, { statuses: ["kept"], limit: only ? PRESS_REACH : MAX_PRESS_ARTICLES * 2, minScore: PRESS_SIM, keep }, deps).catch(() => null);
  if (!hits) return null;
  if (!hits.length) return [];
  const publishers = await listPublishers(ctx, { db: deps.db }).catch(() => null);
  if (!publishers) return null;
  const watched = new Map(publishers.map((p) => [p.id, p]));
  const repo = forTenant(ctx, deps.db).publisherArticles;
  let failed = false;
  const found = await Promise.all(
    hits.map(async (h) => {
      const id = articleIdOfRef(h.ref)!;
      const publisherId = h.ref.slice(0, h.ref.indexOf("/"));
      const publisher = watched.get(publisherId);
      if (!publisher) return null;
      const raw = await repo.getById(id).catch(() => {
        failed = true;
        return null;
      });
      const article = raw ? parsePublisherArticle({ ...raw, tenantId: ctx.tenantId }) : null;
      return article && article.status === "read" && article.publisherId === publisherId ? { article, publisher: { id: publisher.id, name: publisher.name, site: publisher.site } } : null;
    }),
  );
  if (failed) return null;
  const seen = new Set<string>();
  const out = found.filter((f): f is PressArticle => f !== null && !seen.has(f.article.id) && Boolean(seen.add(f.article.id)));
  return only ? out : out.slice(0, MAX_PRESS_ARTICLES);
}

/** A meta tag's content, whichever order its attributes come in (as research reads one). */
function metaContent(html: string, key: string): string {
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m =
    new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${k}["'][^>]*\\scontent=(["'])((?:(?!\\1)[^<>])*)\\1`, "i").exec(html) ??
    new RegExp(`<meta[^>]+content=(["'])((?:(?!\\1)[^<>])*)\\1[^>]*\\s(?:property|name|itemprop)=["']${k}["']`, "i").exec(html);
  return m?.[2] ? one(decodeEntities(m[2])) : "";
}

/** An original page's own name, title and the year it says it was published (null when it doesn't). Pure. */
export function originalMeta(html: string, now = new Date()): { title: string; siteName: string; year: number | null } {
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "";
  const title = (metaContent(html, "og:title") || one(decodeEntities(titleTag))).slice(0, 200);
  const dated = metaContent(html, "article:published_time") || metaContent(html, "datePublished") || /"datePublished"\s*:\s*"(\d{4}-\d{2}-\d{2})/i.exec(html)?.[1] || "";
  const y = Number(/^(\d{4})\b/.exec(dated)?.[1]);
  const year = Number.isInteger(y) && y >= 1990 && y <= now.getUTCFullYear() + 1 ? y : null;
  return { title, siteName: metaContent(html, "og:site_name").slice(0, 120), year };
}

/** A number as a figure states it: its value, its unit and its currency, so "40%" is never "40 offices". */
export interface FigureToken {
  core: string;
  unit: string;
  currency: string;
}

const NUMBER = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
/**
 * "1 in 3", "2 out of 5": one figure, read as a ratio, never as two numbers. Not when the second looks
 * like a year ("grew to 500 in 2025") or isn't the larger ("5 in 3"): those are two numbers.
 */
const RATIO = /\b(\d+(?:\.\d+)?)\s+(?:in|out\s+of)\s+(\d+(?:\.\d+)?)\b/gi;
const isRatio = (a: string, b: string) => {
  const [n, m] = [Number(a), Number(b)];
  return n < m && !(Number.isInteger(m) && m >= 1900 && m <= 2100);
};
const CURRENCY_BEFORE = /([$€£¥])\s?$/;
/** What joins the two ends of a range: "40-50%", "40 to 50%" (a hyphen, an en dash or "to"). */
const RANGE_JOIN = /^\s?(?:-|\u2013|to)\s?$/i;
/** Units read after a number, each as one spelling (as articleFigures reads %, x and scale, with times of day too). */
const UNITS: ReadonlyArray<[RegExp, string]> = [
  [/^\s?percentage\s+points?\b/i, "pp"],
  [/^\s?(?:%|pc\b|percent\b|per\s?cent\b)/i, "%"],
  [/^(?:\s?(?:x\b|×|times\b)|-?\s?fold\b)/i, "x"],
  [/^\s?(?:k\b|thousand\b)/i, "k"],
  [/^\s?(?:m\b|mn\b|million\b)/i, "m"],
  [/^\s?(?:bn\b|b\b|billion\b)/i, "bn"],
  [/^\s?(?:tn\b|trillion\b)/i, "tn"],
  [/^\s?(?:seconds?\b|secs?\b)/i, "s"],
  [/^\s?(?:minutes?\b|mins?\b)/i, "min"],
  [/^\s?(?:hours?\b|hrs?\b)/i, "h"],
  [/^\s?days?\b/i, "d"],
  [/^\s?weeks?\b/i, "w"],
  [/^\s?months?\b/i, "mo"],
  [/^\s?years?\b/i, "y"],
];

/**
 * The figures in a text as tokens: each number with its unit and currency, and "N in M" as one ratio.
 * The two ends of a range share its unit and currency ("40-50%" is 40% and 50%, "$4-5m" $4m and $5m).
 * A number that is part of a word or a name ("B2B", "GA4", "2nd") is none, as articleFigures reads
 * them. Pure.
 */
export function figureTokens(text: string): FigureToken[] {
  const ratios: FigureToken[] = [];
  let rest = text ?? "";
  rest = rest.replace(RATIO, (whole, a: string, b: string) => {
    if (!isRatio(a, b)) return whole;
    ratios.push({ core: `${normalizeFigure(a)}/${normalizeFigure(b)}`, unit: "ratio", currency: "" });
    return " ".repeat(whole.length);
  });
  const found: Array<FigureToken & { start: number; end: number }> = [];
  for (const m of rest.matchAll(NUMBER)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (/[A-Za-z_]/.test(rest[start - 1] ?? "")) continue;
    const after = rest.slice(end, end + 24);
    const unit = UNITS.find(([re]) => re.test(after))?.[1] ?? "";
    if (!unit && /[A-Za-z_]/.test(rest[end] ?? "")) continue;
    const currency = CURRENCY_BEFORE.exec(rest.slice(Math.max(0, start - 2), start))?.[1] ?? "";
    found.push({ core: normalizeFigure(m[0]), unit, currency, start, end });
  }
  for (let i = 0; i + 1 < found.length; i++) {
    const [a, b] = [found[i]!, found[i + 1]!];
    if (!RANGE_JOIN.test(rest.slice(a.end, b.start))) continue;
    if (!a.unit) a.unit = b.unit;
    if (!b.currency) b.currency = a.currency;
  }
  return [...ratios, ...found.map(({ core, unit, currency }) => ({ core, unit, currency }))];
}

/** Words too common to say two sentences are about the same thing. */
const COMMON = new Set(["with", "that", "this", "from", "have", "were", "they", "them", "their", "there", "what", "when", "which", "about", "into", "than", "then", "also", "more", "most", "said", "says", "found", "these", "those", "some", "over", "only", "just", "each", "such", "will", "would", "could", "been", "being", "while", "where", "other"].map((w) => w.slice(0, 5)));
/** A short name in capitals ("AI", "SEO", "CRM", "B2B"): too short for wordsOf, but it carries meaning. */
const ACRONYM = /(?<![\p{L}\p{N}])[A-Z][A-Z0-9]{1,3}(?![\p{L}\p{N}])/gu;
const meaningful = (text: string) =>
  new Set([...[...wordsOf(text)].filter((w) => !COMMON.has(w) && !/^\d+$/.test(w)), ...[...(text ?? "").matchAll(ACRONYM)].map((m) => m[0].toLowerCase())]);

/** At least this many words in common, and they are at least SAME_WORDING of the smaller side's words. */
const MIN_SHARED_WORDS = 2;
/** As research holds a web fact to its page (factWordedAs, 0.6), here sentence to sentence. */
export const SAME_WORDING = 0.6;

/** The meaningful words two texts share, and the smaller side's count. */
function shared(text: string, hint: string): { shared: number; smaller: number } {
  const a = meaningful(text);
  const b = meaningful(hint);
  return { shared: [...a].filter((w) => b.has(w)).length, smaller: Math.min(a.size, b.size) };
}

/** Whether a sentence on the original says what the publication said the figure is about. Pure. */
export function saysTheSame(sentence: string, hint: string): boolean {
  const s = shared(sentence, hint);
  return s.shared >= MIN_SHARED_WORDS && s.shared / s.smaller >= SAME_WORDING;
}

/** Abbreviations a sentence doesn't end at ("40% of U.S. adults", "AI answers vs. search"). */
const ABBREVIATION_END = [/(?<![\p{L}\p{N}])(?:u\.s|u\.k|e\.g|i\.e|vs|etc|approx)\.$/iu, /(?<![\p{L}\p{N}])(?:Inc|Ltd|Dr|No)\.$/u];

/** A text's sentences: split at . ! or ? and a space, and at line ends, never after an abbreviation. Pure. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  for (const line of (text ?? "").split(/\n+/)) {
    let cur = "";
    for (const part of line.split(/(?<=[.!?])\s+/)) {
      cur = cur ? `${cur} ${part}` : part;
      if (!ABBREVIATION_END.some((re) => re.test(cur))) {
        out.push(cur);
        cur = "";
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

/** The longest fact a source may hold (its schema's limit), so a sentence with the one before fits. */
const MAX_FACT = 600;

/**
 * The page's own sentence that states `figure`: every one of its numbers with the same unit ("40%"
 * is never "40 offices", "5 minutes" never "$5 million"), and its currency when it gives one (a
 * figure with none matches a page that gives one: "5 million" is "$5 million", but "$5 million" is
 * never "€5 million"), worded as the publication described it (`hint`, its about and its quote:
 * saysTheSame). A bare single digit with no unit is never a figure to find ("3" says nothing on its
 * own). Of those that qualify, the one sharing most of the hint's wording. Null when none does: the
 * figure is not on the page. Pure.
 *
 * Two things publications do that the original doesn't:
 * - A figure written with no unit takes the one the publication gave it in `hint` ("0.83" that the
 *   quote calls "0.83 times" is the page's "0.83x"). Its words decide, never a guess.
 * - An original often names what a figure is about in the sentence before ("The median site's CTR
 *   on AI features was 1.07%. Its CTR on everything else was 1.46%."). When the figure's sentence
 *   shares at least MIN_SHARED_WORDS with the hint but not SAME_WORDING of them, it qualifies
 *   together with the sentence before, and the two are the fact. The figure is always in the
 *   sentence itself: the one before only says what it is about.
 */
export function sentenceWith(text: string, figure: string, hint: string): string | null {
  const described = figureTokens(hint);
  const wanted = figureTokens(figure).map((w) => (w.unit || w.currency ? w : { ...w, unit: described.find((d) => d.core === w.core && d.unit)?.unit ?? "" }));
  if (!wanted.length) return null;
  if (wanted.some((t) => !t.unit && !t.currency && /^\d$/.test(t.core))) return null;
  const same = (w: FigureToken, h: FigureToken) => w.core === h.core && w.unit === h.unit && (!w.currency || w.currency === h.currency);
  const sentences = sentencesOf(text).map(one);
  const holding: Array<{ s: string; alone: boolean }> = [];
  sentences.forEach((s, i) => {
    if (s.length < 12 || s.length > MAX_FACT) return;
    const have = figureTokens(s);
    if (!wanted.every((w) => have.some((h) => same(w, h)))) return;
    if (saysTheSame(s, hint)) {
      holding.push({ s, alone: true });
      return;
    }
    // Not worded the same on its own: with the sentence before, when it shares enough words itself.
    const before = sentences[i - 1] ?? "";
    const pair = `${before} ${s}`;
    if (before && pair.length <= MAX_FACT && shared(s, hint).shared >= MIN_SHARED_WORDS && saysTheSame(pair, hint)) holding.push({ s: pair, alone: false });
  });
  if (!holding.length) return null;
  // A sentence that says it on its own first: a pair has more words, so it would otherwise always share more.
  return holding
    .map((h, i) => ({ ...h, i, score: wordingShared(hint, wordsOf(h.s)) }))
    .sort((a, b) => Number(b.alone) - Number(a.alone) || b.score - a.score || a.i - b.i)[0]!.s;
}

/**
 * The watched competitor a text names, by its name (3 characters or more, as a whole word) or its
 * site, or null. A publication can report a competitor's survey as if it were its own. Pure.
 */
export function namedCompetitor(text: string, competitors: readonly WatchedCompetitorSite[]): WatchedCompetitorSite | null {
  const t = (text ?? "").toLowerCase();
  return (
    competitors.find((c) => {
      const name = c.name.trim().toLowerCase();
      const word = name.length >= 3 && new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(t);
      return word || (c.site.length >= 4 && t.includes(c.site.toLowerCase()));
    }) ?? null
  );
}

/** What reading an original gave: its text and names, or that it couldn't be read. */
type Read = { ok: true; url: string; text: string; title: string; siteName: string; year: number | null } | { ok: false };

/**
 * Read one page a publication names: its robots.txt first (a site we couldn't ask is kept out), then
 * the page through the shared safe fetch. A page that moved to another site is read there only if
 * that site's robots.txt allows it too. Never throws.
 */
async function readOriginal(url: string, robots: (origin: string) => Promise<Robots>, deps: PressDeps, now: Date): Promise<Read> {
  try {
    const origin = new URL(url).origin;
    if (!mayFetch(await robots(origin), url)) return { ok: false };
    // Its characters, not their codes: "site&#8217;s" is "site’s" in the fact the brief shows and cites.
    const got = await fetchHtml(url, (p) => ({ text: decodeEntities(htmlToText(p.text)), ...originalMeta(p.text, now) }), deps);
    if (!got.ok) return { ok: false };
    const at = got.url || url;
    const landed = new URL(at).origin;
    if (landed !== origin && !mayFetch(await robots(landed), at)) return { ok: false };
    return { ok: true, url: at, ...got.value };
  } catch {
    return { ok: false };
  }
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** A figure the press reported, and the page it would be cited to. */
interface Candidate {
  stat: ArticleStat;
  from: PressArticle;
  kind: PressSource["kind"];
  url: string;
}

/** What checking the press's figures gave: each source with the article that led to it, what was left out and why, and the pages read. */
export interface CheckedPress {
  /** In the order kept: the nearest article's figures first, each figure once. */
  sources: Array<{ source: PressSource; from: PressArticle }>;
  leftOut: PressLeftOut[];
  /** Pages a publication names that were read, against the limit given (MAX_PRESS_FETCHES). */
  fetched: number;
}

/**
 * The publisher articles whose figures may be used: none from a publisher whose site is a watched
 * competitor's, each of those left out with why (`competitor_publisher`). Pure.
 */
export function usablePress(found: readonly PressArticle[], competitors: readonly WatchedCompetitorSite[]): { usable: PressArticle[]; leftOut: PressLeftOut[] } {
  const rival = new Map(competitors.map((c) => [c.site, c.name]));
  const leftOut: PressLeftOut[] = [];
  const usable = found.filter((f) => {
    const site = f.publisher.site || siteOf(f.article.url);
    const name = rival.get(site);
    if (name) leftOut.push({ figure: "", via: f.publisher.name.slice(0, 120), url: f.article.url.slice(0, 2000), domain: hostOf(f.article.url) || site, reason: "competitor_publisher", name: name.slice(0, 120) });
    return !name;
  });
  return { usable, leftOut };
}

/** Each figure once, the nearest article's first; a figure with neither its own research nor a page named is no source. Pure. */
function pressCandidates(usable: readonly PressArticle[]): Candidate[] {
  const candidates: Candidate[] = [];
  const keys = new Set<string>();
  for (const f of usable) {
    for (const stat of f.article.stats) {
      // A page named is read and cited without its tracking parameters (a robots.txt may refuse any query).
      const url = stat.theirOwn ? f.article.url : withoutTracking(stat.source?.url ?? "");
      if (!url) continue;
      const key = `${url}|${[...figureSet(stat.figure)].sort().join(",")}`;
      if (keys.has(key)) continue;
      keys.add(key);
      candidates.push({ stat, from: f, kind: stat.theirOwn ? "their_own" : "named", url });
    }
  }
  return candidates;
}

/** Why a page may never be cited: a watched competitor's site, or a platform's; null when it may. Pure. */
function refusalOf(url: string, rival: ReadonlyMap<string, string>): { reason: "competitor"; name: string } | { reason: "platform" } | null {
  const site = siteOf(url);
  const name = rival.get(site);
  if (name) return { reason: "competitor", name };
  return isNeverOriginal(site, hostOf(url)) ? { reason: "platform" } : null;
}

/**
 * The pages a check of these articles would read (checkPressSources), each once, in order, before any
 * limit: those they name, at an https address, never a competitor's or a platform's. So a caller with
 * a page budget knows what one article needs before it starts. Pure.
 */
export function pagesToRead(usable: readonly PressArticle[], competitors: readonly WatchedCompetitorSite[]): string[] {
  const rival = new Map(competitors.map((c) => [c.site, c.name]));
  return [...new Set(pressCandidates(usable).filter((c) => c.kind === "named" && c.url.startsWith("https://") && !refusalOf(c.url, rival)).map((c) => c.url))];
}

/**
 * Steps 3 and 4 for the usable articles given (usablePress): their figures as sources, always the
 * original, with what was left out and why. A figure with neither the publication's own research nor
 * a page it names is no source. A competitor's page or a platform's is never read or kept; a page
 * named is read once (its robots.txt allowing it), `fetches` pages at most, and kept only when
 * sentenceWith finds the figure on it; two or more years old, an address a brief can't hold, more
 * than MAX_PRESS_PER_PAGE from one page, or past `sources` in all, never. What the press says on a
 * question (pressOn) and the freshness watch's newer sources both check figures here. Never throws
 * for a page that can't be read.
 */
export async function checkPressSources(
  usable: readonly PressArticle[],
  competitors: readonly WatchedCompetitorSite[],
  now: Date,
  deps: PressDeps = {},
  limits: { fetches?: number; sources?: number } = {},
): Promise<CheckedPress> {
  const maxFetches = limits.fetches ?? MAX_PRESS_FETCHES;
  const maxSources = limits.sources ?? MAX_PRESS_SOURCES;
  const rival = new Map(competitors.map((c) => [c.site, c.name]));
  const leftOut: PressLeftOut[] = [];

  const candidates = pressCandidates(usable);
  const left = (c: Candidate, reason: PressLeftOut["reason"], extra: Partial<PressLeftOut> = {}) => {
    leftOut.push({ figure: c.stat.figure.slice(0, 40), via: c.from.publisher.name.slice(0, 120), url: c.url.slice(0, 2000), domain: hostOf(c.url).slice(0, 253), reason, name: "", ...extra });
  };
  /** A page that may never be cited (a competitor's or a platform's), left out with why. */
  const refused = (c: Candidate, url: string): boolean => {
    const r = refusalOf(url, rival);
    if (r?.reason === "competitor") left(c, "competitor", { name: r.name.slice(0, 120), domain: hostOf(url).slice(0, 253), url: url.slice(0, 2000) });
    else if (r) left(c, "platform", { domain: hostOf(url).slice(0, 253), url: url.slice(0, 2000) });
    return r !== null;
  };

  // The pages named, read once each, `fetches` at most; the rest are left out as not checked.
  const allowed = candidates.filter((c) => !refused(c, c.url));
  const toRead = [...new Set(allowed.filter((c) => c.kind === "named" && c.url.startsWith("https://")).map((c) => c.url))].slice(0, Math.max(0, maxFetches));
  const robotsAt = new Map<string, Promise<Robots>>();
  const robots = (origin: string) => {
    if (!robotsAt.has(origin)) robotsAt.set(origin, robotsFor(origin, deps));
    return robotsAt.get(origin)!;
  };
  const reads = new Map<string, Read>();
  for (let i = 0; i < toRead.length; i += FETCHES_AT_ONCE) {
    const batch = toRead.slice(i, i + FETCHES_AT_ONCE);
    const got = await Promise.all(batch.map((url) => readOriginal(url, robots, deps, now)));
    batch.forEach((url, j) => reads.set(url, got[j]!));
  }

  const sources: CheckedPress["sources"] = [];
  const perPage = new Map<string, number>();
  const oldYear = now.getUTCFullYear() - OLD_SOURCE_YEARS;
  for (const c of allowed) {
    // Enough already: said, never checked.
    if (sources.length >= maxSources) {
      left(c, "enough");
      continue;
    }
    let source: PressSource;
    if (c.kind === "their_own") {
      if (!c.url.startsWith("https://")) {
        left(c, "not_read");
        continue;
      }
      // Its own research, it says, but it names a competitor: perhaps the competitor's, never cited.
      const named = namedCompetitor(`${c.stat.quote} ${c.stat.about}`, competitors);
      if (named) {
        left(c, "competitor_research", { name: named.name.slice(0, 120) });
        continue;
      }
      const fact = one(c.stat.quote) || one(`${c.stat.figure} ${c.stat.about}`);
      const year = Number((c.from.article.publishedAt ?? c.from.article.day).slice(0, 4));
      source = {
        url: c.url.slice(0, 2000),
        title: one(c.from.article.title).slice(0, 200),
        publisher: c.from.publisher.name.slice(0, 120),
        year: Number.isInteger(year) && year >= 1990 && year <= 2100 ? year : null,
        fact: fact.slice(0, 600),
        figure: c.stat.figure.slice(0, 40),
        kind: "their_own",
        via: { publisher: c.from.publisher.name.slice(0, 120), title: one(c.from.article.title).slice(0, 300), url: c.from.article.url.slice(0, 2000) },
      };
    } else {
      const read = reads.get(c.url);
      if (!read) {
        left(c, c.url.startsWith("https://") ? "not_checked" : "not_read");
        continue;
      }
      if (!read.ok) {
        left(c, "not_read");
        continue;
      }
      // Moved to another site: that site may never be cited either.
      if (siteOf(read.url) !== siteOf(c.url) && refused(c, read.url)) continue;
      const sentence = sentenceWith(read.text, c.stat.figure, `${c.stat.about} ${c.stat.quote}`);
      if (!sentence) {
        left(c, "not_on_page");
        continue;
      }
      source = {
        url: read.url.slice(0, 2000),
        title: (read.title || hostOf(read.url)).slice(0, 200),
        publisher: (read.siteName || hostOf(read.url)).slice(0, 120),
        year: read.year,
        fact: sentence.slice(0, 600),
        figure: c.stat.figure.slice(0, 40),
        kind: "named",
        via: { publisher: c.from.publisher.name.slice(0, 120), title: one(c.from.article.title).slice(0, 300), url: c.from.article.url.slice(0, 2000) },
      };
    }
    // Two or more years old never reaches the writer, as research's own facts (withoutOldFacts).
    if ((source.year !== null && source.year <= oldYear) || oldFigureYears(source.fact, now).length) {
      left(c, "old");
      continue;
    }
    // Only an address the brief can hold (an https URL with nothing a page could break out of).
    if (!CITABLE_URL.test(source.url)) {
      left(c, "address");
      continue;
    }
    // A sentence holding two of its figures ("4.4% vs. 4.8%, and 2.8% vs. 3.5%") is cited once: the
    // one already kept holds this figure too, so nothing is left out.
    if (sources.some((s) => s.source.url === source.url && s.source.fact === source.fact)) continue;
    const used = perPage.get(source.url) ?? 0;
    if (used >= MAX_PRESS_PER_PAGE) {
      left(c, "page_full");
      continue;
    }
    perPage.set(source.url, used + 1);
    sources.push({ source, from: c.from });
  }
  return { sources, leftOut, fetched: toRead.length };
}

/**
 * What the press says on a question (PUBLISHER_SOURCES_ENABLED and the brand granted publisher
 * articles). NO_PRESS for a brand without the feature, an empty question, brand search's family off
 * (no publisher article is kept anywhere to find), or when no article answers it; null while off, or
 * when the articles, the index or the competitors' list couldn't be read, so a caller keeps what it
 * had rather than guess.
 */
export async function pressOn(ctx: TenantContext, question: string, deps: PressDeps = {}): Promise<PressOutcome> {
  if (!isPublisherSourcesEnabled()) return null;
  if (!(await (deps.canUse ?? ((c) => brandCanUse(c, "publisher_articles")))(ctx).catch(() => false))) return NO_PRESS;
  const text = one(question).slice(0, 2000);
  if (!text) return NO_PRESS;
  // Publisher articles are kept in brand search only with its family on: off, there are none to find,
  // which is no press, not a failure (so Vizzy's read lists nothing missing).
  if (!isSearchFamilyIndexEnabled()) return NO_PRESS;
  const found = await pressArticlesAnswering(ctx, text, deps);
  if (!found) return null;
  if (!found.length) return NO_PRESS;
  const competitors = await (deps.competitors ?? ((c) => watchedCompetitorSites(c, { db: deps.db })))(ctx).catch(() => null);
  if (!competitors) return null;
  const now = (deps.now ?? (() => new Date()))();

  // A publisher that is also a competitor's site: nothing from its articles is used.
  const { usable, leftOut } = usablePress(found, competitors);

  const points = await groupByMeaning(
    ctx,
    usable.flatMap((f) => f.article.points.map((p) => ({ text: p, by: f.publisher.name }))),
    deps,
  ).catch(() => []);
  const pages = usable.map((f) => ({ title: one(f.article.title).slice(0, 300), publisher: f.publisher.name.slice(0, 120), publishedAt: f.article.publishedAt, url: f.article.url.slice(0, 2000) }));

  // Their figures as sources, always the original, with what was left out and why.
  const checked = await checkPressSources(usable, competitors, now, deps);
  leftOut.push(...checked.leftOut);
  const sources = checked.sources.map((s) => s.source);

  const press = BlogPressSchema.safeParse({
    points: points.slice(0, 12).map((p) => ({ text: p.text.slice(0, 160), by: p.by.slice(0, 5).map((b) => b.slice(0, 120)) })),
    pages: pages.slice(0, 5),
    sources,
    leftOut: leftOut.slice(0, MAX_PRESS_LEFT_OUT),
    ...(leftOut.length > MAX_PRESS_LEFT_OUT ? { leftOutMore: Math.min(leftOut.length - MAX_PRESS_LEFT_OUT, 10_000) } : {}),
    at: now.toISOString(),
  });
  return press.success ? press.data : null;
}

/**
 * A brief as the writer may use it: its press only with the switch on and for a brand that has
 * publisher articles, else the brief without it, so nothing stored earlier is written from or cited.
 */
export async function briefWithPress<B extends { press?: BlogPress }>(ctx: TenantContext, brief: B, deps: Pick<PressDeps, "canUse"> = {}): Promise<B> {
  if (!brief.press) return brief;
  const granted = isPublisherSourcesEnabled() && (await (deps.canUse ?? ((c) => brandCanUse(c, "publisher_articles")))(ctx).catch(() => false));
  if (granted) return brief;
  const { press: _gone, ...rest } = brief;
  void _gone;
  return rest as B;
}
