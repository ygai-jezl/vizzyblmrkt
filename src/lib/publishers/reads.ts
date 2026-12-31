import { createHash, randomUUID } from "node:crypto";
import { isGeminiConfigured, type AiUsage } from "@/lib/agents/gemini";
import { articleMapAtScale } from "@/lib/brandMap/articleScale";
import { isBrandMapScaleEnabled } from "@/lib/brandMap/flags";
import { decidedBrandMap } from "@/lib/brandMap/store";
import { projectArticleMap, type ArticleMap } from "@/lib/content/blog/articleMap";
import { MIN_ARTICLE_WORDS, readArticlePage } from "@/lib/competitors/article";
import { candidatesFrom, readArticle, readArticleWithGoogle, type ArticleFindings, type ReadCandidates, type ReadDeps } from "@/lib/competitors/articleRead";
import { fetchHtml, mayFetch, robotsFor } from "@/lib/competitors/fetch";
import { isCompetitorsGoogleReaderEnabled } from "@/lib/competitors/flags";
import { cleanTitle } from "@/lib/competitors/titles";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { isAiCreditsEnabled } from "@/lib/plans/flags";
import { monthlyLimit } from "@/lib/plans/limits";
import { aiUsage, countAction, usageMeter } from "@/lib/plans/meter";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandMap } from "@/lib/types/brandMap";
import {
  PUBLISHER_ARTICLE_LIMITS as ARTICLE,
  PUBLISHER_LIMITS as LIMITS,
  PUBLISHER_READER_VERSION,
  parsePublisher,
  publisherArticleId,
  type Publisher,
  type PublisherBrandState,
  type PublisherArticle,
  type PublisherArticleProblem,
  type PublisherReader,
} from "@/lib/types/publisher";
import type { Tenant } from "@/lib/types/tenant";
import {
  articleStateOfPost,
  articleStatesOnDay,
  claimPublisherArticle,
  deletePublisherArticle,
  finishPublisherArticle,
  monthOf,
  publisherReadsThisMonth,
  tryAgain,
  type ArticleState,
  type QueuedPost,
} from "./articleStore";
import { countBrandRead, patchBrandState, readBrandState } from "./brandState";
import { watchedCompetitorNames } from "./competitorNames";
import { readCounters, readDayPosts } from "./days";
import { indexPublisherArticle, removePublisherArticlesOrLater } from "./articleIndex";
import { isPublisherArticlesEnabled } from "./flags";
import { lastDays } from "./posts";
import type { StepDeps } from "./steps";

/**
 * Publisher reads (PUBLISHER_ARTICLES_ENABLED): the posts Publishers matched to the brand's
 * subjects, read in full within the plan's monthly publisher reads, and what each says kept apart
 * from competitors. They ride the `publishers` job (src/lib/publishers/tick.ts), started at the top
 * of each run beside the checks, so a busy day of checks never leaves them waiting.
 *
 * The queue is the matched posts in the brand's last 30 days, newest first, of the publishers still
 * watched, whose record doesn't exist yet (or waits for another try): a post is never read twice,
 * and one not read in 30 days ages out with its day. Days whose posts on the brand's subjects were
 * all read are kept on the brand's state with how many there were (`readDone`), so the queue reads
 * a day's posts again only once its counters move.
 *
 * At most READS_PER_TICK reads a run, across brands, each started only with time to finish, claimed
 * first (the record is its own lease), each a brand's under its monthly cap (publisher_articles:
 * the larger of the records read this month and the month's count on the brand's state). A read follows the page's robots.txt, fetches it with
 * the shared safe fetch, skips a page too short to be an article, and reads through Google only for
 * a publisher read that way and only with COMPETITORS_GOOGLE_READER_ENABLED (while it is off, such a
 * publisher's posts wait in the queue). A read that finds nothing is tried once more, then failed.
 * Each model call is one read on the meter.
 */

export interface PublisherReadDeps extends StepDeps, ReadDeps {
  /** The brand's saved map (tests). */
  loadMap?: (ctx: TenantContext) => Promise<BrandMap | null>;
  /** The part of a moved map near an article (tests). */
  mapNear?: (ctx: TenantContext, map: BrandMap, text: string) => Promise<ArticleMap | null>;
  /** The watched competitors' names (tests); otherwise read from the brand's competitors, names only. */
  competitorNames?: (ctx: TenantContext) => Promise<string[]>;
  /** The usage an article read counts against (tests); otherwise the brand's own, under publisher_articles. */
  articleUsage?: AiUsage;
}

export interface PublisherReadsResult {
  /** Brands looked at for posts to read. */
  brands: number;
  /** Brands passed over as idle: nothing to read since they last looked, at the cost of one small read each. */
  idle: number;
  /** Posts found waiting, across them. */
  queued: number;
  /** Reads claimed and started. */
  started: number;
  read: number;
  /** Read once, with one more try to come. */
  again: number;
  skipped: number;
  failed: number;
}

/** Reads started in one run, across brands. */
export const READS_PER_TICK = 2;
/** The days a matched post waits to be read; older ones age out unread. */
export const QUEUE_DAYS = 30;
/** A read starts only with this much of the run left: robots, fetch, read, check, save. */
const MIN_LEFT_MS = 35_000;
/** The longest one read may take. */
const READ_MS = 30_000;
/** Kept back from a read's time for checking and saving. */
const SAVE_MS = 3_000;
/** Brands looked at for posts to read in one run, at most; the run's order starts somewhere new each time. */
const BRANDS_PER_RUN = 40;
/** Brands looked at side by side. */
const LOOKS_AT_ONCE = 4;
/** An idle brand is looked at anyway once in this many ticks (about every 30 minutes), in its own slot. */
export const IDLE_LOOK_EVERY = 15;
const TICK_MS = 120_000;
/** A publisher as a read needs it: a few small fields, never its ring or its pending list. */
const READ_FIELDS = ["name", "site", "reader", "status", "nextCheckAt", "waiting", "createdAt"] as const;

/** The tick, of every IDLE_LOOK_EVERY, on which an idle brand is looked at anyway: from its id. */
export function readLookSlotOf(tenantId: string): number {
  return parseInt(createHash("sha256").update(`publisher-reads\n${tenantId}`).digest("hex").slice(0, 8), 16) % IDLE_LOOK_EVERY;
}

/** Whether this tick is the brand's look at its reads though it is idle. */
export function isReadLookTick(tenantId: string, nowMs: number): boolean {
  return Math.floor(nowMs / TICK_MS) % IDLE_LOOK_EVERY === readLookSlotOf(tenantId);
}

/** Run `work` over `items`, `limit` at a time, in order. */
async function eachLimited<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]!);
  });
  await Promise.all(lanes);
}

/** The brand's publishers as a read needs them (a projection of a few fields), oldest first. */
async function readersOf(ctx: TenantContext, deps: PublisherReadDeps): Promise<Publisher[]> {
  const rows = await forTenant(ctx, deps.db).publishers.findFields(READ_FIELDS, { limit: LIMITS.MAX_PER_BRAND + 10 });
  return rows
    .map((r) => parsePublisher({ ...r, tenantId: ctx.tenantId, address: "", ring: "", pending: "" }))
    .filter((p): p is Publisher => p !== null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

const ctxOf = (t: Tenant): TenantContext => ({ tenantId: t.id, region: t.region, source: "system" });
const SETTLED: ReadonlySet<string> = new Set(["read", "failed", "skipped"]);
const lower = (s: string) => s.trim().toLowerCase();

/** A day's posts on the brand's subjects per watched publisher, as `readDone` keeps them: "pub_a:3,pub_b:1", or "" for none. Pure. */
export function readDoneMark(byPublisher: ReadonlyMap<string, number> | undefined): string {
  return [...(byPublisher ?? new Map<string, number>())]
    .filter(([, n]) => n > 0)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([pid, n]) => `${pid}:${n}`)
    .join(",");
}

/** Google can read for us: its switch is on and Gemini is set up (or a test gave a reader). */
function googleReaderReady(deps: PublisherReadDeps): boolean {
  return isCompetitorsGoogleReaderEnabled() && (deps.readWithGoogle !== undefined || isGeminiConfigured());
}

/**
 * The publishers whose posts may be read now: those watching, less those read through Google while
 * the Google reader is off (their posts wait, rather than fail, until it is on again).
 */
export function readablePublishers<P extends Pick<Publisher, "status" | "reader">>(list: readonly P[], deps: PublisherReadDeps = {}): P[] {
  const google = googleReaderReady(deps);
  return list.filter((p) => p.status === "watching" && (p.reader !== "google" || google));
}

/** Whether a record's post may be claimed now: waiting for another try, or held by a read that stopped. */
function claimable(st: ArticleState, nowMs: number): boolean {
  return st.status === "reading" && (!st.leaseUntil || Date.parse(st.leaseUntil) <= nowMs);
}

/** A matched post as the queue reads it: the publisher it would be read under, and every publisher that carried it. */
interface Matched extends Omit<QueuedPost, "day"> {
  carriers: string[];
}

/**
 * A day's matched posts (subjects found, at least one) that a watched publisher carried, by title
 * then hash, each once. A post is read under the first publisher in its own order of carriers that
 * is watched, so the choice holds from one run to the next.
 */
function matchedOn(days: Awaited<ReturnType<typeof readDayPosts>>, watched: ReadonlySet<string>): Matched[] {
  const out = new Map<string, Matched>();
  for (const d of days) {
    for (const [hash, post] of Object.entries(d.posts)) {
      if (!Array.isArray(post.s) || !post.s.length || !post.u) continue;
      const publisherId = post.ps.find((p) => watched.has(p));
      if (!publisherId) continue;
      out.set(hash, { publisherId, hash, url: post.u, title: post.t, carriers: post.ps });
    }
  }
  return [...out.values()].sort((a, b) => a.title.localeCompare(b.title) || a.hash.localeCompare(b.hash));
}

/**
 * A post's record, if one was made under any publisher that still exists: the day's records first
 * (under any of its carriers), else by its hash (a record made on another day, or under a publisher
 * that no longer carries it here). So a post is never read twice, whoever carries it now and
 * whichever day it was counted on. A record left under a publisher since stopped (its clean up
 * still to come) doesn't count, so it never keeps a watched publisher from reading the post.
 */
async function recordOf(
  ctx: TenantContext,
  post: Matched,
  onDay: ReadonlyMap<string, ArticleState>,
  exists: (publisherId: string) => boolean,
  deps: PublisherReadDeps,
): Promise<ArticleState | null> {
  for (const p of post.carriers) {
    const st = onDay.get(publisherArticleId(p, post.hash));
    if (st && exists(st.publisherId)) return st;
  }
  return articleStateOfPost(ctx, post.hash, deps, (st) => exists(st.publisherId));
}

/**
 * The brand's matched posts waiting to be read, newest day first, at most `want`: from the last
 * QUEUE_DAYS days, of the watched publishers given. A day is read only when its counters hold posts
 * on the brand's subjects and its `readDone` mark (those counts per watched publisher) differs; a
 * day whose every such post is read, skipped or failed is marked done with that mark. A post with a record under any publisher that
 * carried it, made on any day, is that record's: it is never claimed under a second id.
 */
export async function queuedPosts(ctx: TenantContext, watching: readonly Pick<Publisher, "id">[], nowMs: number, want: number, deps: PublisherReadDeps = {}): Promise<QueuedPost[]> {
  return (await queueOf(ctx, watching, nowMs, want, deps)).posts;
}

/**
 * queuedPosts, saying too whether every matched post of the window is settled (read, failed or
 * skipped, none waiting for another try or held by a read now), so the brand can be marked idle.
 * `state`: the brand's state, when the caller read it already.
 */
export async function queueOf(
  ctx: TenantContext,
  watching: readonly Pick<Publisher, "id">[],
  nowMs: number,
  want: number,
  deps: PublisherReadDeps = {},
  opts: { state?: PublisherBrandState | null; existing?: ReadonlySet<string> } = {},
): Promise<{ posts: QueuedPost[]; settled: boolean }> {
  const ids = new Set(watching.map((p) => p.id));
  // The brand's publishers, any status: a record under one no longer here doesn't count. Unset: every record counts.
  const exists = (publisherId: string) => !opts.existing || opts.existing.has(publisherId);
  if (!ids.size || want <= 0) return { posts: [], settled: !ids.size };
  const days = lastDays(nowMs, QUEUE_DAYS).reverse();
  const inWindow = new Set(days);
  const [rows, state] = await Promise.all([
    readCounters(ctx, [...new Set(days.map((d) => d.slice(0, 7)))], deps),
    opts.state !== undefined ? Promise.resolve(opts.state) : readBrandState(ctx, deps).catch(() => null),
  ]);
  // Each day's posts on the brand's subjects, per watched publisher (every document of the day).
  const onByDay = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!inWindow.has(r.day)) continue;
    const day = onByDay.get(r.day) ?? new Map<string, number>();
    for (const [pid, c] of Object.entries(r.c)) if (ids.has(pid) && c.o) day.set(pid, (day.get(pid) ?? 0) + c.o);
    onByDay.set(r.day, day);
  }
  const before = state?.readDone ?? {};
  const done: Record<string, string> = Object.fromEntries(Object.entries(before).filter(([d]) => inWindow.has(d)));
  let changed = Object.keys(done).length !== Object.keys(before).length;
  const out: QueuedPost[] = [];
  // Posts looked at this run, by hash: an undated post may be counted on two days.
  const seen = new Set<string>();
  let open = false;
  for (const day of days) {
    if (out.length >= want) {
      open = true;
      break;
    }
    const on = readDoneMark(onByDay.get(day));
    if (!on || done[day] === on) continue;
    const posts = matchedOn(await readDayPosts(ctx, [day], deps), ids);
    const states = new Map((await articleStatesOnDay(ctx, day, deps)).map((s) => [s.id, s]));
    let left = false;
    for (const post of posts) {
      // Already queued or waiting from a newer day this run: not settled until its record is.
      if (seen.has(post.hash)) {
        left = true;
        continue;
      }
      const onThisDay = post.carriers.some((p) => states.has(publisherArticleId(p, post.hash)));
      if (!onThisDay && out.length >= want) {
        left = true;
        continue;
      }
      const st = await recordOf(ctx, post, states, exists, deps);
      // Settled (on this day or a newer one): an older day's copy finds the same record and stays done.
      if (st && SETTLED.has(st.status)) continue;
      // Another carrier's record waits for another try: it is read under that one, while it is watched.
      if (st && !ids.has(st.publisherId)) continue;
      seen.add(post.hash);
      left = true;
      if (st && !claimable(st, nowMs)) continue;
      if (out.length < want) {
        const { carriers: _carriers, ...queued } = post;
        out.push({ ...queued, publisherId: st?.publisherId ?? post.publisherId, day });
      }
    }
    if (left) open = true;
    else if (done[day] !== on) {
      done[day] = on;
      changed = true;
    }
  }
  if (changed) await patchBrandState(ctx, { readDone: done }, deps).catch(() => undefined);
  return { posts: out, settled: !open && out.length === 0 };
}

/** The brand map, as one article sees it: the subjects and situations near it on a moved map, else all of it. */
async function mapFor(ctx: TenantContext, text: string, deps: PublisherReadDeps): Promise<ArticleMap | null> {
  const map = await (deps.loadMap ?? ((c) => decidedBrandMap(c, deps.db)))(ctx).catch(() => null);
  if (!map) return null;
  if (isBrandMapScaleEnabled() && map.moved) {
    const near = deps.mapNear ?? ((c, m, t) => articleMapAtScale(c, m, { ask: { text: t } }, { db: deps.db }));
    return near(ctx, map, text).catch(() => null);
  }
  return projectArticleMap(map);
}

/**
 * What the brand map offers one publisher article, with the watched competitors' names among the
 * other names, so a competitor the press names is found in the text by code. The publication's own
 * name is never one of them, nor the brand's.
 */
export async function publisherCandidates(
  ctx: TenantContext,
  p: Pick<Publisher, "name">,
  brandName: string,
  text: string,
  competitors: readonly string[],
  deps: PublisherReadDeps = {},
): Promise<ReadCandidates> {
  const map = await mapFor(ctx, text.slice(0, 2000), deps);
  const cand = candidatesFrom(map, { brandName, competitorNameId: null, competitorName: p.name });
  const skip = new Set([lower(p.name), ...cand.ownNames.map(lower)]);
  const others = competitors.filter((n) => n.trim() && !skip.has(lower(n)));
  return { ...cand, otherNames: [...new Set([...cand.otherNames, ...others])] };
}

/** What a read keeps of the reader's findings: the article's fields, never a new topic (subjects come from the brand map). */
function keptOf(found: ArticleFindings): Partial<PublisherArticle> {
  return {
    summary: found.summary,
    question: found.question,
    angle: found.angle,
    format: found.format,
    stage: found.stage,
    subjectIds: found.subjectIds,
    situationIds: found.situationIds,
    audienceIds: found.audienceIds,
    reader: found.reader,
    points: (found.points ?? []).slice(0, ARTICLE.POINTS),
    stats: found.stats.slice(0, ARTICLE.STATS),
    sources: found.sources.slice(0, ARTICLE.SOURCES),
    links: found.links.slice(0, ARTICLE.LINKS),
    asks: found.asks.slice(0, ARTICLE.ASKS),
    mentions: {
      you: found.mentions.you.slice(0, ARTICLE.NAMES),
      others: found.mentions.others.slice(0, ARTICLE.NAMES),
      products: found.mentions.products.slice(0, ARTICLE.NAMES),
    },
  };
}

/**
 * After a read is kept: its meaning goes into brand search under the `publisher` kind, found only
 * when named (src/lib/publishers/articleIndex.ts). Adding the publisher is counted once (AI
 * credits), at its first article read, by a stamp on the publisher made whatever the credits switch
 * says, so a publisher read before credits were on is never counted later. And the read is counted
 * made (LOOPS_ENABLED, learning loops step 5). Never throws: the read is kept whatever happens here.
 */
async function afterRead(ctx: TenantContext, p: Publisher, done: PublisherArticle, deps: PublisherReadDeps, nowIso: string): Promise<void> {
  await indexPublisherArticle(ctx, p, done, { search: deps.search, embedSearch: deps.embed }).catch(() => false);
  try {
    const stamped = await forTenant(ctx, deps.db).publishers.claim(p.id, (cur) => (cur.firstArticleReadAt ? null : { firstArticleReadAt: nowIso }));
    if (stamped && isAiCreditsEnabled()) await countAction(ctx, "add_publisher", 1, { db: deps.db, now: () => new Date(nowIso) });
  } catch (err) {
    console.warn(`[publishers] ${ctx.tenantId}/${p.id} first read not counted: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
  }
  await countMade(ctx, "publisher_articles", (await learnedFor(ctx, "publisher_articles").catch(() => null))?.stamp ?? { unstamped: "loops_off" }, { type: "publisher", db: deps.db }).catch(
    () => undefined,
  );
}

export type ReadOutcome = "read" | "again" | "skipped" | "failed";

/** Read one claimed article and save what it found. */
export async function readOnePublisherArticle(
  ctx: TenantContext,
  p: Publisher,
  a: PublisherArticle,
  leaseId: string,
  brandName: string,
  deadlineMs: number,
  deps: PublisherReadDeps = {},
  run: { competitors?: Promise<string[]> } = {},
): Promise<ReadOutcome> {
  const clock = deps.clock ?? Date.now;
  const now = new Date(clock());
  const month = monthOf(now.getTime());
  const store = { db: deps.db, clock };
  const timeLeft = () => deadlineMs - clock() - SAVE_MS;
  const stop = async (patch: Partial<PublisherArticle>, outcome: ReadOutcome): Promise<ReadOutcome> => {
    await finishPublisherArticle(ctx, a.id, leaseId, patch, store);
    return outcome;
  };
  // Found nothing worth keeping: once more later, else failed. A model call counts against the month.
  const notRead = (problem: PublisherArticleProblem, modelCalled: boolean) => {
    const last = a.attempts >= ARTICLE.ATTEMPTS;
    return stop({ ...(last ? { status: "failed" as const, problem } : tryAgain(problem)), ...(modelCalled ? { readMonth: month } : {}) }, last ? "failed" : "again");
  };
  // A page that only lists other posts (a category or tag page) is no article: skipped.
  const listing = (readBy: PublisherReader) => stop({ status: "skipped", problem: "listing", readBy, readMonth: month, version: PUBLISHER_READER_VERSION }, "skipped");
  // Stopped watching while this read ran: its record goes, and nothing goes into brand search.
  // A failed look counts as still there, so a passing failure never deletes a read.
  const stillThere = async () => Boolean(await forTenant(ctx, deps.db).publishers.getById(p.id).catch(() => true));
  const save = async (readBy: PublisherReader, found: ArticleFindings, extra: Partial<PublisherArticle>): Promise<ReadOutcome> => {
    if (!(await stillThere())) {
      await finishPublisherArticle(ctx, a.id, leaseId, { status: "skipped", problem: "removed" }, store);
      await deletePublisherArticle(ctx, a.id, store);
      return "skipped";
    }
    const done = await finishPublisherArticle(
      ctx,
      a.id,
      leaseId,
      { status: "read", problem: null, readBy, readAt: now.toISOString(), readMonth: month, version: PUBLISHER_READER_VERSION, ...keptOf(found), ...extra },
      store,
    );
    if (!done) return "failed";
    await afterRead(ctx, p, done, deps, now.toISOString());
    // Stopped watching while it was saved or indexed: its articles and their entries go now.
    if (!(await stillThere())) {
      await removePublisherArticlesOrLater(ctx, p.id, { db: deps.db, search: deps.search, embedSearch: deps.embed });
      return "skipped";
    }
    return "read";
  };
  const title = (fallback: string) => (a.title || cleanTitle(fallback, [p.name, p.site])).slice(0, LIMITS.TITLE);
  const usage = deps.articleUsage ?? aiUsage(ctx, "publisher_articles", { db: deps.db });
  // Each model call is one read on the meter, found or not, and on the brand's own count for its cap.
  const counted = async () => {
    await countBrandRead(ctx, month, deps).catch((err: unknown) => console.warn(`[publishers] ${ctx.tenantId} read not counted on its state: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`));
    await usageMeter(ctx, "publisher_reads", "publisher_articles", { db: deps.db, now: () => new Date(clock()) }).record(1);
  };
  const names = () => (run.competitors ??= (deps.competitorNames ?? ((c) => watchedCompetitorNames(c, { db: deps.db })))(ctx).catch(() => []));

  if (p.reader === "google") {
    // The Google reader went off since the queue was made: put the post back, this try not counted.
    if (!googleReaderReady(deps)) return stop({ status: "reading", problem: null, attempts: Math.max(0, a.attempts - 1) }, "again");
    const cand = await publisherCandidates(ctx, p, brandName, a.title, await names(), deps);
    const found = await readArticleWithGoogle(a.url, cand, { name: p.name, timeoutMs: Math.max(1, timeLeft()), usage, promptId: "publishers.read_article_google" }, deps);
    await counted();
    if (!found) return notRead("no_answer", true);
    if (found.format === "listing") return listing("google");
    return save("google", found, { title: title(a.title) });
  }

  let origin: string;
  try {
    origin = new URL(a.url).origin;
  } catch {
    return stop({ status: "skipped", problem: "unreachable" }, "skipped");
  }
  const robots = await robotsFor(origin, deps);
  if (!mayFetch(robots, a.url)) return stop({ status: "skipped", problem: "blocked" }, "skipped");
  const got = await fetchHtml(a.url, (f) => readArticlePage(f.text, f.url, p.site, now), deps);
  if (!got.ok) {
    if (got.reason === "not_found") return stop({ status: "skipped", problem: "removed" }, "skipped");
    return notRead(got.reason === "turned_away" ? "turned_away" : "unreachable", false);
  }
  const page = got.value;
  if (page.words < MIN_ARTICLE_WORDS) return stop({ status: "skipped", problem: "not_an_article", words: page.words }, "skipped");
  const cand = await publisherCandidates(ctx, p, brandName, [page.title, page.description, ...page.headings].join("\n"), await names(), deps);
  // The publishers' own prompt, and always its main points, whatever COMPETITOR_COVERAGE_ENABLED says.
  const found = await readArticle(page, cand, { name: p.name, timeoutMs: Math.max(1, timeLeft()), usage, promptId: "publishers.read_article", points: true }, deps);
  await counted();
  if (!found) return notRead("no_answer", true);
  if (found.format === "listing") return listing("direct");
  return save("direct", found, {
    title: title(page.title),
    publishedAt: page.trust.publishedAt,
    words: page.words,
    headings: page.headings.slice(0, ARTICLE.HEADINGS),
  });
}

/**
 * One run's reads, across the brands given (those that may use Publishers and Publisher articles,
 * in the run's order), LOOKS_AT_ONCE brands at a time: each brand's waiting posts while it has reads
 * left this month, claimed and started side by side, READS_PER_TICK at most, each only with
 * MIN_LEFT_MS of the run to go. A brand that had nothing to read when it last looked, and whose
 * publishers haven't moved since (its state's readIdle is its postsMark), costs one small read and
 * is passed over, but for one tick in IDLE_LOOK_EVERY of its own. Never throws: one brand's failure
 * never stops the rest.
 */
export async function runPublisherReads(tenants: readonly Tenant[], opts: { deadlineMs: number }, deps: PublisherReadDeps = {}): Promise<PublisherReadsResult> {
  const result: PublisherReadsResult = { brands: 0, idle: 0, queued: 0, started: 0, read: 0, again: 0, skipped: 0, failed: 0 };
  if (!isPublisherArticlesEnabled()) return result;
  const clock = deps.clock ?? Date.now;
  const store = { db: deps.db, clock };
  const reads: Array<Promise<void>> = [];
  // Reads claimed or being claimed: taken before each claim, so brands looked at side by side never start more than READS_PER_TICK.
  let slots = 0;
  const full = () => slots >= READS_PER_TICK || opts.deadlineMs - clock() < MIN_LEFT_MS;

  const look = async (t: Tenant) => {
    if (full()) return;
    const ctx = ctxOf(t);
    try {
      const nowMs = clock();
      // One small read: a brand whose publishers haven't moved since it last had nothing to read is idle.
      const state = await readBrandState(ctx, deps).catch(() => null);
      if (state?.postsMark && state.readIdle === state.postsMark && !isReadLookTick(t.id, nowMs)) {
        result.idle += 1;
        return;
      }
      result.brands += 1;
      const markIdle = async () => {
        if (state?.postsMark && state.readIdle !== state.postsMark) await patchBrandState(ctx, { readIdle: state.postsMark }, deps).catch(() => undefined);
      };
      const used = Math.max(await publisherReadsThisMonth(ctx, store), state?.readsByMonth[monthOf(nowMs)] ?? 0);
      const capLeft = monthlyLimit(t, "publisher_articles") - used;
      if (capLeft <= 0) return markIdle();
      const all = await readersOf(ctx, deps);
      const watching = readablePublishers(all, deps);
      if (!watching.length) return markIdle();
      const want = Math.min(READS_PER_TICK, capLeft);
      // A little more than there is room for: one taken by another run meanwhile leaves the next.
      const { posts: queue, settled } = await queueOf(ctx, watching, nowMs, want + 2, deps, { state, existing: new Set(all.map((p) => p.id)) });
      result.queued += queue.length;
      if (settled) return markIdle();
      const run: { competitors?: Promise<string[]> } = {};
      let here = 0;
      for (const post of queue) {
        if (full() || here >= want) break;
        slots += 1;
        const leaseId = randomUUID();
        // Its publisher may have been stopped since the list was read: no record is made for one that is gone.
        const there = await forTenant(ctx, deps.db).publishers.getById(post.publisherId).catch(() => null);
        const mine = there ? await claimPublisherArticle(ctx, post, leaseId, store).catch(() => null) : null;
        if (!mine) {
          slots -= 1;
          continue;
        }
        here += 1;
        result.started += 1;
        const p = watching.find((x) => x.id === post.publisherId)!;
        const deadline = Math.min(opts.deadlineMs, clock() + READ_MS);
        reads.push(
          readOnePublisherArticle(ctx, p, mine, leaseId, t.tenantName ?? "", deadline, deps, run)
            .then((outcome) => {
              result[outcome] += 1;
            })
            .catch((err: unknown) => {
              result.failed += 1;
              console.warn(`[publishers] ${t.id} article ${mine.id} read failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
            }),
        );
      }
    } catch (err) {
      console.warn(`[publishers] tenant ${t.id} (${t.region}) reads failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  };

  await eachLimited(tenants.slice(0, BRANDS_PER_RUN), LOOKS_AT_ONCE, look);
  await Promise.all(reads);
  return result;
}
