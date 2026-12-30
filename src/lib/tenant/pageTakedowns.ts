import { getDb, isAlreadyExists } from "./firestore";
import type { DocRefLike, FirestoreLike } from "./types";

/**
 * Pages taken down by the people who run this copy (SITES_PUBLISH_ENABLED), one per idea: while one
 * is here the idea's address says the page isn't available and its sign-up route refuses. Control
 * plane, `page_takedowns/{tenantId}~{campaignId}`, since the public page reads it before it knows
 * anything else and the operators' list reads across brands. Keeps the reason, the report it came
 * from and who took it down (a user id). Lifted on restore and by nothing the brand does: it outlives
 * the idea, so an idea made again under the same id is still down.
 */

const COLLECTION = "page_takedowns";

export interface PageTakedownRecord {
  tenantId: string;
  campaignId: string;
  reason: string;
  reportId: string | null;
  takenDownAt: string;
  takenDownBy: string;
}

function defaultDb(): FirestoreLike {
  return getDb() as unknown as FirestoreLike;
}

/** The record's id. A brand id never holds a tilde, so two ideas never share one. */
export function pageTakedownId(tenantId: string, campaignId: string): string {
  return `${tenantId}~${campaignId}`;
}

/** Where an idea's take down is kept, for a write that decides on its reports too (pageReports.ts). */
export function pageTakedownRef(tenantId: string, campaignId: string, db: FirestoreLike): DocRefLike {
  if (!nameable(tenantId, campaignId)) throw new Error("page_takedowns needs a brand and an idea id");
  return db.collection(COLLECTION).doc(pageTakedownId(tenantId, campaignId));
}

/** Take a page down with no report. False when it is already down: the first take down stands. */
export async function putPageTakedown(rec: PageTakedownRecord, db: FirestoreLike = defaultDb()): Promise<boolean> {
  const ref = pageTakedownRef(rec.tenantId, rec.campaignId, db);
  try {
    await ref.create({ ...rec });
    return true;
  } catch (err) {
    if (isAlreadyExists(err)) return false;
    throw err;
  }
}

/** Whether a brand and idea can name a record: an address can carry anything, and no idea's id holds a slash. */
function nameable(tenantId: string, campaignId: string): boolean {
  return Boolean(tenantId && campaignId) && !tenantId.includes("~") && !`${tenantId}${campaignId}`.includes("/");
}

export async function getPageTakedown(tenantId: string, campaignId: string, db: FirestoreLike = defaultDb()): Promise<PageTakedownRecord | null> {
  if (!nameable(tenantId, campaignId)) return null;
  const snap = await db.collection(COLLECTION).doc(pageTakedownId(tenantId, campaignId)).get();
  if (!snap.exists) return null;
  const d = snap.data() ?? {};
  // Read back only what was written for this brand and idea.
  if (d.tenantId !== tenantId || d.campaignId !== campaignId) return null;
  return {
    tenantId,
    campaignId,
    reason: typeof d.reason === "string" ? d.reason : "",
    reportId: typeof d.reportId === "string" ? d.reportId : null,
    takenDownAt: typeof d.takenDownAt === "string" ? d.takenDownAt : "",
    takenDownBy: typeof d.takenDownBy === "string" ? d.takenDownBy : "",
  };
}

/** Lift a take down with no report to decide on. False when there was none. */
export async function liftPageTakedown(tenantId: string, campaignId: string, db: FirestoreLike = defaultDb()): Promise<boolean> {
  if (!nameable(tenantId, campaignId)) return false;
  const ref = db.collection(COLLECTION).doc(pageTakedownId(tenantId, campaignId));
  const snap = await ref.get();
  if (!snap.exists) return false;
  await ref.delete();
  return true;
}
