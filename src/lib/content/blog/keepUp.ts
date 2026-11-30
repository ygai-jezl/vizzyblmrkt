import { monthOf } from "@/lib/competitors/articles";
import { listCompetitors } from "@/lib/competitors/store";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { CompetitorArticle } from "@/lib/types/competitor";
import type { FreshnessWatchDoc } from "@/lib/types/freshness";
import { textKey } from "./brief";
import { isDayOnly } from "./dates";
import type { LiveArticle } from "./freshnessPages";
import { outlineArticle } from "./outline";

/**
 * Keep up with them (REFRESH_THEIR_POINTS_ENABLED): in the freshness watch's daily look at a brand,
 * the competitor articles read since its last look that answer a question one of its live articles
 * answers. Only articles read for their points (reader version 4, with points) count, and only
 * ones published since the last look (else found since, when they have no date; never by when we
 * read them, which a read again keeps as it was). The first look after the switch goes on only
 * notes the time, so nothing written before then is ever raised.
 */

export const KEEP_UP = {
  /** Competitor articles a brand's look compares, at most, a day. */
  PER_DAY: 5,
  /** Live articles of the brand's each competitor article is compared with, at most. */
  OURS_PER_THEIRS: 3,
  /**
   * Their articles are often found days after they are published (a news page is checked weekly),
   * so the look also counts ones published this long before it, never before the first look; each
   * is compared with a live article once (`seen` on the article).
   */
  LAG_DAYS: 8,
  /** Months read back, at most (this one, and those back to the window's start). */
  MAX_MONTHS: 3,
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
 * on the first look after the switch goes on, which only notes the time. Pure.
 */
export function lookSince(prior: LookRecord | undefined, now: Date): string | null {
  if (!prior) return null;
  const from = msOf(prior.from);
  const last = msOf(prior.lookedAt) ?? from;
  if (from === null || last === null) return null;
  return new Date(Math.min(now.getTime(), Math.max(from, last - KEEP_UP.LAG_DAYS * DAY_MS))).toISOString();
}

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
  const after = msOf(since) ?? now.getTime();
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
    const ms = msOf(day);
    if (ms === null || ms < after || ms > now.getTime() + DAY_MS) continue;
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

const wordsIn = (s: string) => new Set(textKey(s).split(" ").filter((w) => w.length > 2));

/** How many words two texts share, over the words in either: 0 to 1. Pure. */
function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/**
 * The brand's live articles on the same subject as a competitor article, nearest in words first
 * (their title and question against ours and our main question), OURS_PER_THEIRS at most. Only
 * articles with a freshness record: one the watch hasn't given a clock yet waits for the next look. Pure.
 */
export function matchOurs(theirs: Pick<TheirNewArticle, "subjectIds" | "title" | "question">, ours: readonly LiveArticle[]): LiveArticle[] {
  if (!theirs.subjectIds.length) return [];
  const subjects = new Set(theirs.subjectIds);
  const words = wordsIn(`${theirs.title} ${theirs.question}`);
  return ours
    .filter((a) => a.hub.blog?.freshness && a.plan.blog?.subjectId && subjects.has(a.plan.blog.subjectId))
    .map((a, i) => ({ a, i, score: overlap(words, wordsIn(`${outlineArticle(a.hub.body).title ?? ""} ${a.plan.blog?.primaryQuestion ?? ""} ${a.plan.name}`)) }))
    .sort((x, y) => y.score - x.score || x.i - y.i)
    .slice(0, KEEP_UP.OURS_PER_THEIRS)
    .map((x) => x.a);
}
