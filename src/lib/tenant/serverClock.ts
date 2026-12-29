import { getDb } from "./firestore";
import type { FirestoreLike } from "./types";

/**
 * What to add to this computer's clock to get Google's, in milliseconds. Asking takes a moment, so
 * the truth is somewhere between the two: over zero when this clock is behind.
 */
export interface ClockGap {
  least: number;
  most: number;
}

/**
 * How far this computer's clock is from Google's, by the time Firestore says it read a brand's record
 * at. For what goes by this clock where Google's counts, such as the moment before which Firebase
 * ends an account's sign-ins (src/lib/brands/stop.ts). Null when the read doesn't say.
 */
export async function clockGap(tenantId: string, db: FirestoreLike = getDb() as unknown as FirestoreLike): Promise<ClockGap | null> {
  const asked = Date.now();
  const snap = await db.collection("tenants").doc(tenantId).get();
  const answered = Date.now();
  const at = snap.readTime?.toMillis();
  return typeof at === "number" ? { least: at - answered, most: at - asked } : null;
}

/**
 * The time by Google's clock, as near as one read tells it: half way between asking and the answer.
 * For a script that decides what is due, or how long ago something was, on a computer whose clock may
 * be off. This computer's own when the read doesn't say.
 */
export async function googleNow(tenantId: string, db?: FirestoreLike): Promise<number> {
  const gap = await clockGap(tenantId, db);
  return Date.now() + (gap ? Math.round((gap.least + gap.most) / 2) : 0);
}
