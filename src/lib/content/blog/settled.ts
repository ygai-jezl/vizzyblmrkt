import { createHash } from "node:crypto";
import type { BlogArticleFreshness, BlogSource, ContentNode, FreshnessReason, FreshnessReasonKind, FreshnessSettled } from "@/lib/types/contentPlan";
import { OLD_SOURCE_YEARS, oldFigures } from "./freshness";

/**
 * What "Checked, nothing to change", or a refresh review, settles (BLOG_FRESHNESS_ENABLED). A person
 * who looked at an old figure and found it fine has answered for that figure, so the daily look
 * doesn't raise it again: only one they haven't seen. Each reason the article had when it was checked keeps what it stood
 * on (the figure, the dead link, the old source, the missing date), by a short hash. A drop in
 * clicks and a page within reach have nothing of their own to name, so those rest for 28 days, the
 * span of the numbers they were read from, and stand again only on new ones.
 *
 * A page that doesn't show its update yet is never settled: it is a job to do on the site. The
 * clock, new questions, a competitor's new points and a newer source start again elsewhere.
 * Server only.
 */

/** Days a settled reason read from Search Console rests: the 28 days its numbers cover, all new. */
export const SETTLED_CLICKS_DAYS = 28;
const DAY_MS = 86_400_000;
/** How many of each an article keeps settled, newest first to stay: as many as an article could have several times over. */
const MAX_KEPT = 200;

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);

/** What a live article has now that could make it due, before anything settled is left out. */
export interface FoundNow {
  figures: Array<{ year: number; key: string }>;
  links: string[];
  sources: Array<{ year: number; key: string }>;
  noPageDate: boolean;
}

export function foundNow(
  article: { body: string; sources: readonly Pick<BlogSource, "url" | "year">[]; dates: NonNullable<ContentNode["blog"]>["dates"]; deadLinks: readonly string[] },
  now: Date,
): FoundNow {
  const page = article.dates?.page;
  const oldest = now.getUTCFullYear() - OLD_SOURCE_YEARS;
  return {
    figures: oldFigures(article.body, now).map((f) => ({ year: f.year, key: hash(f.stands) })),
    links: article.deadLinks.map(hash),
    sources: article.sources.flatMap((s) => (s.year !== null && s.year <= oldest ? [{ year: s.year, key: hash(`${s.url} ${s.year}`) }] : [])),
    noPageDate: Boolean(page && !page.published && !page.modified),
  };
}

const NOTHING: FreshnessSettled = { figures: [], links: [], sources: [], noPageDate: false, losingAt: null, reachAt: null };

/** What is still to look at, with everything settled left out. Pure. */
export function unsettled(found: FoundNow, settled: FreshnessSettled | undefined): FoundNow {
  const s = settled ?? NOTHING;
  return {
    figures: found.figures.filter((f) => !s.figures.includes(f.key)),
    links: found.links.filter((l) => !s.links.includes(l)),
    sources: found.sources.filter((x) => !s.sources.includes(x.key)),
    noPageDate: found.noPageDate && !s.noPageDate,
  };
}

/** Whether a reason read from Search Console still rests after a check. Pure. */
export function resting(settledAt: string | null | undefined, now: Date): boolean {
  if (!settledAt) return false;
  const since = now.getTime() - Date.parse(settledAt);
  return since >= 0 && since < SETTLED_CLICKS_DAYS * DAY_MS;
}

const joined = (kept: readonly string[], more: readonly string[]) => [...new Set([...kept, ...more])].slice(-MAX_KEPT);

/**
 * What a check settles, added to what was settled before: only for the reasons the article showed,
 * so what turned up since its last look, or was held back while the article was new, still counts.
 * Pure.
 */
export function settle(freshness: Pick<BlogArticleFreshness, "settled" | "reasons">, found: FoundNow, at: string): FreshnessSettled {
  const shown = new Set<FreshnessReasonKind>(freshness.reasons.map((r) => r.kind));
  const s = freshness.settled ?? NOTHING;
  return {
    figures: shown.has("old_figure") ? joined(s.figures, found.figures.map((f) => f.key)) : s.figures,
    links: shown.has("dead_link") ? joined(s.links, found.links) : s.links,
    sources: shown.has("old_source") ? joined(s.sources, found.sources.map((x) => x.key)) : s.sources,
    noPageDate: s.noPageDate || shown.has("no_page_date"),
    losingAt: shown.has("losing_clicks") ? at : s.losingAt,
    reachAt: shown.has("within_reach") ? at : s.reachAt,
  };
}

/** Whether anything settled came from Search Console's numbers. */
export const settledFromSearchConsole = (s: FreshnessSettled | undefined): boolean => Boolean(s?.losingAt || s?.reachAt);

/** What is settled with that taken out: when a site's numbers are erased, so is the day a drop in them was looked at. Pure. */
export const settledWithoutSearchConsole = (s: FreshnessSettled | undefined): FreshnessSettled | undefined => (s && settledFromSearchConsole(s) ? { ...s, losingAt: null, reachAt: null } : s);

/** The reasons an article's own copy gives, in words, from what is still to look at. Pure. */
export function copyReasons(left: FoundNow): { deadLink: FreshnessReason[]; oldFigure: FreshnessReason[]; oldSource: FreshnessReason[]; noPageDate: FreshnessReason[] } {
  const links = left.links.length;
  const years = [...new Set(left.figures.map((f) => f.year))].sort();
  const sources = left.sources.length;
  return {
    deadLink: links ? [{ kind: "dead_link", detail: `${links} link${links === 1 ? "" : "s"} no longer open${links === 1 ? "s" : ""}`, hard: true }] : [],
    oldFigure: years.length ? [{ kind: "old_figure", detail: `A figure from ${years.join(", ")}`.slice(0, 200), hard: true }] : [],
    oldSource: sources ? [{ kind: "old_source", detail: `Cites ${sources} source${sources === 1 ? "" : "s"} from ${Math.min(...left.sources.map((x) => x.year))} or earlier`, hard: false }] : [],
    noPageDate: left.noPageDate ? [{ kind: "no_page_date", detail: "Your page shows no date", hard: false }] : [],
  };
}
