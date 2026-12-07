import { forTenant } from "@/lib/tenant";
import { TenantIsolationError } from "@/lib/tenant/errors";
import { readBrandState } from "./brandState";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import {
  parsePublisherArticle,
  PUBLISHER_ARTICLE_LIMITS as LIMITS,
  publisherArticleId,
  type PublisherArticle,
  type PublisherArticleProblem,
} from "@/lib/types/publisher";

/**
 * Publisher articles' storage (PUBLISHER_ARTICLES_ENABLED), all through forTenant(ctx): one record
 * per post read, `pa_<publisherId>_<postHash>`, made when the post is claimed. The id is the same
 * for the same post every time, so the record is its own lease: two runs that claim it at once make
 * it once, and a post already read is never read again.
 *
 * A record is `reading` while a read holds it, and stays `reading` with no lease when a read failed
 * in a way worth one more try; then `read`, `failed` or `skipped`. Every query here is an equality
 * on one or two fields beside the brand, so none needs a composite index. Totals are worked out
 * from the records when asked, never stored, so two runs can't lose a count. Kept apart from
 * competitor articles: nothing here reads or writes a competitor list.
 */

export interface ArticleStoreDeps {
  db?: FirestoreLike;
  now?: () => Date;
  clock?: () => number;
}

/** Records read for one month's totals at most: above any plan's reads, with failed and skipped reads beside them. */
export const MONTH_ROWS = 1_000;
/** Records of one day looked at, at most. */
const DAY_ROWS = 500;
/** One publisher's records removed or listed at most in one go. */
const PUBLISHER_ROWS = 5_000;

const repoOf = (ctx: TenantContext, deps: ArticleStoreDeps) => forTenant(ctx, deps.db).publisherArticles;
export const nowMsOf = (deps: ArticleStoreDeps): number => (deps.clock ? deps.clock() : (deps.now ?? (() => new Date()))().getTime());
const isoOf = (ms: number) => new Date(ms).toISOString();

/** "2026-12": the month a read counts against. */
export const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);

/** The months back from the month of `ms`, this month first: `n` of them. */
export function monthsBack(ms: number, n: number): string[] {
  const d = new Date(ms);
  return Array.from({ length: n }, (_, i) => monthOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)));
}

/** A post as the queue gives it: what a new record starts from. */
export interface QueuedPost {
  publisherId: string;
  hash: string;
  day: string;
  url: string;
  title: string;
}

function blank(post: QueuedPost, nowIso: string): Omit<PublisherArticle, "id" | "tenantId"> {
  return {
    publisherId: post.publisherId,
    hash: post.hash,
    day: post.day,
    url: post.url,
    title: post.title,
    status: "reading",
    problem: null,
    attempts: 0,
    leaseUntil: null,
    leaseId: null,
    readBy: null,
    readAt: null,
    readMonth: null,
    version: 0,
    publishedAt: null,
    words: 0,
    headings: [],
    summary: "",
    question: "",
    angle: "",
    format: null,
    stage: null,
    subjectIds: [],
    situationIds: [],
    audienceIds: [],
    reader: { roles: [], companies: "", pains: [] },
    points: [],
    stats: [],
    sources: [],
    links: [],
    asks: [],
    mentions: { you: [], others: [], products: [] },
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Take a post to read: its record is made now, held under `leaseId` (attempt 1), or one whose read
 * failed with a try left, or stopped part way, is taken again (its next attempt). Null when another
 * run holds it, or it was read, failed or skipped already. A record that stopped part way on its
 * last try is failed here, so it never waits for ever.
 */
export async function claimPublisherArticle(ctx: TenantContext, post: QueuedPost, leaseId: string, deps: ArticleStoreDeps = {}): Promise<PublisherArticle | null> {
  const nowMs = nowMsOf(deps);
  const nowIso = isoOf(nowMs);
  const lease = { status: "reading" as const, leaseId, leaseUntil: isoOf(nowMs + LIMITS.LEASE_MS), updatedAt: nowIso };
  try {
    const { doc } = await repoOf(ctx, deps).upsert(
      publisherArticleId(post.publisherId, post.hash),
      () => ({ ...blank(post, nowIso), ...lease, attempts: 1 }),
      (cur) => {
        const a = parsePublisherArticle(cur);
        if (!a || a.status !== "reading") return null;
        if (a.leaseUntil && Date.parse(a.leaseUntil) > nowMs) return null;
        if (a.attempts >= LIMITS.ATTEMPTS) return { status: "failed", problem: a.problem ?? "no_answer", leaseId: null, leaseUntil: null, updatedAt: nowIso };
        return { ...lease, attempts: a.attempts + 1 };
      },
    );
    const got = parsePublisherArticle(doc);
    return got && got.status === "reading" && got.leaseId === leaseId ? got : null;
  } catch (err) {
    // An id another brand holds can't be made here (publisher ids are each brand's own, so it never is).
    if (err instanceof TenantIsolationError) return null;
    throw err;
  }
}

/** Save what a read found, only while this run still holds the article. */
export async function finishPublisherArticle(
  ctx: TenantContext,
  id: string,
  leaseId: string,
  patch: Partial<Omit<PublisherArticle, "id" | "tenantId" | "leaseId" | "leaseUntil" | "publisherId" | "hash">>,
  deps: ArticleStoreDeps = {},
): Promise<PublisherArticle | null> {
  const nowIso = isoOf(nowMsOf(deps));
  const saved = await repoOf(ctx, deps).claim(id, (cur) => (cur.status === "reading" && cur.leaseId === leaseId ? { ...patch, leaseId: null, leaseUntil: null, updatedAt: nowIso } : null));
  return saved ? parsePublisherArticle(saved) : null;
}

/** A read that failed with a try left: it waits, with no lease, for the next run. */
export function tryAgain(problem: PublisherArticleProblem): Pick<PublisherArticle, "status" | "problem"> {
  return { status: "reading", problem };
}

/** The records read this calendar month (each was a model call). */
export async function publisherReadsThisMonth(ctx: TenantContext, deps: ArticleStoreDeps = {}): Promise<number> {
  return repoOf(ctx, deps).count([["readMonth", "==", monthOf(nowMsOf(deps))]]);
}

/**
 * The reads used this calendar month, against the brand's cap (src/lib/plans/limits.ts
 * publisher_articles): the larger of this month's records and the count kept on the brand's state,
 * which stopping watching a publisher (deleting its records) never takes back.
 */
export async function publisherReadsUsed(ctx: TenantContext, deps: ArticleStoreDeps = {}): Promise<number> {
  const [records, state] = await Promise.all([publisherReadsThisMonth(ctx, deps), readBrandState(ctx, deps).catch(() => null)]);
  return Math.max(records, state?.readsByMonth[monthOf(nowMsOf(deps))] ?? 0);
}

/** Where one record stands, as the queue reads it. */
export type ArticleState = Pick<PublisherArticle, "id" | "publisherId" | "hash" | "status" | "attempts" | "leaseUntil">;

const STATE_FIELDS = ["publisherId", "hash", "status", "attempts", "leaseUntil"] as const;

/** The records made for one day's posts: one equality query, a few fields each. */
export async function articleStatesOnDay(ctx: TenantContext, day: string, deps: ArticleStoreDeps = {}): Promise<ArticleState[]> {
  const rows = await repoOf(ctx, deps).findFields(STATE_FIELDS, { where: [["day", "==", day]], limit: DAY_ROWS });
  return rows.flatMap((r) => {
    const a = parsePublisherArticle({ ...r, tenantId: ctx.tenantId });
    return a ? [{ id: a.id, publisherId: a.publisherId, hash: a.hash, status: a.status, attempts: a.attempts, leaseUntil: a.leaseUntil }] : [];
  });
}

/**
 * A post's record under any publisher, by its hash (one equality query): a post counted on another
 * day, or carried by another publisher, than the one its record was made for. A settled record
 * (read, failed or skipped) comes first, should an older copy have made two. `keep`: the records
 * that count (the caller leaves out those of publishers that are gone). Null when there is none.
 */
export async function articleStateOfPost(ctx: TenantContext, hash: string, deps: ArticleStoreDeps = {}, keep: (st: ArticleState) => boolean = () => true): Promise<ArticleState | null> {
  const rows = await repoOf(ctx, deps).findFields(STATE_FIELDS, { where: [["hash", "==", hash]], limit: 10 });
  const states = rows.flatMap((r) => {
    const a = parsePublisherArticle({ ...r, tenantId: ctx.tenantId });
    return a ? [{ id: a.id, publisherId: a.publisherId, hash: a.hash, status: a.status, attempts: a.attempts, leaseUntil: a.leaseUntil }] : [];
  }).filter(keep);
  return states.find((st) => st.status !== "reading") ?? states[0] ?? null;
}

/** One record's state by id (a post counted on another day than the one its record was made on), or null. */
export async function articleState(ctx: TenantContext, id: string, deps: ArticleStoreDeps = {}): Promise<ArticleState | null> {
  const a = parsePublisherArticle(await repoOf(ctx, deps).getById(id));
  return a ? { id: a.id, publisherId: a.publisherId, hash: a.hash, status: a.status, attempts: a.attempts, leaseUntil: a.leaseUntil } : null;
}

/** What the screens and Vizzy show of a read article: never its links, asks or headings. */
export const SHOWN_FIELDS = [
  "publisherId",
  "status",
  "title",
  "url",
  "day",
  "readAt",
  "readMonth",
  "publishedAt",
  "question",
  "points",
  "stats",
  "mentions",
] as const satisfies ReadonlyArray<keyof PublisherArticle>;
export type ShownArticle = Pick<PublisherArticle, "id" | (typeof SHOWN_FIELDS)[number]>;

const shown = (ctx: TenantContext, rows: Array<Record<string, unknown>>): ShownArticle[] =>
  rows.flatMap((r) => {
    const a = parsePublisherArticle({ ...r, tenantId: ctx.tenantId });
    return a && a.status === "read" ? [a] : [];
  });

/** Newest first: by the day its post was counted on, then when it was read. */
export const newestRead = (a: Pick<PublisherArticle, "day" | "readAt" | "id">, b: Pick<PublisherArticle, "day" | "readAt" | "id">): number =>
  b.day.localeCompare(a.day) || (b.readAt ?? "").localeCompare(a.readAt ?? "") || a.id.localeCompare(b.id);

/** The brand's articles read in these months ("YYYY-MM"), newest first: one equality query a month, only what is shown. */
export async function readArticlesIn(ctx: TenantContext, months: readonly string[], deps: ArticleStoreDeps = {}): Promise<ShownArticle[]> {
  const repo = repoOf(ctx, deps);
  const rows = await Promise.all([...new Set(months)].map((m) => repo.findFields(SHOWN_FIELDS, { where: [["readMonth", "==", m]], limit: MONTH_ROWS })));
  return shown(ctx, rows.flat() as Array<Record<string, unknown>>).sort(newestRead);
}

/** One publisher's articles read in these months, newest first: two equalities a month, only what is shown. */
export async function publisherReadArticlesIn(ctx: TenantContext, publisherId: string, months: readonly string[], deps: ArticleStoreDeps = {}): Promise<ShownArticle[]> {
  const repo = repoOf(ctx, deps);
  const rows = await Promise.all(
    [...new Set(months)].map((m) => repo.findFields(SHOWN_FIELDS, { where: [["publisherId", "==", publisherId], ["readMonth", "==", m]], limit: MONTH_ROWS })),
  );
  return shown(ctx, rows.flat() as Array<Record<string, unknown>>).sort(newestRead);
}

/** The ids of a publisher's records, and of those read (each has an entry in brand search): one equality query. */
export async function publisherArticleIds(ctx: TenantContext, publisherId: string, deps: ArticleStoreDeps = {}): Promise<{ all: string[]; read: string[] }> {
  const rows = await repoOf(ctx, deps).findFields(["status"], { where: [["publisherId", "==", publisherId]], limit: PUBLISHER_ROWS });
  return { all: rows.map((r) => r.id), read: rows.filter((r) => r.status === "read").map((r) => r.id) };
}

/** Read records brand search's check reads a page at a time, and the most pages it reads. */
const SEARCH_PAGE = 500;
const SEARCH_PAGES = 10;

/** What brand search keeps of a read article (publisherArticleSource): never its quotes, links or asks. */
export type SearchableArticle = Pick<PublisherArticle, "id" | "publisherId" | "title" | "summary" | "question" | "angle">;

/**
 * Every article the brand has read, for brand search's scheduled check on the family turn (ADR-0025,
 * 4 Dec addendum): by equality on the status, paged by id, so no composite index, reading only what
 * the search source needs. Past SEARCH_PAGES pages it throws: the kind isn't read in full, so the
 * check removes none of it.
 */
export async function readArticlesForSearch(ctx: TenantContext, deps: ArticleStoreDeps = {}): Promise<SearchableArticle[]> {
  const repo = repoOf(ctx, deps);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const out: SearchableArticle[] = [];
  let after: string | null = null;
  for (let page = 0; page < SEARCH_PAGES; page += 1) {
    const rows: Array<Pick<PublisherArticle, "id" | "publisherId" | "status" | "title" | "summary" | "question" | "angle">> = await repo.findFields(
      ["publisherId", "status", "title", "summary", "question", "angle"],
      { where: [["status", "==", "read"]], orderBy: [["__name__", "asc"]], ...(after ? { startAfter: [after] } : {}), limit: SEARCH_PAGE },
    );
    for (const r of rows) {
      if (r.status !== "read" || typeof r.publisherId !== "string" || !r.publisherId) continue;
      out.push({ id: r.id, publisherId: r.publisherId, title: text(r.title), summary: text(r.summary), question: text(r.question), angle: text(r.angle) });
    }
    if (rows.length < SEARCH_PAGE) return out;
    after = rows[rows.length - 1]!.id;
  }
  throw new Error("publisher_articles_too_many");
}

/** One record goes (a read whose publisher was stopped meanwhile). */
export async function deletePublisherArticle(ctx: TenantContext, id: string, deps: ArticleStoreDeps = {}): Promise<void> {
  await repoOf(ctx, deps).delete(id).catch(() => undefined);
}

/** Stop watching: every record of a publisher goes. Returns how many went. */
export async function deletePublisherArticles(ctx: TenantContext, publisherId: string, deps: ArticleStoreDeps = {}): Promise<number> {
  return repoOf(ctx, deps).deleteWhere([["publisherId", "==", publisherId]]);
}
