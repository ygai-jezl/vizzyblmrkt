import { getDb } from "./firestore";
import type { FirestoreLike } from "./types";

/**
 * Take one reading of an idea's words from the brand's day (`day` is the UTC date), as
 * takeTranslationCall. The count is the brand's, not an idea's. False once `cap` are used.
 */
export async function takeIdeaDraft(tenantId: string, day: string, cap: number, db: FirestoreLike = getDb() as unknown as FirestoreLike): Promise<boolean> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists) return false;
    const raw = snap.data()?.ideaDrafts as { day?: unknown; count?: unknown } | undefined;
    const used = raw?.day === day && typeof raw.count === "number" ? raw.count : 0;
    if (used >= cap) return false;
    txn.update(ref, { ideaDrafts: { day, count: used + 1 } });
    return true;
  });
}
