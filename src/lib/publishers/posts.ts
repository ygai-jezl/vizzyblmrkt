import { createHash } from "node:crypto";
import { normalizeUrl } from "@/lib/content/blog/brief";
import { PUBLISHER_LIMITS as LIMITS } from "@/lib/types/publisher";

/**
 * A publisher's posts as the watcher keeps them, pure: each post's key (a short hash of its
 * address), the ring of keys already counted, and the UTC day a post is counted on.
 */

const DAY_MS = 86_400_000;

/** A post's key: sha256 of its normalised address (http read as https), first 16 hex characters. */
export function postHash(url: string): string {
  const key = normalizeUrl((url ?? "").trim().replace(/^http:\/\//i, "https://")) || (url ?? "").trim();
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

/** New keys first, then the ring as it was, each once, the newest RING kept. */
export function addToRing(ring: readonly string[], fresh: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const h of [...fresh, ...ring]) {
    if (seen.has(h)) continue;
    seen.add(h);
    out.push(h);
    if (out.length >= LIMITS.RING) break;
  }
  return out;
}

/** "YYYY-MM-DD" of a moment, in UTC. */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The day `n` days before the day of `ms` (n = 0 is that day). */
export function daysBefore(ms: number, n: number): string {
  return dayOf(Date.UTC(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth(), new Date(ms).getUTCDate()) - n * DAY_MS);
}

/** One brand's day document: `pd_<tenantId>_<YYYY-MM-DD>`. */
export function dayDocId(tenantId: string, day: string): string {
  return `pd_${tenantId}_${day}`;
}

/**
 * The day a post is counted on: its published day when it has one within the last KEEP_DAYS (and
 * not ahead of today), else today.
 */
export function countedDay(publishedAt: string | null | undefined, nowMs: number): string {
  const today = dayOf(nowMs);
  const day = typeof publishedAt === "string" && /^\d{4}-\d{2}-\d{2}/.test(publishedAt) ? publishedAt.slice(0, 10) : null;
  if (!day || Number.isNaN(Date.parse(day))) return today;
  if (day > today || day <= daysBefore(nowMs, LIMITS.KEEP_DAYS)) return today;
  return day;
}

/** The days of the calendar month (UTC) of `ms`, from its first to that day. */
export function monthDays(ms: number): string[] {
  const d = new Date(ms);
  const out: string[] = [];
  for (let day = 1; day <= d.getUTCDate(); day += 1) out.push(dayOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day)));
  return out;
}

/** The `n` days ending on the day of `ms`, oldest first. */
export function lastDays(ms: number, n: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i -= 1) out.push(daysBefore(ms, i));
  return out;
}
