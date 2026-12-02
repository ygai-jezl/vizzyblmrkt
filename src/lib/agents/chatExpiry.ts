/**
 * Vizzy's chats are deleted a set number of days after they start (VIZZY_CHAT_EXPIRY_ENABLED,
 * ADR-0035): the maths, and the backfill for chats made before the switch. Pure and client safe. The
 * sessions REST calls are in src/lib/agents/agentRuntime.ts, with the engine's other session calls.
 *
 * Google's rules (the v1beta1 sessions reference): every session has an expiry, 365 days after it
 * was made unless it was given one. `ttl` is input only, at least 24 hours, and counts from the
 * create time on a create (from the update time on an update), so a later change sets
 * `expireTime` itself. `expireTime` is always returned, and must be at least 24 hours after the
 * session was made.
 */

export const DAY_MS = 86_400_000;

/**
 * What Ask Vizzy says when the browser still holds a chat that has been deleted. The browser keeps
 * its chat until the page is reloaded, so the way to a new one is a reload.
 */
export const CHAT_ENDED_MESSAGE = "This chat has ended, so Vizzy can't add to it. Reload the page to start a new chat.";

/** How much sooner than wanted an answered expiry may be and still count as it (clocks, and the create's own time). */
const MATCH_MS = 60 * 60 * 1000;

/** The ttl a new chat asks for, in whole seconds as Google writes a Duration. */
export function chatTtl(days: number): string {
  return `${days * 86_400}s`;
}

/** How far past Google's 24 hour minimum a one day chat's expiry is set, for the clocks between us and Google. */
export const MIN_EXPIRY_MARGIN_MS = 5 * 60 * 1000;

/**
 * When a chat that started at `startMs` is deleted: its days after the start, but never sooner
 * than 24 hours and 5 minutes after `createdByMs` (when the create came back), since Google refuses
 * an expiry less than 24 hours after the session was made. Only a one day chat reaches that floor.
 */
export function chatExpireMs(startMs: number, days: number, createdByMs: number): number {
  return Math.max(startMs + days * DAY_MS, createdByMs + DAY_MS + MIN_EXPIRY_MARGIN_MS);
}

/** A Google timestamp (RFC 3339, up to 9 fractional digits) in ms, or null. */
export function timeMs(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Whether `actual` is the expiry wanted: never later, so a chat never outlives its days, and no
 * more than an hour sooner. No expiry is never a match.
 */
export function expiryMatches(actual: unknown, wantMs: number): boolean {
  const ms = timeMs(actual);
  return ms !== null && ms <= wantMs && wantMs - ms <= MATCH_MS;
}

const SESSION_NAME = /^projects\/[A-Za-z0-9-]{1,64}\/locations\/[a-z0-9-]{1,40}\/reasoningEngines\/[A-Za-z0-9_-]{1,64}\/sessions\/[A-Za-z0-9_-]{1,128}$/;

/**
 * Whether a string is one session's resource name
 * (`projects/…/locations/…/reasoningEngines/…/sessions/…`), so it is safe in a URL path and its
 * location safe in a host name.
 */
export function isSessionName(name: unknown): name is string {
  return typeof name === "string" && SESSION_NAME.test(name);
}

// ── The backfill for chats made before (scripts/vizzy-chat-expiry.ts) ───────────

/** Sessions changed at once by the backfill. */
const BACKFILL_CONCURRENCY = 4;

/** What the backfill reads of a session: never its user or its state. */
export interface SessionTimes {
  name?: string;
  createTime?: string;
  expireTime?: string;
}

/**
 * What the backfill does with one session:
 * - in_time: it already goes by its start plus `days`, or within a day anyway: left alone;
 * - set: it goes later, so it is set to go at its start plus `days`;
 * - next_day: it is already older than `days`, so it is set to go 24 hours from now. That keeps
 *   every time set in the future, and so past Google's own minimum of 24 hours after the start;
 * - unreadable: no start or expiry to read: left alone, and counted.
 */
export type ExpiryPlan = { kind: "in_time" } | { kind: "unreadable" } | { kind: "set" | "next_day"; expireTime: string };

export function expiryPlan(session: SessionTimes, days: number, nowMs: number): ExpiryPlan {
  const created = timeMs(session.createTime);
  const expires = timeMs(session.expireTime);
  if (created === null || expires === null) return { kind: "unreadable" };
  const due = created + days * DAY_MS;
  if (expires <= due) return { kind: "in_time" };
  const floor = nowMs + DAY_MS;
  const target = Math.max(due, floor);
  // Never later than it already goes: a session due within the day is left to go.
  if (target >= expires) return { kind: "in_time" };
  return { kind: due >= floor ? "set" : "next_day", expireTime: new Date(target).toISOString() };
}

export interface BackfillCounts {
  /** Sessions listed on the engine. */
  read: number;
  inTime: number;
  toSet: number;
  nextDay: number;
  unreadable: number;
  /** With apply: sessions whose expiry was set. */
  set: number;
  /** With apply: sessions Google refused, by HTTP status (or "error"). */
  failed: Record<string, number>;
}

/**
 * Give every chat made before the switch the expiry a new chat gets. `list` reads every session on
 * the engine and `set` changes one (src/lib/agents/agentRuntime.ts, with the operator's
 * credentials). A dry run (`apply` false) lists and counts, and never calls `set`. Running it again
 * is safe: a session already set counts as in time.
 */
export async function backfillChatExpiry(opts: {
  list: () => Promise<SessionTimes[]>;
  set: (name: string, expireTime: string) => Promise<void>;
  days: number;
  nowMs: number;
  apply: boolean;
}): Promise<BackfillCounts> {
  const sessions = await opts.list();
  const counts: BackfillCounts = { read: sessions.length, inTime: 0, toSet: 0, nextDay: 0, unreadable: 0, set: 0, failed: {} };
  const changes: Array<{ name: string; expireTime: string }> = [];
  for (const s of sessions) {
    const plan = expiryPlan(s, opts.days, opts.nowMs);
    if (plan.kind === "in_time") counts.inTime += 1;
    else if (plan.kind === "unreadable" || !isSessionName(s.name)) counts.unreadable += 1;
    else {
      if (plan.kind === "set") counts.toSet += 1;
      else counts.nextDay += 1;
      changes.push({ name: s.name, expireTime: plan.expireTime });
    }
  }
  if (!opts.apply) return counts;

  let next = 0;
  const worker = async () => {
    while (next < changes.length) {
      const change = changes[next++]!;
      try {
        await opts.set(change.name, change.expireTime);
        counts.set += 1;
      } catch (err) {
        const status = (err instanceof Error ? err.message : "").match(/^chat_expiry_(\d{3})$/)?.[1] ?? "error";
        counts.failed[status] = (counts.failed[status] ?? 0) + 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BACKFILL_CONCURRENCY, changes.length) }, worker));
  return counts;
}
