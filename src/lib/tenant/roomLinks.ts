import { getDb, isAlreadyExists } from "./firestore";
import type { FirestoreLike } from "./types";
import { TenantIsolationError } from "./errors";
import type { Region } from "@/lib/types/tenant";

/**
 * Control-plane routing for data room links (RAISE_ROOM_LINKS_ENABLED). A visit to /room/<token> has
 * no tenant context yet, so `room_links/{hash}` maps the token's sha256 to its brand, region and
 * person: the same pattern as `launch_keys` (./launchKeys.ts), in its own collection. It holds NO
 * PII and never the token itself: only its hash, a brand id, a region and a person id. The page is
 * only shown once the brand's own room, in its regional database, still names this token for that
 * person.
 *
 * Write order: the brand's room first, then this row; to switch a link off, delete this row FIRST so
 * the link stops routing, then the room's entry.
 */

const COLLECTION = "room_links";

export interface RoomLinkRecord {
  /** sha256 of the token, hex. */
  hash: string;
  tenantId: string;
  region: Region;
  personId: string;
  createdAt: string;
}

const HASH = /^[0-9a-f]{64}$/;

function defaultDb(): FirestoreLike {
  return getDb() as unknown as FirestoreLike;
}

/** Register a new link. Atomic create: a hash never moves to another brand. */
export async function putRoomLink(rec: RoomLinkRecord, db: FirestoreLike = defaultDb()): Promise<void> {
  if (!HASH.test(rec.hash)) throw new TenantIsolationError(`${COLLECTION}: not a hash`);
  try {
    await db.collection(COLLECTION).doc(rec.hash).create({ ...rec });
  } catch (err) {
    if (isAlreadyExists(err)) throw new TenantIsolationError(`${COLLECTION}/${rec.hash.slice(0, 8)} already exists`);
    throw err;
  }
}

/** The routing row for a hash, or null. Reads one doc whatever the hash is, so an unknown one costs the same as a known one. */
export async function getRoomLink(hash: string, db: FirestoreLike = defaultDb()): Promise<RoomLinkRecord | null> {
  const id = HASH.test(hash) ? hash : "0".repeat(64);
  const snap = await db.collection(COLLECTION).doc(id).get();
  if (!snap.exists || id !== hash) return null;
  const d = snap.data() ?? {};
  if (typeof d.tenantId !== "string" || typeof d.region !== "string" || typeof d.personId !== "string") return null;
  return { hash, tenantId: d.tenantId, region: d.region as Region, personId: d.personId, createdAt: typeof d.createdAt === "string" ? d.createdAt : "" };
}

/**
 * The person behind a link has a new id (their email came, or changed): its row names them as they
 * are now. Only the owning brand may, and nothing else in the row changes. An unknown hash stays unknown.
 */
export async function repointRoomLink(hash: string, tenantId: string, personId: string, db: FirestoreLike = defaultDb()): Promise<void> {
  if (!HASH.test(hash)) return;
  const ref = db.collection(COLLECTION).doc(hash);
  const snap = await ref.get();
  if (!snap.exists) return;
  const row = snap.data() ?? {};
  if (row.tenantId !== tenantId) throw new TenantIsolationError(`${COLLECTION}/${hash.slice(0, 8)} belongs to another tenant`);
  if (row.personId !== personId) await ref.update({ personId });
}

/**
 * Every row of one brand's that names a person, gone: their erase, for a row the room no longer
 * names (a write that failed, or one made as the erase ran). Equality only, so no composite index.
 */
export async function deleteRoomLinksOf(tenantId: string, personId: string, db: FirestoreLike = defaultDb()): Promise<void> {
  if (!tenantId || !personId) return;
  const PAGE = 200;
  for (;;) {
    const snap = await db.collection(COLLECTION).where("tenantId", "==", tenantId).where("personId", "==", personId).limit(PAGE).get();
    await Promise.all(snap.docs.map((d) => db.collection(COLLECTION).doc(d.id).delete()));
    if (snap.docs.length < PAGE) return;
  }
}

/** Stop a link routing. Only the owning brand may delete it; an unknown hash is already gone. */
export async function deleteRoomLink(hash: string, tenantId: string, db: FirestoreLike = defaultDb()): Promise<void> {
  if (!HASH.test(hash)) return;
  const ref = db.collection(COLLECTION).doc(hash);
  const snap = await ref.get();
  if (!snap.exists) return;
  if ((snap.data() ?? {}).tenantId !== tenantId) throw new TenantIsolationError(`${COLLECTION}/${hash.slice(0, 8)} belongs to another tenant`);
  await ref.delete();
}
