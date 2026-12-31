import { randomBytes } from "node:crypto";
import { isIndexNotReady } from "./errors";
import { getDb } from "./firestore";
import { pageTakedownRef } from "./pageTakedowns";
import type { FirestoreLike } from "./types";
import type { Region } from "@/lib/types/tenant";

/**
 * Reports visitors send from Report this page on a page we host (SITES_PUBLISH_ENABLED). Control
 * plane, `page_reports/{id}`: the people who run this copy (LOOPS_OPERATOR_EMAILS) read them across
 * every brand, so they can't live in one brand's region. A report keeps the brand, the idea, the
 * reason, the visitor's words, its state and times. Never the visitor's name, address, IP or
 * browser: the form asks them to leave personal details out. Erased with the idea, but for the one
 * its page was taken down for, which stays as long as the take down does (./pageTakedowns.ts).
 */

const COLLECTION = "page_reports";

/** Why a visitor reported a page. */
export const PAGE_REPORT_REASONS = ["impersonation", "scam", "illegal", "spam", "other"] as const;
export type PageReportReason = (typeof PAGE_REPORT_REASONS)[number];

/** open: waiting; dismissed: nothing to do; taken_down: the page came down for it; restored: it came down, then back. */
export const PAGE_REPORT_STATES = ["open", "dismissed", "taken_down", "restored"] as const;
export type PageReportState = (typeof PAGE_REPORT_STATES)[number];

/** How many reports a list reads at once, sorted in code. */
export const PAGE_REPORTS_LISTED = 300;

export interface PageReportRecord {
  id: string;
  tenantId: string;
  region: Region;
  campaignId: string;
  reason: PageReportReason;
  details: string;
  state: PageReportState;
  createdAt: string;
  /** When someone who runs the copy decided, and their user id. */
  decidedAt: string | null;
  decidedBy: string | null;
}

function defaultDb(): FirestoreLike {
  return getDb() as unknown as FirestoreLike;
}

function read(id: string, d: Record<string, unknown> | undefined): PageReportRecord | null {
  if (!d || typeof d.tenantId !== "string" || typeof d.campaignId !== "string" || typeof d.region !== "string") return null;
  const reason = (PAGE_REPORT_REASONS as readonly string[]).includes(d.reason as string) ? (d.reason as PageReportReason) : "other";
  const state = (PAGE_REPORT_STATES as readonly string[]).includes(d.state as string) ? (d.state as PageReportState) : "open";
  return {
    id,
    tenantId: d.tenantId,
    region: d.region as Region,
    campaignId: d.campaignId,
    reason,
    details: typeof d.details === "string" ? d.details : "",
    state,
    createdAt: typeof d.createdAt === "string" ? d.createdAt : "",
    decidedAt: typeof d.decidedAt === "string" ? d.decidedAt : null,
    decidedBy: typeof d.decidedBy === "string" ? d.decidedBy : null,
  };
}

/** Keep a new report, open. The id is random, so nobody can guess another's. */
export async function addPageReport(
  rec: Pick<PageReportRecord, "tenantId" | "region" | "campaignId" | "reason" | "details" | "createdAt">,
  db: FirestoreLike = defaultDb(),
): Promise<PageReportRecord> {
  const id = `prp_${randomBytes(12).toString("hex")}`;
  const row: PageReportRecord = { id, ...rec, state: "open", decidedAt: null, decidedBy: null };
  await db.collection(COLLECTION).doc(id).create({ ...row });
  return row;
}

export async function getPageReport(id: string, db: FirestoreLike = defaultDb()): Promise<PageReportRecord | null> {
  if (!id) return null;
  const snap = await db.collection(COLLECTION).doc(id).get();
  return snap.exists ? read(id, snap.data()) : null;
}

/**
 * Reports in one state, newest first: the newest PAGE_REPORTS_LISTED, or `upTo`, and whether there are
 * `more`. Firestore orders them, on the index page_reports (state, createdAt desc), so past that many the
 * list is still the newest and not whichever the database returns first. While the index is missing or
 * still building after a deploy, the rows come unordered and are sorted here, as before. One that can't
 * be read is left out, and never hides that there are older ones.
 */
export async function listPageReports(state: PageReportState, db: FirestoreLike = defaultDb(), upTo = PAGE_REPORTS_LISTED): Promise<{ reports: PageReportRecord[]; more: boolean }> {
  const inState = db.collection(COLLECTION).where("state", "==", state);
  const snap = await inState
    .orderBy("createdAt", "desc")
    .limit(upTo + 1)
    .get()
    .catch((err: unknown) => {
      if (!isIndexNotReady(err)) throw err;
      console.warn(`[page-reports] ${state} reports read unordered: the page_reports index is missing or building`);
      return inState.limit(upTo + 1).get();
    });
  const reports = snap.docs
    .map((d) => read(d.id, d.data()))
    .filter((r): r is PageReportRecord => r !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { reports: reports.slice(0, upTo), more: snap.docs.length > upTo };
}

/**
 * One idea's reports, newest first, up to PAGE_REPORTS_LISTED, in one state when `state` is given.
 * Equality filters only, so no composite index is needed.
 */
export async function listPageReportsFor(tenantId: string, campaignId: string, db: FirestoreLike = defaultDb(), state?: PageReportState): Promise<PageReportRecord[]> {
  let query = db.collection(COLLECTION).where("tenantId", "==", tenantId).where("campaignId", "==", campaignId);
  if (state) query = query.where("state", "==", state);
  const snap = await query.limit(PAGE_REPORTS_LISTED).get();
  return snap.docs
    .map((d) => read(d.id, d.data()))
    .filter((r): r is PageReportRecord => r !== null && r.tenantId === tenantId && r.campaignId === campaignId && (!state || r.state === state))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** How many rounds of PAGE_REPORTS_LISTED a change to every one of an idea's reports reads at most. */
const ROUNDS = 50;

export interface PageReportDecision {
  from: PageReportState;
  state: Exclude<PageReportState, "open">;
  decidedAt: string;
  decidedBy: string;
}

/**
 * Decide on a report, and take its page down or lift that, in one write. So a page that is down
 * always has a report under Taken down to restore it from, whoever decides what at the same moment.
 * False when the report isn't in `from` any more. With `follow`, for a page's other reports, the
 * page itself is left alone: the report only follows a take down that is there, or a lift that was.
 */
export async function decidePageReport(
  report: Pick<PageReportRecord, "id" | "tenantId" | "campaignId">,
  change: PageReportDecision,
  db: FirestoreLike = defaultDb(),
  o: { follow?: boolean } = {},
): Promise<boolean> {
  const ref = db.collection(COLLECTION).doc(report.id);
  const downRef = pageTakedownRef(report.tenantId, report.campaignId, db);
  const { from, ...decided } = change;
  return db.runTransaction(async (txn) => {
    const [snap, down] = [await txn.get(ref), await txn.get(downRef)];
    const now = snap.exists ? read(report.id, snap.data()) : null;
    if (!now) return false;
    // It went in with its answer lost, and the database runs this again.
    if (now.state === decided.state && now.decidedAt === decided.decidedAt && now.decidedBy === decided.decidedBy) return true;
    if (now.state !== from) return false;
    if (o.follow) {
      if (down.exists !== (decided.state === "taken_down")) return false;
    } else if (decided.state === "taken_down" && !down.exists) {
      txn.create(downRef, { tenantId: now.tenantId, campaignId: now.campaignId, reason: now.reason, reportId: now.id, takenDownAt: decided.decidedAt, takenDownBy: decided.decidedBy });
    } else if (decided.state === "restored" && down.exists) {
      txn.delete(downRef);
    }
    txn.update(ref, { ...decided });
    return true;
  });
}

/**
 * Have an idea's other reports follow a take down or a restore, round by round, so a page with more
 * reports than one read returns still has them all decided. Returns how many changed.
 */
export async function movePageReportsFor(tenantId: string, campaignId: string, change: PageReportDecision, db: FirestoreLike = defaultDb()): Promise<number> {
  let moved = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const rows = await listPageReportsFor(tenantId, campaignId, db, change.from);
    const done = (await Promise.all(rows.map((r) => decidePageReport(r, change, db, { follow: true })))).filter(Boolean).length;
    moved += done;
    // None moved: the page was put back, or taken down again, since.
    if (rows.length < PAGE_REPORTS_LISTED || !done) break;
  }
  return moved;
}

/**
 * Erase an idea's reports, with the idea, round by round. The one its page is down for stays, since
 * the page is restored from it; each is erased together with a look at the take down, so one made in
 * the same moment keeps its row too. Returns how many went.
 */
export async function deletePageReportsFor(tenantId: string, campaignId: string, db: FirestoreLike = defaultDb()): Promise<number> {
  const down = pageTakedownRef(tenantId, campaignId, db);
  const erase = (id: string) =>
    db.runTransaction(async (txn) => {
      if ((await txn.get(down)).data()?.reportId === id) return false;
      txn.delete(db.collection(COLLECTION).doc(id));
      return true;
    });
  let gone = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const rows = await listPageReportsFor(tenantId, campaignId, db);
    gone += (await Promise.all(rows.map((r) => erase(r.id)))).filter(Boolean).length;
    if (rows.length < PAGE_REPORTS_LISTED) break;
  }
  return gone;
}
