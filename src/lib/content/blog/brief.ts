import {
  BlogBriefSchema,
  CONTENT_PLAN_LIMITS,
  type BlogBrief,
  type BlogCrawlerCheck,
  type BlogEntity,
  type BlogLink,
  type BlogPress,
  type BlogQuestion,
  type BlogSource,
  type BlogTheirCoverage,
  type BlogOutline,
} from "@/lib/types/contentPlan";
import { lessNotProven } from "@/lib/ideas/claimWords";
import { trimEndOf } from "@/lib/text/trimEndOf";
import { isTheirFiguresEnabled } from "./flags";
import type { FigureReference } from "./figures";

/**
 * The blog hub's brief, and the small rules everything else leans on: which sources the
 * writer may be given, which URLs an article may carry, how a researched brief merges
 * with what a person already typed, and how the brief is laid out in a prompt. Pure +
 * client-safe.
 */

export const EMPTY_BLOG_BRIEF: BlogBrief = BlogBriefSchema.parse({});

/** A plan's brief, or an empty one — so callers never branch on null. */
export function briefOf(plan: { blog?: BlogBrief | null }): BlogBrief {
  return plan.blog ?? EMPTY_BLOG_BRIEF;
}

/** Query parameters that only say where a click came from, never which page it is. */
const TRACKING_PARAM = /^(utm_[a-z]+|gclid|fbclid|mc_[a-z]+|ref|ref_src)$/i;

/**
 * One spelling per URL, for comparing links: lower-case host, no fragment, no tracking
 * parameters, no trailing slash. Returns "" for anything that is not an http(s) URL.
 */
export function normalizeUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL((raw ?? "").trim());
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  }
  const path = trimEndOf(url.pathname, "/");
  const query = url.searchParams.toString();
  return `${url.protocol}//${url.host.toLowerCase()}${path}${query ? `?${query}` : ""}`;
}

/**
 * The page a link names, without its tracking parameters; the rest exactly as given. For reading
 * and citing a page someone else linked to: a robots.txt may refuse any address with a query, and a
 * citation carries no one's tracking. A link with none, or not an http(s) URL, comes back as given
 * (trimmed). Pure.
 */
export function withoutTracking(raw: string): string {
  const given = (raw ?? "").trim();
  let url: URL;
  try {
    url = new URL(given);
  } catch {
    return given;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return given;
  const tracking = [...new Set(url.searchParams.keys())].filter((key) => TRACKING_PARAM.test(key));
  if (!tracking.length) return given;
  for (const key of tracking) url.searchParams.delete(key);
  return url.toString();
}

/** A URL's host without "www.", or "" when it is not a URL. */
export function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** A page on a code host is the brand's source code, never a page to send a reader to. */
export function isCodeHostUrl(raw: string): boolean {
  return /^(github\.com|gitlab\.com|bitbucket\.org)$/.test(hostOf(raw));
}

/**
 * The address a file added to knowledge from Google Drive has (driveSourceUri): never a link in
 * anything written. Retrieval already leaves a Drive passage's address out; this keeps one out of a
 * draft's links even so. A page published from Google Docs, read as a web page, is not one.
 */
export function isDriveFileUrl(raw: string): boolean {
  return hostOf(raw) === "drive.google.com";
}

/**
 * Whether the press's sources count (PUBLISHER_SOURCES_ENABLED and the brand granted publisher
 * articles), as the server decided it: this module runs in the browser too, where no server switch
 * can be read, so callers pass the answer. Left out: they don't count.
 */
export interface PressOption {
  press?: boolean;
}

/**
 * The sources the writer is given: checked on the page, or put there by a person. With `press`
 * (the server's answer, PressOption), also the press's originals research kept on the brief (each
 * read at the original, with the figure found there), after the brief's own and once each.
 * Without: the brief's own alone, exactly as before, whatever the brief holds.
 */
export function usableSources(brief: BlogBrief, opts: PressOption = {}): BlogSource[] {
  const own = brief.sources.filter((s) => s.status !== "unverified" && s.url && s.fact.trim());
  const press = opts.press ? pressSourcesOf(brief) : [];
  if (!press.length) return own;
  const seen = new Set(own.map((s) => `${normalizeUrl(s.url)}|${textKey(s.fact)}`));
  return [...own, ...press.filter((s) => {
    const key = `${normalizeUrl(s.url)}|${textKey(s.fact)}`;
    return seen.has(key) ? false : (seen.add(key), true);
  })];
}

/**
 * The press's sources as sources the writer may cite: checked at the original, so `verified`, and
 * found on the web. Whether they count is the caller's (PressOption). Pure.
 */
export function pressSourcesOf(brief: { press?: BlogPress }): BlogSource[] {
  return (brief.press?.sources ?? [])
    .filter((s) => s.url && s.fact.trim())
    .map((s) => ({ url: s.url, title: s.title, publisher: s.publisher, year: s.year, fact: s.fact, status: "verified", origin: "web" }));
}

/**
 * Every URL an article written from this brief may carry, normalized: the brief's own
 * rows as they are (a person or research put them there), plus `extra` — the pages the
 * knowledge search returned — minus any on a code host, which are the brand's source
 * files, not pages to send a reader to.
 */
export function allowedUrls(brief: BlogBrief, extra: (string | null | undefined)[] = [], opts: PressOption = {}): Set<string> {
  const out = new Set<string>();
  for (const raw of [...brief.links.map((l) => l.url), ...usableSources(brief, opts).map((s) => s.url)]) {
    const n = normalizeUrl(raw);
    if (n) out.add(n);
  }
  for (const raw of extra) {
    const n = raw ? normalizeUrl(raw) : "";
    if (n && !isCodeHostUrl(n)) out.add(n);
  }
  return out;
}

/** The hosts that are the brand's own: where its link targets and its publisher URL live. */
export function ownHosts(brief: BlogBrief, extra: (string | null | undefined)[] = []): Set<string> {
  const out = new Set<string>();
  for (const raw of [...brief.links.map((l) => l.url), brief.publisherUrl, ...extra]) {
    const h = raw ? hostOf(raw) : "";
    if (h) out.add(h);
  }
  return out;
}

function dedupe<T>(rows: T[], key: (row: T) => string, max: number): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    const k = key(row);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(row);
    if (out.length >= max) break;
  }
  return out;
}

/** Letters and digits of any script, so two spellings of one question — in any language —
 *  compare equal (and a question in Japanese is not mistaken for an empty one). */
export const textKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** What research found, before it is merged into a brief. */
export interface BlogResearchFindings {
  primaryQuestion: string;
  questions: BlogQuestion[];
  links: BlogLink[];
  sources: BlogSource[];
  entities: BlogEntity[];
  publisherName: string;
  publisherUrl: string;
  /** What robots.txt says to the AI crawlers: null = it could not be read this time (so
   *  an older answer is not left standing); left out = not looked at, the brief keeps its own. */
  crawlers?: BlogCrawlerCheck | null;
  /** The brand map subject research picked (only kept when the brief has none yet). */
  subjectId?: string;
  /** The brand map question the main question is (only kept when the brief has none yet). */
  primaryRef?: string;
  /** The buying situation research picked (only kept when the brief has none yet). */
  situationId?: string;
  /** The numbers in competitors' words research was shown (added to the brief's, never in place of them). */
  theirFigures?: string[];
}

/**
 * Merge fresh research into a brief. A person's rows always stay, and come first;
 * research replaces only its own earlier rows. What the operator typed (the primary
 * question, the publisher, the author) is never overwritten — research only fills blanks.
 */
export function mergeResearch(current: BlogBrief, found: BlogResearchFindings, researchedAt: string): BlogBrief {
  const mine = <T extends { by: "research" | "operator" }>(rows: T[]) => rows.filter((r) => r.by === "operator");
  // A source a person added or confirmed is theirs, however it first arrived.
  const keptSources = current.sources.filter((s) => s.status === "operator");
  // Research's words (its questions, a main question it chose) are not a person's until someone edits them
  // (CONTENT_THEIR_FIGURES_ENABLED; off, nothing new is kept).
  const marking = isTheirFiguresEnabled();
  const filledPrimary = marking && !current.primaryQuestion.trim() && !current.primaryRef && !found.primaryRef ? found.primaryQuestion.trim().slice(0, 300) : "";
  const researchWords = marking ? [...(filledPrimary ? [filledPrimary] : []), ...found.questions.map((q) => q.question)] : [];
  return BlogBriefSchema.parse({
    ...current,
    primaryQuestion: current.primaryQuestion.trim() || found.primaryQuestion.trim().slice(0, 300),
    questions: dedupe(
      [...mine(current.questions), ...found.questions],
      (q) => textKey(q.question),
      CONTENT_PLAN_LIMITS.MAX_BLOG_QUESTIONS,
    ),
    links: dedupe([...mine(current.links), ...found.links], (l) => normalizeUrl(l.url), CONTENT_PLAN_LIMITS.MAX_BLOG_LINKS),
    sources: dedupe(
      [...keptSources, ...found.sources],
      (s) => `${normalizeUrl(s.url)}|${textKey(s.fact)}`,
      CONTENT_PLAN_LIMITS.MAX_BLOG_SOURCES,
    ),
    entities: dedupe(
      [...mine(current.entities), ...found.entities],
      (e) => textKey(e.name),
      CONTENT_PLAN_LIMITS.MAX_BLOG_ENTITIES,
    ),
    publisherName: current.publisherName.trim() || found.publisherName.trim().slice(0, 120),
    publisherUrl: current.publisherUrl || found.publisherUrl,
    researchedAt,
    ...(found.crawlers !== undefined ? { crawlers: found.crawlers } : {}),
    // From the brand map: research only fills these in, never over what is there (a
    // person's "none" for the subject included).
    ...(found.subjectId && current.subjectId === undefined ? { subjectId: found.subjectId } : {}),
    ...(found.primaryRef && !current.primaryRef ? { primaryRef: found.primaryRef } : {}),
    ...(found.situationId && current.situationId === undefined ? { situationId: found.situationId } : {}),
    // Competitors' numbers only ever add up, newest first: what an earlier step was shown still counts.
    ...(marking && found.theirFigures?.length ? { theirFigures: joinFigures(found.theirFigures, current.theirFigures) } : {}),
    ...(researchWords.length ? { researchQuestions: joinMarks(researchWords.map(textMark), current.researchQuestions) } : {}),
  });
}

/**
 * Lists of competitors' numbers as one, to store: newest first (pass the newest list first), once
 * each, the newest kept when there are more than a list holds. Checks read lists whole (blogReference).
 */
export function joinFigures(...lists: Array<readonly string[] | null | undefined>): string[] {
  return [...new Set(lists.flatMap((l) => l ?? []))].slice(0, CONTENT_PLAN_LIMITS.MAX_BLOG_THEIR_FIGURES);
}

/**
 * A short mark of a text's words (textKey, hashed to 16 hex characters): what a brief keeps of text
 * a model or a competitor wrote, so a long Spark or line still matches without being stored.
 * Pure and client-safe (no crypto): telling texts apart, not keeping secrets.
 */
export function textMark(text: string): string {
  const key = textKey(text);
  let a = 0x811c9dc5;
  let b = 0x9747b28c ^ key.length;
  for (let i = 0; i < key.length; i++) {
    const c = key.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** Lists of text marks as one, newest first (pass the newest list first), once each. */
export function joinMarks(...lists: Array<readonly string[] | null | undefined>): string[] {
  return [...new Set(lists.flatMap((l) => l ?? []))].slice(0, CONTENT_PLAN_LIMITS.MAX_BLOG_SUGGESTED);
}

/**
 * A brief Vizzy wrote from the chat (CONTENT_THEIR_FIGURES_ENABLED): its Spark, its main question
 * (unless it is the brand map's) and each line of What buyers ask are Vizzy's words, not a person's,
 * until someone edits them. Research adds the competitors' numbers it is shown. Pure.
 */
export function agentWritten(brief: BlogBrief, spark: string): BlogBrief {
  const texts = [spark, ...(brief.primaryRef ? [] : [brief.primaryQuestion]), ...brief.buyerQuestions.split("\n")].filter((t) => textKey(t));
  const suggested = joinMarks(texts.map(textMark), brief.suggested);
  return suggested.length ? { ...brief, suggested } : brief;
}

type ServerWords = { theirFigures?: string[]; suggested?: string[]; researchQuestions?: string[]; theirCoverage?: BlogTheirCoverage; press?: BlogPress; outline?: BlogOutline };

/**
 * A brief a page saves, with the stored brief's competitor numbers, its marks of suggested text and
 * research's questions, what competitors' articles on its question cover, what the press says on
 * it and its outline, never the ones the page sent (all six are the server's: a page can't add a
 * source the press never led to, and only the outline route changes the outline). Pure.
 */
export function keptTheirFigures<B extends ServerWords>(sent: B, stored: ServerWords | null | undefined): B {
  const { theirFigures: _figures, suggested: _suggested, researchQuestions: _research, theirCoverage: _coverage, press: _press, outline: _outline, ...rest } = sent;
  void _figures;
  void _suggested;
  void _research;
  void _coverage;
  void _press;
  void _outline;
  return {
    ...rest,
    ...(stored?.theirFigures !== undefined ? { theirFigures: stored.theirFigures } : {}),
    ...(stored?.suggested !== undefined ? { suggested: stored.suggested } : {}),
    ...(stored?.researchQuestions !== undefined ? { researchQuestions: stored.researchQuestions } : {}),
    ...(stored?.theirCoverage !== undefined ? { theirCoverage: stored.theirCoverage } : {}),
    ...(stored?.press !== undefined ? { press: stored.press } : {}),
    ...(stored?.outline !== undefined ? { outline: stored.outline } : {}),
  } as B;
}

/**
 * The brief's own text, by who wrote it (CONTENT_THEIR_FIGURES_ENABLED). `suggested` is what a
 * model or a competitor wrote and nobody has edited since: research's questions, a competitor's
 * question in What buyers ask, a Spark Suggest an angle wrote, a main question research chose,
 * what Vizzy wrote from the chat. `ours` is what a person typed or edited, the brand map's
 * questions (a person filed them) and Google's questions. A research question that reads the same
 * as one of ours is ours. Research's words are marked apart (`researchQuestions`), so a Google line
 * that research repeated stays Google's. Text is matched by its mark (textMark).
 */
export function briefTexts(plan: { scope: { spark: string } }, brief: BlogBrief): { ours: string[]; suggested: string[] } {
  const marked = new Set(brief.suggested ?? []);
  const isSuggested = (t: string) => Boolean(textKey(t)) && marked.has(textMark(t));
  const researched = new Set(brief.researchQuestions ?? []);
  const isResearch = (t: string) => Boolean(textKey(t)) && researched.has(textMark(t));
  const ours: string[] = [];
  const suggested: string[] = [];
  const put = (t: string, theirs: boolean) => (theirs ? suggested : ours).push(t);
  put(plan.scope.spark, isSuggested(plan.scope.spark));
  put(brief.primaryQuestion, !brief.primaryRef && (isSuggested(brief.primaryQuestion) || isResearch(brief.primaryQuestion)));
  for (const line of brief.buyerQuestions.split("\n")) put(line, isSuggested(line));
  const oursKeys = new Set(ours.flatMap((t) => [textKey(t), textKey(t.replace(/^\s*also searched:\s*/i, ""))]).filter(Boolean));
  // Research's question stays research's when a person only changed its intent: its words are what count.
  for (const q of brief.questions) put(q.question, (q.by === "research" || isResearch(q.question)) && !q.ref && !oursKeys.has(textKey(q.question)));
  return { ours: ours.filter((t) => t.trim()), suggested: suggested.filter((t) => t.trim()) };
}

/**
 * Everything a blog hub's writer is given, as one text — the only places a figure in the
 * copy may come from. The writer's check and the fact check both read figures against
 * this, so they can never disagree about what counts as traceable.
 *
 * With CONTENT_THEIR_FIGURES_ENABLED, it is read by who wrote each part. Trusted: the brand's own
 * material (knowledge, proof, its subscriber count, its brand map's statements and first-hand
 * notes), the sources checked at their page, and the brief's text a person typed (briefTexts).
 * Derived: the brief's text a model or a competitor wrote, and the node's brief. No competitor's
 * number (the writer's list kept on the article's meta, and the brief's, both read whole) is
 * support in a derived part. Off, or with none of theirs: exactly as before.
 */
export function blogReference(args: {
  plan: { scope: { spark: string }; strategy: { subscriberCount?: number | null } };
  nodeBrief?: string | null;
  brief: BlogBrief;
  knowledgeContext: string;
  proofBlock: string;
  /** The brand map's own statements (what the brand is and is not), and the brand's notes; "" without. */
  extra?: string;
  /** The competitors' numbers the writer was shown at draft time (kept on the article's meta), read with the brief's. */
  theirFigures?: readonly string[];
  /** The press's sources count (PressOption): the server's answer. */
  press?: boolean;
}): FigureReference {
  const { plan, brief } = args;
  const own = [
    args.knowledgeContext,
    // Less the claims it is told never to make, which are no source for a figure.
    lessNotProven(args.proofBlock),
    ...usableSources(brief, { press: args.press }).map((s) => `${s.fact} ${s.year ?? ""} ${s.title}`),
    plan.strategy.subscriberCount != null ? String(plan.strategy.subscriberCount) : "",
    args.extra ?? "",
  ];
  // The writer's list and the brief's as it is now, whole: both checks read the same, and a later research pass counts too.
  const theirs = isTheirFiguresEnabled() ? new Set([...(args.theirFigures ?? []), ...(brief.theirFigures ?? [])]) : new Set<string>();
  if (!theirs.size) {
    return { trusted: [...own, plan.scope.spark, args.nodeBrief ?? "", brief.primaryQuestion, brief.buyerQuestions, ...brief.questions.map((q) => q.question)].join("\n"), derived: "", theirs: [] };
  }
  const texts = briefTexts(plan, brief);
  return { trusted: [...own, ...texts.ours].join("\n"), derived: [...texts.suggested, args.nodeBrief ?? ""].join("\n"), theirs: [...theirs] };
}

// ── The brief, laid out for a prompt ────────────────────────────────────────

const INTENT_LABEL: Record<BlogQuestion["intent"], string> = {
  definition: "what it is",
  how_to: "how to do it",
  alternatives: "alternatives",
  comparison: "comparison",
  integrations: "integrations",
  use_cases: "use cases",
  pricing: "pricing",
  limits: "limits",
  benchmarks: "benchmarks",
  other: "related",
};

const LINK_LABEL: Record<BlogLink["intent"], string> = {
  convert: "CONVERSION page",
  product: "product page",
  proof: "customer proof",
  compare: "comparison page",
  learn: "goes deeper",
};

const RELATION_LABEL: Record<BlogEntity["relation"], string> = {
  brand: "the brand",
  product: "the brand's product",
  category: "the category it belongs to",
  alternative: "an alternative in the category",
  integration: "something it integrates with",
  audience: "who it is for",
  use_case: "a use case",
};

/** One line per row; a single line of text can't open a new prompt section. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export function formatQuestions(brief: BlogBrief): string {
  if (!brief.questions.length) return "(none listed — choose the 5-7 questions a buyer asks next)";
  return brief.questions.map((q) => `- ${oneLine(q.question)} [${INTENT_LABEL[q.intent]}]`).join("\n");
}

export function formatLinks(links: BlogLink[]): string {
  if (!links.length) return "(none — write no internal links)";
  return links
    .map((l) => `- ${oneLine(l.label) || hostOf(l.url)} — ${l.url} [${LINK_LABEL[l.intent]}]`)
    .join("\n");
}

/** The name a citation is written under: the site's own name, else its domain. */
export function citationName(source: Pick<BlogSource, "publisher" | "url">): string {
  return oneLine(source.publisher) || hostOf(source.url);
}

export function formatSources(sources: BlogSource[]): string {
  if (!sources.length) return "(none — write no third-party citations and state no third-party statistics)";
  return sources
    .map((s) => {
      const cite = `[${citationName(s)}${s.year ? `, ${s.year}` : ""}](${s.url})`;
      const title = oneLine(s.title) ? ` — "${oneLine(s.title)}"` : "";
      return `- Cite as ${cite}${title}\n  It says: ${oneLine(s.fact)}`;
    })
    .join("\n");
}

export function formatEntities(entities: BlogEntity[]): string {
  if (!entities.length) return "";
  return entities.map((e) => `- ${oneLine(e.name)} — ${RELATION_LABEL[e.relation]}`).join("\n");
}
