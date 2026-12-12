import { forTenant, putPageKey, deletePageKey, getPageKey, type PageKeyRecord, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { PageKey } from "@/lib/types/pageKey";
import { randomToken } from "@/lib/connect/keys";

/**
 * A launch's page key (SITES_PAGE_KEYS_ENABLED): the public key a page on the brand's own site
 * carries (`<yg-waitlist key="ygp_...">`). One per launch. It is not a secret: a request is only
 * answered when the page is on one of the brand's verified web routing domains (./cors.ts).
 * Replacing it gives the launch a new key and stops the old one.
 */

export const PAGE_KEY_PREFIX = "ygp_";
const PAGE_KEY_RE = /^ygp_[A-Za-z0-9]{24}$/;

export function newPageKeyId(): string {
  return `${PAGE_KEY_PREFIX}${randomToken(24)}`;
}

/** Whether a value has a page key's shape. Says nothing about whether the key is live. */
export function isPageKeyId(value: unknown): value is string {
  return typeof value === "string" && PAGE_KEY_RE.test(value);
}

/** What the admin screen shows about a launch's page key. */
export interface PageKeyView {
  keyId: string;
  createdAt: string;
  replacedAt: string | null;
}

export function pageKeyView(key: PageKey): PageKeyView {
  return { keyId: key.keyId, createdAt: key.createdAt, replacedAt: key.replacedAt ?? null };
}

export interface PageKeyDeps {
  db?: FirestoreLike;
  nowMs?: number;
}

/** The launch's page key, or null when it has none. */
export async function currentPageKey(ctx: TenantContext, campaignId: string, deps: PageKeyDeps = {}): Promise<PageKey | null> {
  return forTenant(ctx, deps.db).pageKeys.getById(campaignId);
}

/**
 * Make a launch's page key. The regional record is written first, then the control-plane
 * routing: if the second write fails, the key just doesn't work yet (replace it to try again).
 * The caller has already refused a link only list.
 */
export async function makePageKey(
  ctx: TenantContext,
  campaignId: string,
  opts: PageKeyDeps & { createdBy?: string | null } = {},
): Promise<{ key: PageKey } | { error: "exists" }> {
  const now = new Date(opts.nowMs ?? Date.now()).toISOString();
  const keyId = newPageKeyId();
  let exists = false;
  const { doc } = await forTenant(ctx, opts.db).pageKeys.upsert(
    campaignId,
    () => ({ campaignId, keyId, createdBy: opts.createdBy ?? null, createdAt: now, updatedAt: now, replacedAt: null, replacedBy: null }),
    () => {
      exists = true;
      return null;
    },
  );
  if (exists) return { error: "exists" };
  await putPageKey({ keyId, tenantId: ctx.tenantId, region: ctx.region, campaignId, createdAt: now }, opts.db);
  return { key: doc };
}

/**
 * Replace a launch's page key: the new key's routing first, then the launch's key moves to it,
 * then the old key's routing goes. The old key stops as soon as the launch's key moves, since a
 * request is only trusted when the launch's key still names the key it carried. Null when the
 * launch has no key.
 */
export async function replacePageKey(
  ctx: TenantContext,
  campaignId: string,
  opts: PageKeyDeps & { replacedBy?: string | null } = {},
): Promise<{ key: PageKey; previousKeyId: string } | null> {
  const repo = forTenant(ctx, opts.db).pageKeys;
  if (!(await repo.getById(campaignId))) return null;
  const now = new Date(opts.nowMs ?? Date.now()).toISOString();
  const keyId = newPageKeyId();
  await putPageKey({ keyId, tenantId: ctx.tenantId, region: ctx.region, campaignId, createdAt: now }, opts.db);
  let previousKeyId = "";
  const updated = await repo.claim(campaignId, (cur) => {
    previousKeyId = cur.keyId;
    return { keyId, updatedAt: now, replacedAt: now, replacedBy: opts.replacedBy ?? null };
  });
  if (!updated) {
    // The key went between the read and the change: take the new routing back out.
    await deletePageKey(keyId, ctx.tenantId, opts.db).catch(() => {});
    return null;
  }
  if (previousKeyId && previousKeyId !== keyId) {
    await deletePageKey(previousKeyId, ctx.tenantId, opts.db).catch((err) => {
      // Harmless: the old key no longer matches the launch's key, so it is refused anyway.
      console.warn(`[sites] old page key routing not removed for ${ctx.tenantId}/${campaignId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    });
  }
  return { key: updated, previousKeyId };
}

// ---- Resolving a key a page carries ----------------------------------------------------------

const KEY_CACHE_MS = 60_000;
const UNKNOWN_KEY_CACHE_MS = 10_000;
const PAGE_KEY_CACHE_MS = 30_000;
const MAX_CACHE_ENTRIES = 5_000;

const keyCache = new Map<string, { rec: PageKeyRecord | null; until: number }>();
const pageKeyCache = new Map<string, { key: PageKey | null; until: number }>();

function remember<V>(cache: Map<string, V>, key: string, value: V): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

/** Drop this instance's cached routing and key (call after a replace). */
export function invalidatePageKeyCaches(keyId: string, tenantId: string, campaignId: string): void {
  keyCache.delete(keyId);
  pageKeyCache.delete(`${tenantId}/${campaignId}`);
}

/** Test helper. */
export function __resetPageKeyCaches(): void {
  keyCache.clear();
  pageKeyCache.clear();
}

export type ResolvedPageKey = { ctx: TenantContext; key: PageKey };

/**
 * A page key → its launch, or null when the key is unknown or was replaced. The tenant and the
 * launch come only from the key's records, never from the request. The context is a public
 * request's (`tenant_param`, routing only, never a grant), so what it records is the person's own
 * doing, as on the hosted form, not a connected product's. Throws when the control plane can't be
 * read (the caller answers 503).
 */
export async function resolvePageKey(keyId: string, nowMs: number, db?: FirestoreLike): Promise<ResolvedPageKey | null> {
  if (!isPageKeyId(keyId)) return null; // not a page key: no read
  const hit = keyCache.get(keyId);
  let rec: PageKeyRecord | null;
  if (hit && hit.until > nowMs) rec = hit.rec;
  else {
    rec = await getPageKey(keyId, db);
    remember(keyCache, keyId, { rec, until: nowMs + (rec ? KEY_CACHE_MS : UNKNOWN_KEY_CACHE_MS) });
  }
  if (!rec) return null;
  const ctx: TenantContext = { tenantId: rec.tenantId, region: rec.region, source: "tenant_param" };
  const cacheKey = `${rec.tenantId}/${rec.campaignId}`;
  const cached = pageKeyCache.get(cacheKey);
  let key: PageKey | null;
  if (cached && cached.until > nowMs) key = cached.key;
  else {
    key = await forTenant(ctx, db).pageKeys.getById(rec.campaignId);
    remember(pageKeyCache, cacheKey, { key, until: nowMs + PAGE_KEY_CACHE_MS });
  }
  if (!key || key.keyId !== keyId || key.campaignId !== rec.campaignId) return null;
  return { ctx, key };
}
