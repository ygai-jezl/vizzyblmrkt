import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { ProductConnection } from "@/lib/types/productConnection";
import { invalidateConnectionCaches } from "./connectionAuth";
import { isBase44ConnectEnabled } from "./flags";

/**
 * A wrong secret, noted on the connection (Work task 34, build plan v3), so Connect a product can say
 * "The secret didn't match" instead of waiting for a sign in that never arrives. Base44's AI
 * asks the person for the secret in a form of its own, and a mistake there is the usual reason a
 * Base44 app's calls fail.
 *
 * Only when a call's key id finds a live connection built with Base44, while BASE44_CONNECT_ENABLED
 * is on. The caller still gets the same plain 401: nothing here changes the answer, and nothing about
 * the secret that was sent is logged or kept, only the time. At most one write a minute for a
 * connection on each instance, since anyone who knows a key id can send a wrong secret. So the words
 * on screen say a call used a different secret, never that Base44 did.
 */

/** At most one note a minute for a connection, like health.lastEventAt. */
export const WRONG_SECRET_NOTE_MS = 60_000;
const MAX_TRACKED = 5_000;
const lastNoted = new Map<string, number>();
/** The note each connection's last stamp cleared on this instance, and when, so concurrent right calls stamp once. */
const lastStamped = new Map<string, { wrong: number; atMs: number }>();

/** Test helper. */
export function __resetWrongSecretNotes(): void {
  lastNoted.clear();
  lastStamped.clear();
}

/** A new secret: a wrong call straight after it is noted at once, not up to a minute later. */
export function forgetWrongSecretNote(tenantId: string, connectionId: string): void {
  lastNoted.delete(`${tenantId}/${connectionId}`);
  lastStamped.delete(`${tenantId}/${connectionId}`);
}

/** Keep a value, dropping the entry set longest ago past MAX_TRACKED: setting a key moves it to the end. */
function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  if (map.size >= MAX_TRACKED) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

const at = (iso: string | null | undefined): number => {
  const ms = iso ? Date.parse(iso) : 0;
  return Number.isFinite(ms) ? ms : 0;
};

/** Note that a call used this connection's key id with a secret that didn't match. Never throws. */
export async function noteWrongSecret(
  ctx: TenantContext,
  connection: ProductConnection,
  nowMs: number,
  db?: FirestoreLike,
): Promise<void> {
  try {
    if (!isBase44ConnectEnabled() || connection.builtWith?.platform !== "base44") return;
    const key = `${ctx.tenantId}/${connection.id}`;
    const last = Math.max(lastNoted.get(key) ?? 0, at(connection.health?.lastWrongSecretAt));
    if (nowMs - last < WRONG_SECRET_NOTE_MS) return;
    remember(lastNoted, key, nowMs);
    // One field by its path, so a health write from a connection read earlier can't undo it.
    const patch = { "health.lastWrongSecretAt": new Date(nowMs).toISOString() };
    await forTenant(ctx, db).productConnections.update(connection.id, patch as unknown as Partial<ProductConnection>);
    // The next call on this instance reads the note, so a right secret after it shows at once.
    invalidateConnectionCaches(connection.keyId, ctx.tenantId, connection.id);
  } catch (err) {
    const m = err instanceof Error ? err.message.slice(0, 200) : "error";
    console.warn(`[connect] wrong secret note failed for ${ctx.tenantId}/${connection.id}: ${m}`);
  }
}

/**
 * The right secret after a wrong secret note: stamp health.lastAuthOkAt by its path, so any call that
 * signs in (a key check with GET /api/v2/me, a write that changes nothing) clears "The secret didn't
 * match", not only a write that lands. Writes only while the note is newer than both the last good
 * write and the last stamp, once a minute at most for each note on an instance, then drops the cached
 * connection so the next call sees it. Never throws.
 *
 * Another instance may hold a copy of the connection from before the note for up to 30 seconds
 * (CONNECTION_CACHE_MS). A right call that lands there in that time sees no note and stamps nothing,
 * so the note stays until the next call. Advisory, and the next sign up clears it anyway.
 */
export async function noteRightSecret(
  ctx: TenantContext,
  connection: ProductConnection,
  nowMs: number,
  db?: FirestoreLike,
): Promise<void> {
  try {
    const wrong = at(connection.health?.lastWrongSecretAt);
    if (wrong === 0 || wrong <= Math.max(at(connection.health?.lastEventAt), at(connection.health?.lastAuthOkAt))) return;
    // A call that started before the note landed says nothing about the secret after it.
    if (nowMs <= wrong) return;
    if (!isBase44ConnectEnabled() || connection.builtWith?.platform !== "base44") return;
    const key = `${ctx.tenantId}/${connection.id}`;
    const prev = lastStamped.get(key);
    if (prev && prev.wrong === wrong && nowMs - prev.atMs < WRONG_SECRET_NOTE_MS) return;
    remember(lastStamped, key, { wrong, atMs: nowMs });
    const patch = { "health.lastAuthOkAt": new Date(nowMs).toISOString() };
    await forTenant(ctx, db).productConnections.update(connection.id, patch as unknown as Partial<ProductConnection>);
    invalidateConnectionCaches(connection.keyId, ctx.tenantId, connection.id);
  } catch (err) {
    const m = err instanceof Error ? err.message.slice(0, 200) : "error";
    console.warn(`[connect] right secret stamp failed for ${ctx.tenantId}/${connection.id}: ${m}`);
  }
}
