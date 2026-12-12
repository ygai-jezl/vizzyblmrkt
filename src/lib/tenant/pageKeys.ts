import { getDb, isAlreadyExists } from "./firestore";
import type { FirestoreLike } from "./types";
import { TenantIsolationError } from "./errors";
import type { Region } from "@/lib/types/tenant";

/**
 * Control-plane routing for launch page keys (SITES_PAGE_KEYS_ENABLED). A request from a page on a
 * brand's own site carries only its page key and has no tenant context yet, so
 * `page_keys/{keyId}` maps it to its tenant, region and launch: the same pattern as
 * `launch_keys` (./launchKeys.ts), in its own collection so a page key never routes as a site key
 * or the other way round. It holds no personal data and no secret.
 *
 * Write order: on make, the regional page key first, then this lookup. On replace, the new lookup
 * first, then the regional key's new id, then the old lookup is deleted; a request is trusted
 * only when the regional key still names the key it presented, so the old key stops as soon as
 * the regional key changes (bounded by the resolver's caches).
 */

const COLLECTION = "page_keys";

export interface PageKeyRecord {
  keyId: string;
  tenantId: string;
  region: Region;
  campaignId: string;
  createdAt: string;
}

function defaultDb(): FirestoreLike {
  return getDb() as unknown as FirestoreLike;
}

/** Register a new key id. Atomic create: a key id is never re-pointed. */
export async function putPageKey(rec: PageKeyRecord, db: FirestoreLike = defaultDb()): Promise<void> {
  try {
    await db.collection(COLLECTION).doc(rec.keyId).create({ ...rec });
  } catch (err) {
    if (isAlreadyExists(err)) {
      throw new TenantIsolationError(`${COLLECTION}/${rec.keyId} already exists`);
    }
    throw err;
  }
}

export async function getPageKey(keyId: string, db: FirestoreLike = defaultDb()): Promise<PageKeyRecord | null> {
  if (!keyId) return null;
  const snap = await db.collection(COLLECTION).doc(keyId).get();
  if (!snap.exists) return null;
  const d = snap.data() ?? {};
  if (typeof d.tenantId !== "string" || typeof d.region !== "string" || typeof d.campaignId !== "string") {
    return null;
  }
  return {
    keyId,
    tenantId: d.tenantId,
    region: d.region as Region,
    campaignId: d.campaignId,
    createdAt: typeof d.createdAt === "string" ? d.createdAt : "",
  };
}

/** Remove a key's routing. Only the owning tenant may delete it. */
export async function deletePageKey(keyId: string, tenantId: string, db: FirestoreLike = defaultDb()): Promise<void> {
  const ref = db.collection(COLLECTION).doc(keyId);
  const snap = await ref.get();
  if (!snap.exists) return;
  if ((snap.data() ?? {}).tenantId !== tenantId) {
    throw new TenantIsolationError(`${COLLECTION}/${keyId} belongs to another tenant`);
  }
  await ref.delete();
}
