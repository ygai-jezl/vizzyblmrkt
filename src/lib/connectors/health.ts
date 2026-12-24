import type { ConnectionHealth, DataConnection, HealthState } from "@/lib/types/dataConnection";
import type { ConnectorErrorCode } from "./messages";

/**
 * A connection's health, worked out from what its calls return.
 *
 * - A call that works sets ok and clears any failure count and pause.
 * - The provider turning the connection down (a refused token, an account it can't read, a token
 *   YouGrow can't open, a kind of key YouGrow doesn't use, Google ending a sign in, a shared address
 *   that can't see the property, or no longer can) sets broken: it needs connecting again or sharing
 *   again.
 * - `since` says when the failures in a row began, so the screens can date them ("lost access to
 *   this property on 19 Nov"); a call that works clears it.
 * - A provider's rate limit pauses calls for its Retry-After (15 minutes when it gives none,
 *   between 1 and 60 minutes), and FAILURES_BEFORE_PAUSE failures in a row pause them for an hour.
 *   isRateLimited fails open (src/lib/tenant/rateLimit.ts), so this pause is the hard stop.
 * - Anything else that may pass (the provider down or slow) sets check.
 * - YouGrow's own refusals (busy, paused, an undeclared host, no vault key, no Google client, no
 *   site picked yet, a shared address Google is still setting up, no identities project or a full
 *   one) change nothing. So do a part's refusals that are its organisation's choice or this copy's
 *   (Connectors 3: managed by the organisation, the part ended, the source paused, sharing off).
 * - A part whose organisation's sign in is broken (source_broken) counts as a failure on the
 *   brand's own record, so Review and the Connected view find it per brand, but leaves it in check,
 *   not broken: once an owner signs in again its next call works and the part heals by itself.
 */

export const FAILURES_BEFORE_PAUSE = 5;
/**
 * Collecting has failed this many days in a row before a connection counts as stopped: on
 * Connected ("Stopped on 19 Nov") and in Review (Data sources that need you) alike. A failure
 * younger than that is retried on its own and only noted.
 */
export const COLLECT_FAILED_DAYS = 3;
const MIN = 60_000;
const RATE_PAUSE_MS = 15 * MIN;
const FAILURE_PAUSE_MS = 60 * MIN;

const BROKEN: ReadonlySet<ConnectorErrorCode> = new Set(["token_refused", "account_refused", "secret_unopenable", "signin_refused", "signin_again", "share_not_visible", "share_access_lost", "plan_refused", "key_kind_refused", "key_kind_unknown"]);
const OURS: ReadonlySet<ConnectorErrorCode> = new Set([
  "busy",
  "paused",
  "host_not_allowed",
  "vault_unconfigured",
  "disconnected",
  "signin_unconfigured",
  "oauth_off",
  "oauth_unconfigured",
  "account_needed",
  "share_pending",
  "share_unconfigured",
  "share_quota",
  "share_limit",
  "org_share_limit",
  "managed_by_organisation",
  "part_ended",
  "source_paused",
  "sharing_off",
]);

/** A new connection's health, after the check that let it be saved. */
export function healthyAt(now: Date): ConnectionHealth {
  const at = now.toISOString();
  return { state: "ok", lastOkAt: at, lastCheckedAt: at, lastErrorCode: null, failures: 0, pausedUntil: null };
}

/** True for a code that says the connection itself needs attention (a sign in, a key or the account), not one call. */
export function breaksConnection(code: ConnectorErrorCode): boolean {
  return BROKEN.has(code);
}

/** True while no call may go out: an admin paused it, or a pause after failures hasn't ended. */
export function isCallPaused(conn: Pick<DataConnection, "pausedAt" | "health">, now: Date): boolean {
  if (conn.pausedAt) return true;
  return conn.health.pausedUntil !== null && Date.parse(conn.health.pausedUntil) > now.getTime();
}

/** The state to show: paused while calls are paused, else the last call's state. */
export function shownState(conn: Pick<DataConnection, "pausedAt" | "health" | "status">, now: Date): HealthState | "disconnected" {
  if (conn.status === "disconnected") return "disconnected";
  return isCallPaused(conn, now) ? "paused" : conn.health.state === "paused" ? "check" : conn.health.state;
}

export function healthAfterSuccess(_h: ConnectionHealth, now: Date): ConnectionHealth {
  return healthyAt(now);
}

/**
 * About one item asked for, or this month's plan, not the connection: a deleted link, a read the
 * role signed in can't see though it reads the account, or a plan whose reads are used up while its
 * key still works, leaves the connection's health alone.
 */
const ABOUT_ONE_ITEM: ReadonlySet<ConnectorErrorCode> = new Set(["item_not_found", "role_refused", "quota_used"]);

/** True when a code is about the provider or the connection, not one of YouGrow's own refusals, one item asked for or reads used up. */
export function countsAsFailure(code: ConnectorErrorCode): boolean {
  return !OURS.has(code) && !ABOUT_ONE_ITEM.has(code);
}

/**
 * One outcome on a connection's health for a read of several of its streams. A failure about the
 * connection itself (its sign in or its account) counts even when other streams were read; a rate
 * limit on any stream pauses the connection until its Retry-After, as a single read's does; a
 * stream that keeps failing while others read (its question refused, say) is that stream's answer,
 * never a strike; and every stream failing counts. `read` is false for a dated stream whose window
 * held nothing, as no answer came for it. A busy stream (YouGrow's own limit) is no outcome. Pure.
 */
export function acrossOutcome<F extends { ok: false; code: ConnectorErrorCode | "busy" }>(results: ReadonlyArray<{ ok: true; read: boolean } | F>): { ok: true } | F {
  const failures = results.filter((r): r is F => !r.ok && r.code !== "busy");
  const code = (r: F) => r.code as ConnectorErrorCode;
  const breaking = failures.find((r) => breaksConnection(code(r)));
  const limited = failures.find((r) => r.code === "rate_limited");
  const counting = failures.find((r) => countsAsFailure(code(r)));
  const read = results.some((r) => r.ok && r.read);
  return breaking ?? limited ?? (read || !failures.length ? { ok: true } : (counting ?? failures[0]!));
}

/**
 * Health after a failed call, and whether calls are now paused. Null for YouGrow's own refusals,
 * which leave health alone.
 */
export function healthAfterFailure(
  h: ConnectionHealth,
  code: ConnectorErrorCode,
  now: Date,
  retryAfterSec: number | null = null,
): { health: ConnectionHealth; pausedNow: boolean } | null {
  if (!countsAsFailure(code)) return null;
  const failures = h.failures + 1;
  const since = h.failures > 0 && h.since ? h.since : now.toISOString();
  const base = { ...h, lastCheckedAt: now.toISOString(), lastErrorCode: code, failures, since };
  if (BROKEN.has(code)) return { health: { ...base, state: "broken", pausedUntil: null }, pausedNow: false };
  let pauseMs = 0;
  if (code === "rate_limited") pauseMs = retryAfterSec ? Math.min(60 * MIN, Math.max(MIN, retryAfterSec * 1000)) : RATE_PAUSE_MS;
  else if (failures >= FAILURES_BEFORE_PAUSE) pauseMs = FAILURE_PAUSE_MS;
  if (pauseMs) {
    return { health: { ...base, state: "paused", pausedUntil: new Date(now.getTime() + pauseMs).toISOString() }, pausedNow: true };
  }
  return { health: { ...base, state: "check" }, pausedNow: false };
}
