import { getDb } from "./firestore";
import type { FirestoreLike } from "./types";

/**
 * The brand record's count of voice chats AI read today (VOICE_INSIGHTS_ENABLED, ADR-0032), for the
 * tick's daily cap. Changed in a transaction so two runs never both pass the cap. The chats and
 * their summaries are read and written through forTenant(ctx).signups.
 */

/**
 * Take one read from the brand's daily allowance (`day` is the UTC date). Returns false, and
 * counts nothing, when `cap` reads were already made that day.
 */
export async function takeVoiceInsightCall(
  tenantId: string,
  day: string,
  cap: number,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<boolean> {
  const ref = db.collection("tenants").doc(tenantId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const raw = snap.data()?.voiceInsightCalls as { day?: unknown; count?: unknown } | undefined;
    const used = raw?.day === day && typeof raw.count === "number" ? raw.count : 0;
    if (used >= cap) return false;
    tx.update(ref, { voiceInsightCalls: { day, count: used + 1 } });
    return true;
  });
}
