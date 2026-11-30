/**
 * Vizzy's chats are deleted a set number of days after they start (VIZZY_CHAT_EXPIRY_ENABLED,
 * ADR-0035): the maths. Pure and client safe. The sessions REST calls are in
 * src/lib/agents/agentRuntime.ts, with the engine's other session calls.
 *
 * Google's rules (the v1beta1 sessions reference): every session has an expiry, 365 days after it
 * was made unless it was given one. `ttl` is input only, at least 24 hours, and counts from the
 * create time on a create (from the update time on an update), so a later change sets
 * `expireTime` itself. `expireTime` is always returned, and must be at least 24 hours after the
 * session was made.
 */

export const DAY_MS = 86_400_000;

/** How far an expiry may be from the one wanted and still count as it (clocks, and the create's own time). */
const MATCH_MS = 60 * 60 * 1000;

/** The ttl a new chat asks for, in whole seconds as Google writes a Duration. */
export function chatTtl(days: number): string {
  return `${days * 86_400}s`;
}

/** When a chat that started at `startMs` is deleted. */
export function chatExpireTime(startMs: number, days: number): string {
  return new Date(startMs + days * DAY_MS).toISOString();
}

/** A Google timestamp (RFC 3339, up to 9 fractional digits) in ms, or null. */
export function timeMs(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Whether `actual` is the expiry wanted, within an hour either way. No expiry is never a match. */
export function expiryMatches(actual: unknown, wantMs: number): boolean {
  const ms = timeMs(actual);
  return ms !== null && Math.abs(ms - wantMs) <= MATCH_MS;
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
