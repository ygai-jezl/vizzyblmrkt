import type { FreshnessNewerSource, FreshnessReason } from "@/lib/types/contentPlan";

/**
 * Newer sources (PUBLISHER_REFRESH_ENABLED): the `newer_source` reason, worked out when a freshness
 * record is read, from its `newerSource`, never stored in its `reasons` (a build without it reads
 * `reasons` with a strict list and would refuse the whole plan, while it simply strips a field it
 * doesn't know). What a look found is kept, and let go once the article is checked or updated after
 * it was raised. Pure and safe in the browser, as theirNewPoints.ts is for keeping up with them.
 */

const DETAIL_MAX = 200;

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** A text cut to whole words, at most `max` characters with the mark that says it was cut. */
function cutWords(text: string, max: number): string {
  if (text.length <= max) return text;
  const room = text.slice(0, Math.max(0, max - 1));
  const at = room.lastIndexOf(" ");
  return `${(at > 0 ? room.slice(0, at) : room).replace(/[\s,;:.]+$/, "")}\u2026`;
}

/**
 * "Runners' Weekly reported a 2026 figure from Example Research, newer than your sources: "Of them,
 * 62% of people with clicking knees reported no pain at all."", at most 200 characters: the quote is
 * cut at a whole word when it doesn't fit. Its own research says so ("from its own research"); a
 * raise against the article's date, with no dated source of its own, says "newer than your article".
 * Pure.
 */
export function newerSourceDetail(raised: NonNullable<FreshnessNewerSource["raised"]>): string {
  const s = raised.source;
  const via = (s.via.publisher.trim() || hostOf(s.via.url) || "A publication").slice(0, 60);
  const from = s.kind === "their_own" ? "its own research" : (s.publisher.trim() || hostOf(s.url) || "the original").slice(0, 60);
  const year = raised.figureYear ?? s.year;
  const what = typeof year === "number" ? `a ${year} figure` : "a figure";
  const head = `${via} reported ${what} from ${from}, newer than your ${raised.than === "article" ? "article" : "sources"}`;
  const fact = s.fact.replace(/\s+/g, " ").trim();
  // Room for the quote, with ': "' before it and '"' after.
  const room = DETAIL_MAX - head.length - 4;
  return fact && room >= 12 ? `${head}: "${cutWords(fact, room)}"` : head.slice(0, DETAIL_MAX);
}

/** A made-up raise, for the help page's example of the reason's words. */
export const NEWER_SOURCE_EXAMPLE: NonNullable<FreshnessNewerSource["raised"]> = {
  articleId: "pa_pub_example0000_0000000000000000",
  source: {
    url: "https://research.example.org/knees-2026",
    title: "Knee sounds study",
    publisher: "Example Research",
    year: 2026,
    fact: "Of them, 62% of people with clicking knees reported no pain at all.",
    figure: "62%",
    kind: "named",
    via: { publisher: "Runners' Weekly", title: "Why knees click", url: "https://www.runners-weekly.example/knees" },
  },
  figureYear: 2026,
  than: "sources",
  at: "2026-12-01T09:00:00.000Z",
};

/** The reason a record's `newerSource` gives, or null: only with a dated source raised. Pure. */
export function newerSourceReason(ns: FreshnessNewerSource | undefined | null): FreshnessReason | null {
  const raised = ns?.raised;
  if (!raised || typeof raised.source.year !== "number") return null;
  return { kind: "newer_source", detail: newerSourceDetail(raised), hard: true };
}

const msOf = (at: string | null | undefined) => {
  if (!at) return null;
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T00:00:00Z` : at);
  return Number.isNaN(ms) ? null : ms;
};

/** `newerSource` after a check or an update: what it raised goes. Pure. */
export function settledNewerSource(ns: FreshnessNewerSource | undefined): FreshnessNewerSource | undefined {
  return ns && ns.raised ? { ...ns, raised: null } : ns;
}

/** `newerSource` as it stands with the article updated at `updatedAt`: an update after it was raised lets it go. Pure. */
export function newerSourceNow(ns: FreshnessNewerSource | undefined, updatedAt: string | null | undefined): FreshnessNewerSource | undefined {
  const raisedAt = msOf(ns?.raised?.at);
  const updated = msOf(updatedAt);
  return raisedAt !== null && updated !== null && updated > raisedAt ? settledNewerSource(ns) : ns;
}

/** What a look found for one article, on its record: a new raise replaces the last. Pure. */
export function withNewer(ns: FreshnessNewerSource | undefined, found: { raised: FreshnessNewerSource["raised"] }): FreshnessNewerSource {
  return { raised: found.raised ?? ns?.raised ?? null };
}
