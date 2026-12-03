import type { Publisher, PublisherFeedKind, PublisherProblem, PublisherStatus } from "@/lib/types/publisher";
import type { DayPost, PublisherCount } from "./days";
import { figureFrom, GOOGLE_NOTE, learningText, PROBLEM_TEXT, STATUS_LABEL } from "./words";

/**
 * What the Publishers tab and a publisher's page show, worked out from the stored publisher and
 * this month's day counters. Pure and client safe (type only imports).
 */

export interface PublisherSummary {
  id: string;
  name: string;
  address: string;
  site: string;
  status: PublisherStatus;
  statusText: string;
  problem: PublisherProblem | null;
  problemText: string | null;
  /** "learning, 12 days left", or null once it has 30 days of its own. */
  learning: string | null;
  feedUrl: string | null;
  feedKind: PublisherFeedKind;
  readThroughGoogle: string | null;
  /** Every post this month, sorted by subject or not yet. */
  postsThisMonth: number;
  /** Of those sorted by subject, on at least one of the brand's. */
  onSubjectsThisMonth: number;
  /** Not sorted by subject yet (they count once they are). */
  pendingThisMonth: number;
  /** Of all its posts, those that waited too long to be sorted, and never will be. */
  unsortable: number;
  lastCheckAt: string | null;
  nextCheckAt: string | null;
  /**
   * From its articles read this month (PUBLISHER_ARTICLES_ENABLED): how many, how many name you,
   * and the watched competitors they name most, with how many name each. Absent with the switch off.
   */
  articles?: PublisherArticlesMonth;
}

export interface PublisherArticlesMonth {
  read: number;
  namesYou: number;
  competitors: Array<{ name: string; times: number }>;
}

/** One article read, as a publisher's page shows it: never its links or its words beyond its question and our points. */
export interface WroteArticle {
  id: string;
  title: string;
  url: string;
  day: string;
  question: string;
  points: string[];
  /** Its figures, each with where it comes from: "their own research", "from example.org" or "no source named". */
  figures: Array<{ figure: string; about: string; from: string }>;
  /** It names your brand. */
  namesYou: boolean;
  /** The other names it gives (competitors among them). */
  names: string[];
}

export interface PublisherDetail extends PublisherSummary {
  /** Subjects with the most posts this month, most first, by name. */
  topSubjects: Array<{ id: string; name: string; posts: number }>;
  /** The latest posts, newest day first, each with the names of the subjects it is about (null while it waits to be sorted). */
  latest: Array<{ hash: string; day: string; title: string; url: string; subjects: string[] | null }>;
  /** What they wrote (PUBLISHER_ARTICLES_ENABLED): the articles read, newest first. Absent with the switch off. */
  wrote?: WroteArticle[];
}

const NO_COUNT: PublisherCount = { posts: 0, onSubjects: 0, pending: 0, bySubject: {} };

export function summaryOf(p: Publisher, count: PublisherCount | undefined, nowMs: number): PublisherSummary {
  const c = count ?? NO_COUNT;
  return {
    id: p.id,
    name: p.name,
    address: p.address,
    site: p.site,
    status: p.status,
    statusText: STATUS_LABEL[p.status],
    problem: p.problem,
    problemText: p.problem ? PROBLEM_TEXT[p.problem] : null,
    learning: p.status === "watching" ? learningText(p.learningUntil, nowMs) : null,
    feedUrl: p.feedUrl,
    feedKind: p.feedKind,
    readThroughGoogle: p.reader === "google" ? GOOGLE_NOTE : null,
    postsThisMonth: c.posts + c.pending,
    onSubjectsThisMonth: c.onSubjects,
    pendingThisMonth: c.pending,
    unsortable: p.dropped,
    lastCheckAt: p.lastCheckAt,
    nextCheckAt: p.status === "watching" ? p.nextCheckAt : null,
  };
}

/** A subject's name on the brand map; a subject since removed shows as "A removed subject". */
const nameOf = (names: ReadonlyMap<string, string>, id: string) => names.get(id) ?? "A removed subject";

export function detailOf(
  p: Publisher,
  count: PublisherCount | undefined,
  latest: readonly DayPost[],
  subjectNames: ReadonlyMap<string, string>,
  nowMs: number,
  top: ReadonlyArray<{ id: string; posts: number }>,
): PublisherDetail {
  return {
    ...summaryOf(p, count, nowMs),
    topSubjects: top.map((t) => ({ id: t.id, name: nameOf(subjectNames, t.id), posts: t.posts })),
    latest: latest.map((x) => ({ hash: x.hash, day: x.day, title: x.title, url: x.url, subjects: x.subjects === null ? null : x.subjects.map((s) => nameOf(subjectNames, s)) })),
  };
}

/** One article read, as its publisher's page shows it. Pure. */
export function wroteOf(a: { id: string; title: string; url: string; day: string; question: string; points: string[]; stats: Array<{ figure: string; about: string; theirOwn: boolean; source: { domain: string } | null }>; mentions: { you: string[]; others: string[] } }): WroteArticle {
  return {
    id: a.id,
    title: a.title,
    url: a.url,
    day: a.day,
    question: a.question,
    points: a.points,
    figures: a.stats.map((s) => ({ figure: s.figure, about: s.about, from: figureFrom(s) })),
    namesYou: a.mentions.you.length > 0,
    names: a.mentions.others,
  };
}

/**
 * Each publisher's month from its articles read (PUBLISHER_ARTICLES_ENABLED): how many, how many name
 * you, and the watched competitors named most (by how many articles name each, then by name), `top`
 * at most. Pure.
 */
export function articlesMonthOf(
  read: ReadonlyArray<{ publisherId: string; mentions: { you: string[]; others: string[] } }>,
  competitors: readonly string[],
  top = 3,
): Record<string, PublisherArticlesMonth> {
  const watched = new Map(competitors.map((c) => [c.trim().toLowerCase(), c.trim()]));
  const out: Record<string, PublisherArticlesMonth & { by: Map<string, number> }> = {};
  for (const a of read) {
    const m = (out[a.publisherId] ??= { read: 0, namesYou: 0, competitors: [], by: new Map() });
    m.read += 1;
    if (a.mentions.you.length) m.namesYou += 1;
    for (const name of new Set(a.mentions.others.map((n) => watched.get(n.trim().toLowerCase())).filter((n): n is string => Boolean(n)))) m.by.set(name, (m.by.get(name) ?? 0) + 1);
  }
  return Object.fromEntries(
    Object.entries(out).map(([id, m]) => [
      id,
      {
        read: m.read,
        namesYou: m.namesYou,
        competitors: [...m.by]
          .map(([name, times]) => ({ name, times }))
          .sort((a, b) => b.times - a.times || a.name.localeCompare(b.name))
          .slice(0, top),
      },
    ]),
  );
}
