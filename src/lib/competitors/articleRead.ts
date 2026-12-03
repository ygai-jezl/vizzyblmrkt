import { z } from "zod";
import { generateTextWithDeadline, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import type { ArticleMap } from "@/lib/content/blog/articleMap";
import { figureSet } from "@/lib/content/blog/figures";
import {
  ARTICLE_ASK_KINDS,
  ARTICLE_ASK_PLACES,
  ARTICLE_FORMATS,
  ARTICLE_LINK_ROLES,
  ARTICLE_STAGES,
  type ArticleCta,
  type ArticleLinkRead,
  type ArticleLinkRole,
  type ArticleStat,
  type CompetitorArticle,
  type CompetitorReader,
} from "@/lib/types/competitor";
import { fenced, tidy, type AnalyseDeps } from "./analyse";
import type { ArticlePage } from "./article";
import { isCompetitorCoverageEnabled } from "./flags";
import { readerOf, wasRead, type GoogleDeps } from "./google";
import { domainOf, isFileHost } from "./hosts";

/**
 * Gemini reads one competitor article and says what it covers, who it is for, the numbers it uses
 * and what its links do. Nothing it says is taken on trust:
 *
 * - links are named by number, and every address comes from our own reading of the page;
 * - a stat is kept only when it is a measured result and its sentence is found, word for word, in the article;
 * - brand map ids must be ones we offered;
 * - your names and other competitors' names are found in the text by code, not by the model.
 *
 * A site that turns us away is read through Google: topic and reader only, because there is no
 * text of ours to check a quote, a link or an ask against.
 */

/**
 * Bumped when what a read records changes. An article read by an older version is read again when
 * nothing new is waiting (see articleTick.ts). 2: stats are measured results only. 3: a link that only
 * names a company is a mention, not a source; a page that lists posts is skipped; a link asking for
 * nothing we name is a plain link, not an ask. 4, only with COMPETITOR_COVERAGE_ENABLED: the article's
 * main points in our words. Off, a page read stays at 3, so nothing is read again for them. A read
 * through Google has no text of ours to check, so it never has points and stays at 1.
 */
export function readerVersion(by: CompetitorReader): number {
  if (by === "google") return 1;
  return isCompetitorCoverageEnabled() ? 4 : 3;
}

/** Whether an article was read by an older reader than today's, so reading it again would change it. */
export function readByOlderReader(a: Pick<CompetitorArticle, "status" | "readBy" | "version">): boolean {
  return a.status === "read" && (a.version ?? 0) < readerVersion(a.readBy ?? "direct");
}
/** Reading needs little thinking, and none keeps a read inside its time (6 to 9 seconds measured). */
const THINKING = 0;
/**
 * Kept back for a second try. Plain JSON, not a response schema: measured on real articles, a
 * schema call sometimes looped on a list until its deadline, and capping its lists was refused as
 * an invalid argument, while plain JSON answered in 3 to 6 seconds every time. Code checks it all.
 */
const RETRY_MS = 8_000;

export interface ReadDeps extends AnalyseDeps, GoogleDeps {
  /** Milliseconds now (tests). */
  clock?: () => number;
}

export interface ReadCandidates {
  subjects: Array<{ id: string; name: string }>;
  situations: Array<{ id: string; text: string }>;
  audiences: Array<{ id: string; name: string }>;
  /** The brand's own names: found in the text by code. */
  ownNames: string[];
  /** Other competitors on the brand map: found in the text by code. */
  otherNames: string[];
  /** This competitor's own names (its name, and its spellings on the brand map): a point that names one is theirs to say, never ours. */
  theirNames?: string[];
}

export type ArticleFindings = Pick<
  CompetitorArticle,
  | "summary"
  | "question"
  | "angle"
  | "newTopic"
  | "format"
  | "stage"
  | "subjectIds"
  | "situationIds"
  | "audienceIds"
  | "reader"
  | "stats"
  | "sources"
  | "links"
  | "asks"
  | "mentions"
  | "points"
>;

const MAX = { SUBJECTS: 12, SITUATIONS: 8, AUDIENCES: 12, STATS: 25, LINKS: 60, ASKS: 10, SOURCES: 20, PRODUCTS: 8, POINTS: 8 } as const;
/** The longest a point may be. One that is longer is dropped, never cut part way. */
export const POINT_CHARS = 140;

/**
 * What the reader is asked for its points (COMPETITOR_COVERAGE_ENABLED), filled into the prompt's
 * `points` placeholder. Off, the placeholder is empty and the prompt reads exactly as before.
 */
export const POINTS_ASK =
  "\n- points: up to 8 of the main points the article makes to its reader, each one short sentence of at most 140 characters in your own plain words. No numbers or figures, never their company or product names, and never a sentence copied from the article.";

/** What the brand map offers one article: the subjects and situations near it, and its names. */
export function candidatesFrom(map: ArticleMap | null, opts: { brandName: string; competitorNameId: string | null; competitorName: string }): ReadCandidates {
  const names = map?.names ?? [];
  const spellings = (kind: string, keep: (n: (typeof names)[number]) => boolean = () => true) =>
    names.filter((n) => n.kind === kind && keep(n)).flatMap((n) => [n.name, ...n.aliases]);
  const situations = map?.situations?.length ? map.situations : map?.situation ? [map.situation] : [];
  const own = (map?.identity.name || opts.brandName).trim();
  const theirs = opts.competitorName.trim().toLowerCase();
  return {
    subjects: (map?.subjects ?? []).slice(0, MAX.SUBJECTS).map((s) => ({ id: s.id, name: s.name })),
    situations: situations.slice(0, MAX.SITUATIONS).map((s) => ({ id: s.id, text: s.who ? `${s.text} (${s.who})` : s.text })),
    audiences: names.filter((n) => n.kind === "audience").slice(0, MAX.AUDIENCES).map((n) => ({ id: n.id, name: n.name })),
    ownNames: [...new Set([own, ...spellings("product")].filter(Boolean))],
    otherNames: [...new Set(spellings("alternative", (n) => n.id !== opts.competitorNameId && n.name.trim().toLowerCase() !== theirs))],
    theirNames: [...new Set([opts.competitorName.trim(), ...spellings("alternative", (n) => n.id === opts.competitorNameId || n.name.trim().toLowerCase() === theirs)].filter(Boolean))],
  };
}

const lines = (rows: string[]) => (rows.length ? rows.join("\n") : "(none)");

function mapVars(cand: ReadCandidates) {
  return {
    subjects: lines(cand.subjects.map((s) => `- ${s.id}: ${fenced(s.name)}`)),
    situations: lines(cand.situations.map((s) => `- ${s.id}: ${fenced(s.text)}`)),
    audiences: lines(cand.audiences.map((a) => `- ${a.id}: ${fenced(a.name)}`)),
  };
}

// ---------------------------------------------------------------------------------------------
// Checking what came back
// ---------------------------------------------------------------------------------------------

const Text = z.string().catch("");
const List = z.array(z.unknown()).catch([]);
const Raw = z.object({
  summary: Text,
  question: Text,
  angle: Text,
  newTopic: Text.optional(),
  format: Text.optional(),
  stage: Text.optional(),
  subjectIds: z.array(z.string()).catch([]).optional(),
  situationIds: z.array(z.string()).catch([]).optional(),
  audienceIds: z.array(z.string()).catch([]).optional(),
  reader: z.object({ roles: z.array(z.string()).catch([]), companies: Text, pains: z.array(z.string()).catch([]) }).partial().catch({}).optional(),
  stats: List.optional(),
  links: List.optional(),
  ctas: List.optional(),
  productsPushed: z.array(z.string()).catch([]).optional(),
  points: List.optional(),
});
/** What a number in an article is. Only a result is evidence; the rest are named so the model has somewhere to put them. */
const STAT_KINDS = ["result", "setup", "setting", "price", "date", "example"] as const;
const Stat = z.object({
  figure: z.string(),
  about: Text,
  quote: z.string(),
  kind: z.enum(STAT_KINDS),
  theirOwn: z.boolean().catch(false),
  sourceLink: z.number().int().catch(0).optional(),
});

const MONTHS = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|june?|july?|aug(ust)?|sep(t|tember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/i;
/** "May" is a month only beside a number ("May 2026", "8 May"), not in "may rise". */
const MAY = /\bmay\s+\d|\d(st|nd|rd|th)?\s+may\b/i;

/** A figure that is a date ("June 30, 2026", "2026-11"), whatever the model called it. */
export function isDateFigure(figure: string): boolean {
  return MONTHS.test(figure) || MAY.test(figure) || /\b(19|20)\d\d-\d\d\b/.test(figure);
}

const LinkRole = z.object({ n: z.number().int(), role: z.enum(ARTICLE_LINK_ROLES) });
const Cta = z.object({ n: z.number().int(), kind: z.enum(ARTICLE_ASK_KINDS), placement: z.enum(ARTICLE_ASK_PLACES) });

/** Text compared for quotes: link marks out, curly quotes and spaces made plain, lower case. */
export function plain(s: string): string {
  return s
    .replace(/\[L\d+\]/g, " ")
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[\s ]+/g, " ")
    .trim()
    .toLowerCase();
}

function quoteFound(hay: string, quote: string, figure: string): boolean {
  const q = plain(quote).replace(/^["'\s]+|["'.\s]+$/g, "");
  return q.length >= 8 && hay.includes(q) && q.includes(plain(figure));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Names found in the text as whole words. */
function namesIn(text: string, names: string[]): string[] {
  const t = plain(text);
  return [...new Set(names.filter((n) => n.trim().length >= 3 && new RegExp(`(^|[^\\p{L}\\p{N}])${escape(plain(n))}($|[^\\p{L}\\p{N}])`, "u").test(t)))];
}

const ASK_WORDS: Array<[ArticleCta["kind"], RegExp]> = [
  ["demo", /\bdemo\b|book a call/i],
  ["trial", /\btrial\b|start (for )?free|try (it )?(for )?free/i],
  ["contact_sales", /contact|talk to (sales|us|an expert)|get in touch/i],
  ["download", /download|free copy|get the (report|guide|ebook|template)/i],
  ["newsletter", /newsletter|subscribe/i],
  ["webinar", /webinar|register for/i],
  ["pricing", /pricing|see plans/i],
  ["sign_up", /sign ?up|get started|create (an |your )?account|join (now|free)/i],
];

/** What a link asks for, from its own words and address. */
function askKindOf(link: { anchor: string; url: string }): ArticleCta["kind"] | null {
  const words = `${link.anchor} ${link.url}`;
  return ASK_WORDS.find(([, re]) => re.test(words))?.[0] ?? null;
}

/** Where a link sits in the article: its first lines, its last lines, or between. */
function placementOf(text: string, n: number): ArticleCta["placement"] {
  const at = text.indexOf(`[L${n}]`);
  if (at < 0 || !text.length) return "inline";
  const share = at / text.length;
  return share < 0.15 ? "top" : share > 0.8 ? "end" : "inline";
}

function pick<T extends string>(raw: string | undefined, allowed: readonly T[]): T | null {
  return allowed.includes(raw as T) ? (raw as T) : null;
}

/**
 * The article's main points as kept (COMPETITOR_COVERAGE_ENABLED): plain text, each once, at most
 * POINT_CHARS long (a longer one is dropped), 8 at most. Dropped too, so that only their points
 * travel, never their numbers, names or words:
 * - a point holding any number at all, as the figure check reads a reference (figureSet): stricter
 *   than their figures are read (theirFiguresIn leaves "6 weeks" and a year);
 * - a point naming one of `names` (their own names and products, other competitors, the brand's
 *   own names), found as namesIn finds names in the article;
 * - a point found word for word in the article (`text`, compared as quotes are: plain()).
 */
export function pointsFrom(raw: readonly unknown[] | undefined, opts: { names?: readonly string[]; text?: string } = {}): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const page = opts.text ? plain(opts.text) : "";
  const copied = (point: string) => {
    const words = plain(point).replace(/[.!?;:,\s]+$/, "");
    return Boolean(page && words && page.includes(words));
  };
  for (const item of raw ?? []) {
    if (typeof item !== "string") continue;
    const point = tidy(item, 1_000);
    const key = point.toLowerCase();
    if (!point || point.length > POINT_CHARS || seen.has(key) || figureSet(point).size) continue;
    if (namesIn(point, [...(opts.names ?? [])]).length || copied(point)) continue;
    seen.add(key);
    out.push(point);
    if (out.length >= MAX.POINTS) break;
  }
  return out;
}

/**
 * The model's answer, checked against the page and the ids we offered. With no page (read through
 * Google) there is nothing to check a quote, a link or a point against, so none are kept. Null when
 * the answer says nothing usable. `points`: whether a page read keeps the article's main points;
 * unset, as COMPETITOR_COVERAGE_ENABLED says (the competitors' reader). The publishers' reader
 * always keeps them (src/lib/publishers/reads.ts).
 */
export function checkFindings(raw: unknown, page: ArticlePage | null, cand: ReadCandidates, opts: { points?: boolean } = {}): ArticleFindings | null {
  const parsed = Raw.safeParse(raw);
  if (!parsed.success) return null;
  const r = parsed.data;
  const summary = tidy(r.summary, 400);
  if (!summary) return null;

  const within = (got: string[] | undefined, offered: Array<{ id: string }>, max: number) => {
    const ok = new Set(offered.map((o) => o.id));
    return [...new Set((got ?? []).filter((id) => ok.has(id)))].slice(0, max);
  };
  const subjectIds = within(r.subjectIds, cand.subjects, 5);
  const newTopic = subjectIds.length ? null : tidy(r.newTopic ?? "", 60).split(" ").slice(0, 6).join(" ") || null;
  const short = (list: string[] | undefined, n: number, len: number) => [...new Set((list ?? []).map((s) => tidy(s, len)).filter(Boolean))].slice(0, n);

  const base: ArticleFindings = {
    summary,
    question: tidy(r.question, 200),
    angle: tidy(r.angle, 280),
    newTopic,
    format: pick(r.format, ARTICLE_FORMATS),
    stage: pick(r.stage, ARTICLE_STAGES),
    subjectIds,
    situationIds: within(r.situationIds, cand.situations, 3),
    audienceIds: within(r.audienceIds, cand.audiences, 3),
    reader: { roles: short(r.reader?.roles, 6, 60), companies: tidy(r.reader?.companies ?? "", 160), pains: short(r.reader?.pains, 5, 160) },
    stats: [],
    sources: [],
    links: [],
    asks: [],
    mentions: { you: [], others: [], products: short(r.productsPushed, MAX.PRODUCTS, 60) },
  };
  if (!page) return base;

  const byN = new Map(page.links.map((l) => [l.n, l]));
  const hay = plain(page.text);
  const stats: ArticleStat[] = [];
  for (const item of r.stats ?? []) {
    const s = Stat.safeParse(item);
    // Only a measured result counts as a stat: not a date, a test's set up, a setting, a price or an example.
    if (!s.success || s.data.kind !== "result" || isDateFigure(s.data.figure) || !quoteFound(hay, s.data.quote, s.data.figure)) continue;
    const link = s.data.sourceLink ? byN.get(s.data.sourceLink) : undefined;
    const source = link && !link.internal ? { url: link.url, domain: domainOf(link.url) } : null;
    stats.push({
      figure: s.data.figure.trim().slice(0, 40),
      about: tidy(s.data.about, 160),
      quote: s.data.quote.replace(/\s*\[L\d+\]\s*/g, " ").replace(/\s+/g, " ").trim().slice(0, 300),
      // A number an outside page backs isn't the competitor's own.
      theirOwn: source ? false : s.data.theirOwn,
      source,
    });
    if (stats.length >= MAX.STATS) break;
  }

  const roles = new Map<number, ArticleLinkRole>();
  for (const item of r.links ?? []) {
    const l = LinkRole.safeParse(item);
    if (l.success && byN.has(l.data.n)) roles.set(l.data.n, l.data.role);
  }

  // Asks: the ones the model listed, and any link it called an ask. Where each sits comes from
  // the page itself; what it asks for from the model, else from the link's own words.
  const asks: ArticleCta[] = [];
  const askUrls = new Set<string>();
  const kinds = new Map<number, ArticleCta["kind"]>();
  for (const item of r.ctas ?? []) {
    const c = Cta.safeParse(item);
    if (c.success && byN.has(c.data.n) && c.data.kind !== "other") kinds.set(c.data.n, c.data.kind);
  }
  // A link called an ask that asks for nothing we can name is one of their pages in the text, not an ask.
  for (const [n, role] of roles) {
    if (role !== "ask" || kinds.has(n)) continue;
    const kind = askKindOf(byN.get(n)!);
    if (kind) kinds.set(n, kind);
    else roles.set(n, "in_text");
  }
  for (const [n, kind] of [...kinds].sort((a, b) => a[0] - b[0])) {
    const link = byN.get(n)!;
    if (askUrls.has(link.url) || asks.length >= MAX.ASKS) continue;
    askUrls.add(link.url);
    asks.push({ kind, placement: placementOf(page.text, n), url: link.url, text: link.anchor });
  }

  const links: ArticleLinkRead[] = page.links.slice(0, MAX.LINKS).map((l) => ({
    url: l.url,
    anchor: l.anchor,
    internal: l.internal,
    role: askUrls.has(l.url) ? "ask" : (roles.get(l.n) ?? (l.inAside ? "related" : "in_text")),
  }));

  // Who they cite: outside pages that back a claim, and any a kept stat points to. A link that only
  // names a company (an investor, a partner) is a mention, and a file host names nobody.
  const backing = new Set(stats.flatMap((s) => (s.source ? [s.source.url] : [])));
  const seen = new Set<string>();
  const sources = links
    .filter((l) => !l.internal && !isFileHost(l.url) && (l.role === "source" || backing.has(l.url)))
    .filter((l) => (seen.has(l.url) ? false : (seen.add(l.url), true)))
    .slice(0, MAX.SOURCES)
    .map((l) => ({ url: l.url, domain: domainOf(l.url), anchor: l.anchor }));

  return {
    ...base,
    stats,
    sources,
    links,
    asks,
    mentions: { ...base.mentions, you: namesIn(page.text, cand.ownNames), others: namesIn(page.text, cand.otherNames) },
    // Only a page we read ourselves has points, and only when asked (for competitors, with the switch on): off, a read records what it did.
    ...((opts.points ?? isCompetitorCoverageEnabled())
      ? { points: pointsFrom(r.points, { names: [...(cand.theirNames ?? []), ...base.mentions.products, ...cand.otherNames, ...cand.ownNames], text: page.text }) }
      : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// The two reads
// ---------------------------------------------------------------------------------------------

/** The competitors' prompts: what a read asks when no other prompt is given. */
export const COMPETITOR_READ_PROMPT = "competitors.read_article";
export const COMPETITOR_READ_GOOGLE_PROMPT = "competitors.read_article_google";

/**
 * How one read is made. `promptId`: the prompt it asks with, of the same output (unset, the
 * competitors' own). `points`: whether it asks for and keeps the article's main points (unset, as
 * COMPETITOR_COVERAGE_ENABLED says). Unset, a read is exactly the competitors' read.
 */
export interface ReadOptions {
  name: string;
  timeoutMs: number;
  usage: AiUsage;
  promptId?: string;
  points?: boolean;
}

/** Read a page we fetched ourselves. Null when the model gave nothing usable in time. */
export async function readArticle(page: ArticlePage, cand: ReadCandidates, opts: ReadOptions, deps: ReadDeps = {}): Promise<ArticleFindings | null> {
  const clock = deps.clock ?? Date.now;
  const end = clock() + opts.timeoutMs;
  const points = opts.points ?? isCompetitorCoverageEnabled();
  const prompt = renderPrompt(opts.promptId ?? COMPETITOR_READ_PROMPT, {
    name: fenced(opts.name),
    title: fenced(page.title),
    text: fenced(page.text),
    ...mapVars(cand),
    points: points ? POINTS_ASK : "",
  });
  const generate = deps.generate ?? generateTextWithDeadline;
  let raw = await generate(prompt, { timeoutMs: Math.max(1, end - clock() - RETRY_MS), json: true, thinkingBudget: THINKING, usage: opts.usage });
  // A slow or empty answer: once more, while there's time.
  if (!raw && end - clock() >= RETRY_MS) raw = await generate(prompt, { timeoutMs: end - clock(), json: true, thinkingBudget: THINKING, usage: opts.usage });
  return raw ? checkFindings(parseFirstJson(raw), page, cand, { points }) : null;
}

/**
 * Read an article on a site that turns us away, through Google. Topic and reader only: there is no
 * text of ours to check a figure, a link or a point against, so none is kept, whatever `points`
 * says (it is taken so both reads share one set of options). `promptId` as for readArticle.
 */
export async function readArticleWithGoogle(url: string, cand: ReadCandidates, opts: ReadOptions, deps: ReadDeps = {}): Promise<ArticleFindings | null> {
  const prompt = renderPrompt(opts.promptId ?? COMPETITOR_READ_GOOGLE_PROMPT, { url, name: fenced(opts.name), ...mapVars(cand) });
  const res = await readerOf(deps)(prompt, { timeoutMs: opts.timeoutMs, thinkingBudget: THINKING, usage: opts.usage });
  if (!res || !wasRead(res, url)) return null;
  const parsed = parseFirstJson(res.text) as { unread?: unknown } | null;
  if (!parsed || parsed.unread) return null;
  return checkFindings(parsed, null, cand);
}
