import { dayMonth } from "@/lib/nextUp/chipText";
import { DERIVED_FRESHNESS_REASONS, type BlogArticleFreshness, type FreshnessReason, type FreshnessTheirPoints } from "@/lib/types/contentPlan";
import { newerSourceReason } from "./newerSourceReason";

/**
 * Keep up with them (REFRESH_THEIR_POINTS_ENABLED): the `their_new_points` reason, worked out when a
 * freshness record is read, from its `theirPoints`, never stored in its `reasons`. A build without
 * it reads `reasons` with a strict list and would refuse the whole plan, while it simply strips a
 * field it doesn't know. One helper for every reader: the watch's state and due list, the article's
 * Freshness card and a review's reasons. Pure and safe in the browser.
 */

/** Points a competitor covers that the article doesn't, at least, to make it due. */
export const THEIR_NEW_POINTS_MIN = 2;
const DETAIL_MAX = 200;

/** "warm up before deep squats": a point's first letter made small, unless it starts a name or a short form. */
const asClause = (point: string) => {
  const p = point.replace(/\s+/g, " ").trim().replace(/[.!?;]+$/, "");
  return /^[A-Z][a-z]/.test(p) ? `${p[0]!.toLowerCase()}${p.slice(1)}` : p;
};

/**
 * "Heel Clinic published on this on 26 Nov and covers 2 points yours doesn't: warm up before deep
 * squats; when a click comes with swelling", at most 200 characters: points that don't fit are left
 * out whole, and the count still says how many. Pure.
 */
export function theirNewPointsDetail(raised: NonNullable<FreshnessTheirPoints["raised"]>): string {
  const day = dayMonth(raised.publishedAt);
  const who = raised.competitor.trim() || "A competitor";
  const head = `${who} published on this${day ? ` on ${day}` : " lately"} and covers ${raised.missing.length} points yours doesn't`;
  let detail = head;
  for (const [i, point] of raised.missing.entries()) {
    const next = `${detail}${i ? "; " : ": "}${asClause(point)}`;
    if (next.length > DETAIL_MAX) break;
    detail = next;
  }
  return detail.slice(0, DETAIL_MAX);
}

/** The reason a record's `theirPoints` gives, or null: only with points enough raised. Pure. */
export function theirNewPointsReason(tp: FreshnessTheirPoints | undefined | null): FreshnessReason | null {
  const raised = tp?.raised;
  if (!raised || raised.missing.length < THEIR_NEW_POINTS_MIN) return null;
  return { kind: "their_new_points", detail: theirNewPointsDetail(raised), hard: true };
}

/** Which reasons worked out when read are on for the brand, each worked out on the server: its switch and grants. */
export interface DerivedReasonsOn {
  /** Keeping up with them (REFRESH_THEIR_POINTS_ENABLED, article_refresh and competitor_articles). */
  theirs?: boolean;
  /** Newer sources (PUBLISHER_REFRESH_ENABLED, article_refresh and publisher_articles). */
  press?: boolean;
}

/**
 * A record's reasons as read: those stored, and, for each reason worked out when read that is on for
 * the brand, the one its record gives: `theirPoints` while keeping up with them is on, `newerSource`
 * while newer sources are. Off, a raise left on the record from before never shows. Pure.
 */
export function freshnessReasons(f: Pick<BlogArticleFreshness, "reasons" | "theirPoints" | "newerSource"> | null | undefined, on: DerivedReasonsOn): FreshnessReason[] {
  if (!f) return [];
  const derived = [on.theirs ? theirNewPointsReason(f.theirPoints) : null, on.press ? newerSourceReason(f.newerSource) : null].filter((r): r is FreshnessReason => r !== null);
  return derived.length ? [...f.reasons, ...derived] : f.reasons;
}

/** Reasons as they may be stored on an article: none worked out when read. Pure. */
export function storedReasons(reasons: readonly FreshnessReason[]): FreshnessReason[] {
  return reasons.filter((r) => !DERIVED_FRESHNESS_REASONS.has(r.kind));
}

/** `theirPoints` after a check or an update: what it raised goes. Pure. */
export function settledTheirPoints(tp: FreshnessTheirPoints | undefined): FreshnessTheirPoints | undefined {
  return tp && tp.raised ? { ...tp, raised: null } : tp;
}

const msOf = (at: string | null | undefined) => {
  if (!at) return null;
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T00:00:00Z` : at);
  return Number.isNaN(ms) ? null : ms;
};

/** `theirPoints` as it stands with the article updated at `updatedAt`: an update after it was raised lets it go. Pure. */
export function theirPointsNow(tp: FreshnessTheirPoints | undefined, updatedAt: string | null | undefined): FreshnessTheirPoints | undefined {
  const raisedAt = msOf(tp?.raised?.at);
  const updated = msOf(updatedAt);
  return raisedAt !== null && updated !== null && updated > raisedAt ? settledTheirPoints(tp) : tp;
}

/** What a look found for one article, on its record: a new raise replaces the last. Pure. */
export function withLook(tp: FreshnessTheirPoints | undefined, found: { raised: FreshnessTheirPoints["raised"] }): FreshnessTheirPoints {
  return { raised: found.raised ?? tp?.raised ?? null };
}
