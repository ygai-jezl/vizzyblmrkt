import type { WatchSource } from "@/lib/plans/limits";
import type { PublisherProblem, PublisherStatus } from "@/lib/types/publisher";

/**
 * The words Publishers shows, in one place so the help page can quote them word for word. Pure and
 * client safe.
 */

/** No feed found for the address a person gave (problem `no_feed`). */
export const NO_FEED_MESSAGE = "We couldn't find a feed for this page. Paste its feed address.";

export const STATUS_LABEL: Record<PublisherStatus, string> = {
  finding: "Finding its feed",
  watching: "Watching",
  paused: "Paused",
  needs_you: "Needs you",
};

/** Why it needs a person, or why its last checks failed. */
export const PROBLEM_TEXT: Record<PublisherProblem, string> = {
  no_feed: NO_FEED_MESSAGE,
  feed_unreachable: "We couldn't read its feed the last few times we tried. Check the feed address, or press Try again.",
  blocked: "Its robots.txt asks robots like ours to leave its feed alone, so we don't read it.",
  turned_away: "Their site turns away automated readers like ours, so we couldn't read it.",
  check_failed: "Something went wrong on our side while checking this publisher. We'll try again.",
};

/** A post not matched to subjects yet (it counts once it is). */
export const NOT_SORTED = "Not sorted by subject yet.";

/**
 * "This month: 212 posts, 14 on your subjects", ", 9 articles read" with publisher reads on
 * (PUBLISHER_ARTICLES_ENABLED: the articles read and kept), and ", 30 not sorted by subject yet"
 * while some wait.
 */
export function monthLine(c: { postsThisMonth: number; onSubjectsThisMonth: number; pendingThisMonth?: number; readThisMonth?: number }): string {
  const posts = `${c.postsThisMonth.toLocaleString("en-US")} ${c.postsThisMonth === 1 ? "post" : "posts"}`;
  const read = c.readThisMonth !== undefined ? `, ${c.readThisMonth.toLocaleString("en-US")} ${c.readThisMonth === 1 ? "article" : "articles"} read` : "";
  const waiting = c.pendingThisMonth ? `, ${c.pendingThisMonth.toLocaleString("en-US")} not sorted by subject yet` : "";
  return `This month: ${posts}, ${c.onSubjectsThisMonth.toLocaleString("en-US")} on your subjects${read}${waiting}`;
}

/**
 * The brand's publisher reads used this month against its limit (PUBLISHER_ARTICLES_ENABLED):
 * "Reads used this month: 14 of 20". Every page we asked the model about uses one, a page that
 * turned out to list posts too, and a page asked about again uses another, so it can be more than
 * the articles read.
 */
export function readsMonthText(used: number, limit: number): string {
  return `Reads used this month: ${used.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")}`;
}

/** From a publisher's articles read this month: "Names you 2 times · Heel Clinic 3 · Knee Co 1", the competitors named most first. */
export function namesLine(namesYou: number, competitors: ReadonlyArray<{ name: string; times: number }>): string {
  return [`Names you ${namesYou} ${namesYou === 1 ? "time" : "times"}`, ...competitors.map((c) => `${c.name} ${c.times}`)].join(" · ");
}

/** A figure from the publication's own survey, study or data. */
export const THEIR_OWN_RESEARCH = "their own research";
/** A figure it quotes from someone else, with no page named. */
export const NO_SOURCE_NAMED = "no source named";
/** Where a figure comes from: "their own research", "from example.org", or "no source named". */
export function figureFrom(stat: { theirOwn: boolean; source: { domain: string } | null }): string {
  if (stat.theirOwn) return THEIR_OWN_RESEARCH;
  return stat.source?.domain ? `from ${stat.source.domain}` : NO_SOURCE_NAMED;
}

/** What a publisher's page says before any of its articles is read. */
export const NONE_READ_YET = "No articles read yet. We read its posts on your subjects, newest first, within your plan's reads.";

/** Posts that waited past the pending list's size: said once any did, so a count that stays unsorted is explained. */
export function unsortableText(n: number): string | null {
  if (!n) return null;
  return `${n.toLocaleString("en-US")} older ${n === 1 ? "post" : "posts"} came in too many at once to sort, so ${n === 1 ? "it doesn't" : "they don't"} count toward your subjects.`;
}

/** Said beside a publisher read through Google (COMPETITORS_GOOGLE_READER_ENABLED). */
export const GOOGLE_NOTE = "read through Google, titles from each post's address";

export const ALREADY_WATCHING = "You're already watching this page.";
export const NONE_ALLOWED = "This brand can't watch publishers. Ask whoever runs your copy of YouGrow.";

const publishers = (n: number) => `${n} ${n === 1 ? "publisher" : "publishers"}`;
const allows = (from: WatchSource) => (from === "plan" ? "your plan allows" : "this brand allows");

/** "Watching 2 of 2 on your plan", "Watching 1 of 4 for this brand"; null with no brand or plan limit. */
export function watchedCountText(used: number, limit: number, from: WatchSource): string | null {
  if (from === "default") return null;
  return `Watching ${used} of ${limit} ${from === "plan" ? "on your plan" : "for this brand"}`;
}

/** Watch's too_many message: "You can watch up to 2 publishers on your plan. Stop watching one to add another." */
export function tooManyText(limit: number, from: WatchSource | undefined): string {
  if (limit === 0) return NONE_ALLOWED;
  return `You can watch up to ${publishers(limit)}${from === "plan" ? " on your plan" : ""}. Stop watching one to add another.`;
}

/** The line under Watch once the brand watches as many as it may; a brand over its limit keeps them all. */
export function watchFullText(used: number, limit: number, from: WatchSource): string {
  if (from === "default") return `You're watching ${limit} publishers, the most you can. Stop watching one to add another.`;
  if (limit === 0) return NONE_ALLOWED;
  if (used > limit) {
    return `You're watching ${publishers(used)}, more than the ${limit} ${allows(from)}. They're all still watched. Stop watching ${used - limit + 1} to add another.`;
  }
  return `You're watching ${publishers(used)}, the most ${allows(from)}. Stop watching one to add another.`;
}

/** The press signals need several publishers (they come in a later piece); on a plan that watches fewer, one line says so. */
export const SIGNAL_NEEDS: Record<1 | 2, string> = {
  1: "Rising needs at least 2 publishers. Your plan watches 1.",
  2: "Moving fast and new themes need 3 publishers. Your plan watches 2.",
};

/** The signal line for a plan's publisher limit: only from the plan, and only under 3. */
export function signalNeedsText(limit: number, from: WatchSource): string | null {
  if (from !== "plan") return null;
  return limit === 1 || limit === 2 ? SIGNAL_NEEDS[limit] : null;
}

/** "learning, 12 days left" while a publisher has less than 30 days of its own posts. */
export function learningText(learningUntil: string | null, nowMs: number): string | null {
  if (!learningUntil) return null;
  const left = Math.ceil((Date.parse(learningUntil) - nowMs) / 86_400_000);
  if (!(left > 0)) return null;
  return `learning, ${left} ${left === 1 ? "day" : "days"} left`;
}

/** What the Publishers APIs answer, in words; anything else falls back to the shared messages. */
export const PUBLISHER_ERRORS: Record<string, string> = {
  publishers_disabled: "Publishers isn't switched on in this environment.",
  not_included: "Publishers isn't included for this brand.",
  address_required: "Type the page's address first.",
  address_not_https: "The address must start with https.",
  address_invalid: "That doesn't look like a public web address.",
  already_watching: ALREADY_WATCHING,
  not_watching: "This publisher isn't being watched right now. Resume it or try again first.",
  rate_limited: "That's a lot at once. Wait a few minutes and try again.",
  not_found: "That publisher has gone.",
};

/** A Publishers API error as words. */
export function publisherErrorText(data: unknown): string {
  const d = (data ?? {}) as { error?: string; limit?: unknown; from?: unknown };
  if (d.error === "too_many") return tooManyText(typeof d.limit === "number" ? d.limit : 10, d.from === "plan" ? "plan" : d.from === "brand" ? "brand" : undefined);
  return (d.error && PUBLISHER_ERRORS[d.error]) || "Something went wrong. Try again.";
}
