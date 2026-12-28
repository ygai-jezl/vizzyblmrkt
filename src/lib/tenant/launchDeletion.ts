import { forTenant } from "./repository";
import type { WhereClause } from "./repository";
import {
  recordLaunchDeletion,
  writeAuditObject,
  auditEntryId,
  type LaunchDeletionAudit,
  type LaunchDeletionCounts,
} from "./audit";
import { gcsAuditSink, type AuditObjectSink } from "./auditSink";
import { TenantIsolationError } from "./errors";
import { builtPageStoreOf, type BuiltPageStores } from "./builtPageStore";
import { clearLivePage, clearPreviewsOf, rebuildAddress } from "./liveAddresses";
import { livePageStoreOf, type LivePageStores } from "./livePageStore";
import { deleteLaunchKey } from "./launchKeys";
import { deletePageKey } from "./pageKeys";
import { deletePageReportsFor } from "./pageReports";
import { getPageTakedown, liftPageTakedown } from "./pageTakedowns";
import { eraseHistory } from "./ontologyEvents";
import { waitlistJourneyId } from "@/lib/lifecycle/waitlist/ids";
import { isPersonLinksEnabled } from "@/lib/audience/flags";
import { voiceThemesDocId } from "@/lib/types/voiceThemes";
import type { FirestoreLike, TenantContext } from "./types";

export interface DeleteLaunchResult {
  campaignName: string;
  deleted: LaunchDeletionCounts;
  /**
   * Whether the authoritative WORM outcome record was durably persisted. The
   * purge always has at least the durable "initiated" WORM record (it gates the
   * purge), so the trail is never empty — but if every outcome-write attempt
   * fails, this is false and the caller MUST surface/alert that the final record
   * (counts + completed/failed) needs reconciliation. Never silently a 200.
   */
  auditComplete: boolean;
}

const WORM_WRITE_ATTEMPTS = 3;

/**
 * Permanently delete a launch and everything it owns, then append an immutable
 * audit record. This is the destructive "clean up the database, keep the trail"
 * operation behind DELETE /api/admin/campaigns/[id].
 *
 * Tenant-scoped throughout: forTenant() partitions every read and delete to
 * `ctx`'s tenant, so this can only ever purge the caller's OWN launch — a
 * guessed/foreign campaign id reads as absent (→ TenantIsolationError → 404).
 *
 * Purge order deletes CHILDREN first (signups → broadcasts → journeys → email
 * jobs) and the campaign doc LAST: if the run fails partway, the campaign still
 * exists so an operator can see the launch and retry, rather than orphaning
 * child rows under a vanished launch.
 *
 * Two-phase audit, so no deletion can ever happen untraceably:
 *   1. An immutable "initiated" record is written to the WORM store BEFORE any
 *      destructive write. If that write fails, the purge is ABORTED — there is no
 *      data loss without a durable intent record. This also covers a process that
 *      dies mid-purge (the initiated record survives).
 *   2. After the purge, a "completed" (or "failed", with partial counts + error)
 *      record is written to the WORM store (authoritative) and the Firestore index.
 * The audit captures counts only; the erased signup PII is never copied into it
 * (GDPR-erasure + residency safe).
 *
 * `db` and `sink` are injected by tests (a fake Firestore + a fake WORM sink);
 * production omits them and they default to the real regional/control databases
 * and the GCS WORM bucket.
 */
export async function deleteLaunch(
  ctx: TenantContext,
  campaignId: string,
  opts: { reason?: string } & BuiltPageStores & LivePageStores = {},
  db?: FirestoreLike,
  sink: AuditObjectSink = gcsAuditSink(),
): Promise<DeleteLaunchResult> {
  const repo = forTenant(ctx, db);

  const campaign = await repo.campaigns.getById(campaignId);
  if (!campaign) {
    // Same message shape as the repository's own ownership failures; the route
    // maps it to 404 rather than leaking whether the id exists in another tenant.
    throw new TenantIsolationError(
      `campaigns/${campaignId} not found in tenant ${ctx.tenantId}`,
    );
  }

  const where: WhereClause[] = [["campaignId", "==", campaignId]];
  const deleted: LaunchDeletionCounts = {
    campaigns: 0,
    signups: 0,
    broadcasts: 0,
    journeys: 0,
    emailJobs: 0,
  };

  const auditBase: Omit<LaunchDeletionAudit, "status" | "error" | "errorCode"> = {
    action: "launch.delete",
    actorUid: ctx.userId,
    actorEmail: ctx.email,
    actorRole: ctx.role,
    tenantId: ctx.tenantId,
    region: ctx.region,
    campaignId,
    campaignName: campaign.waitlistName,
    deleted,
    ...(opts.reason ? { reason: opts.reason } : {}),
    createdAt: new Date().toISOString(),
  };

  // Phase 1 — durable INTENT record before any destructive write. A WORM failure
  // here throws and aborts the purge (no data loss without a trail). `deleted` is
  // all-zero at this point, which is correct: nothing has been purged yet.
  await writeAuditObject({ ...auditBase, status: "initiated" }, sink);

  // Phase 2 — purge, then the OUTCOME record.
  try {
    deleted.signups = await repo.signups.deleteWhere(where);
    // Their person records list the launch until the lifecycle tick re-syncs them
    // (AUDIENCE_PERSON_LINKS_ENABLED). Flagged after the sign-ups go, so a sync can't run in
    // between and keep the link; the records still name the launch, so the query finds them.
    if (isPersonLinksEnabled()) {
      await flagLaunchPeople(repo, campaignId).catch((err) => {
        console.warn(`[launch-delete] flagging people failed tenant=${ctx.tenantId}:`, err instanceof Error ? err.message : "error");
      });
    }
    deleted.broadcasts = await repo.broadcasts.deleteWhere(where);
    deleted.journeys = await repo.journeys.deleteWhere(where);
    deleted.emailJobs = await repo.emailJobs.deleteWhere(where);
    // Invites (nav v2 phase 4) belong to the launch too; recorded only when present.
    const invites = await repo.invites.deleteWhere(where);
    const inviteWaves = await repo.inviteWaves.deleteWhere(where);
    if (invites) deleted.invites = invites;
    if (inviteWaves) deleted.inviteWaves = inviteWaves;
    // The launch's site key: its routing first, so the key stops working, then the key.
    const siteKey = await repo.siteKeys.getById(campaignId);
    if (siteKey) {
      await deleteLaunchKey(siteKey.keyId, ctx.tenantId, db);
      await repo.siteKeys.delete(campaignId);
      deleted.siteKeys = 1;
    }
    // Its page key (SITES_PAGE_KEYS_ENABLED) the same way: the routing first, then the key.
    const pageKey = await repo.pageKeys.getById(campaignId);
    if (pageKey) {
      await deletePageKey(pageKey.keyId, ctx.tenantId, db);
      await repo.pageKeys.delete(campaignId);
      deleted.pageKeys = 1;
    }
    // Its test sign-ups (SITES_TEST_SIGNUPS_ENABLED), which would go within a day anyway.
    const testSignups = await repo.testSignups.deleteWhere(where);
    if (testSignups) deleted.testSignups = testSignups;
    // The pages that carried its waitlist (Your pages): only their addresses and when they were seen.
    const launchPages = await repo.launchPages.deleteWhere(where);
    if (launchPages) deleted.launchPages = launchPages;
    // Its page made from blocks (SITES_PUBLISH_ENABLED) and every version of it.
    const sitePageVersions = await repo.sitePageVersions.deleteWhere(where);
    if (sitePageVersions) deleted.sitePageVersions = sitePageVersions;
    if (await repo.sitePages.getById(campaignId)) {
      await repo.sitePages.delete(campaignId);
      deleted.sitePages = 1;
    }
    // Its page built in an editor (SITES_HOSTING_ENABLED): off its public address first, then the
    // files, so a failure leaves the record to find them by and the deletion can be tried again.
    if (await deleteBuiltPage(ctx, campaignId, opts, db)) deleted.builtPages = 1;
    // What people said on its voice chats (ADR-0032): one document per launch, whatever any switch says.
    if (await repo.voiceThemes.getById(voiceThemesDocId(campaignId))) {
      await repo.voiceThemes.delete(voiceThemesDocId(campaignId));
      deleted.voiceThemes = 1;
    }
    // The launch's waitlist journey on the lifecycle engine (engine move): its
    // enrolments, versions, counters and translations, then the journey itself.
    const waitlistEnrolments = await repo.waitlistEnrolments.deleteWhere(where);
    const waitlistJourney = waitlistJourneyId(campaignId);
    await repo.lifecycleVersions.deleteWhere([["journeyId", "==", waitlistJourney]]);
    await repo.lifecycleCounters.deleteWhere([["journeyId", "==", waitlistJourney]]);
    await repo.translations.deleteWhere([["journeyId", "==", waitlistJourney]]);
    if (await repo.lifecycleJourneys.getById(waitlistJourney)) {
      await repo.lifecycleJourneys.delete(waitlistJourney);
      deleted.waitlistJourneys = 1;
    }
    if (waitlistEnrolments) deleted.waitlistEnrolments = waitlistEnrolments;
    // The AI drafts of its emails, on either engine, whatever any switch says.
    const aiDrafts = await repo.aiDrafts.deleteWhere(where);
    if (aiDrafts) deleted.aiDrafts = aiDrafts;
    // The idea's event history and the agent actions about it, before the launch itself goes.
    const history = await eraseHistory(ctx, { recordKey: `idea:${campaignId}` }, { db });
    if (history.events) deleted.events = history.events;
    if (history.agentActions) deleted.agentActions = history.agentActions;
    // What visitors reported about its page, and a take down (control plane). A page that is down
    // stays down, with its reports to restore it from, until its idea is gone: a deletion that fails
    // on the way never puts it back.
    const down = await getPageTakedown(ctx.tenantId, campaignId, db);
    const eraseReports = async () => {
      const pageReports = await deletePageReportsFor(ctx.tenantId, campaignId, db);
      if (pageReports) deleted.pageReports = pageReports;
    };
    if (!down) await eraseReports();
    await repo.campaigns.delete(campaignId);
    deleted.campaigns = 1;
    if (await liftPageTakedown(ctx.tenantId, campaignId, db)) deleted.pageTakedowns = 1;
    if (down) await eraseReports();
    // Once more, for a page an editor saved while the rest was being deleted. A save that ends after
    // this finds the idea gone and takes itself away (src/lib/sites/built/drafts.ts).
    if (await clearLateBuiltPage(ctx, campaignId, opts, db)) deleted.builtPages = 1;
  } catch (err) {
    await emitOutcome(
      {
        ...auditBase,
        status: "failed",
        error: errorMessage(err),
        ...(errorCode(err) ? { errorCode: errorCode(err) } : {}),
      },
      db,
      sink,
    );
    throw err;
  }

  const { wormPersisted } = await emitOutcome(
    { ...auditBase, status: "completed" },
    db,
    sink,
  );
  return { campaignName: campaign.waitlistName, deleted, auditComplete: wormPersisted };
}

/** The idea's page built in an editor: what is public first, then its files, then its record. False when it has none. */
async function deleteBuiltPage(ctx: TenantContext, campaignId: string, stores: BuiltPageStores & LivePageStores, db?: FirestoreLike): Promise<boolean> {
  const { builtPages } = forTenant(ctx, db);
  const page = await builtPages.getById(campaignId);
  if (!page) return false;
  await clearLivePage(ctx, campaignId, { ...stores, db, controlDb: db });
  const files = builtPageStoreOf(stores);
  if (files.ready(ctx.region)) await files.removeAll({ region: ctx.region, tenantId: ctx.tenantId, campaignId });
  // A copy that no longer says where drafts are kept can't delete this one's files: stop, so it's put right.
  else if (page.draft || page.versions?.length) throw new Error("built_page_storage_not_set");
  await builtPages.deleteWhere([["campaignId", "==", campaignId]]);
  return true;
}

/**
 * What a save or a publish left behind while its idea was being deleted: what is public, its files,
 * even with no record, then its record, and the brand's address once more. The idea is gone by now,
 * so what can't be cleared is logged and never fails the deletion, which couldn't be run again; the
 * daily pass puts the address right. True when there was a record.
 */
async function clearLateBuiltPage(ctx: TenantContext, campaignId: string, stores: BuiltPageStores & LivePageStores, db?: FirestoreLike): Promise<boolean> {
  try {
    const live = { ...stores, db, controlDb: db };
    await clearLivePage(ctx, campaignId, live);
    const files = builtPageStoreOf(stores);
    if (files.ready(ctx.region)) await files.removeAll({ region: ctx.region, tenantId: ctx.tenantId, campaignId });
    const had = (await forTenant(ctx, db).builtPages.deleteWhere([["campaignId", "==", campaignId]])) > 0;
    if (livePageStoreOf(stores).ready()) await rebuildAddress(ctx, live);
    // A preview opened meanwhile, whose record went with the rest.
    await clearPreviewsOf(ctx, campaignId, live);
    return had;
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[built_pages] a deleted idea's page wasn't looked for once more", tenantId: ctx.tenantId, campaignId, error: errorMessage(err).slice(0, 200) }));
    return false;
  }
}

/**
 * Write the OUTCOME record. The purge has already happened by now, so we must
 * never throw back to the caller (that would misreport an already-completed
 * deletion). We write the authoritative WORM object with a few retries; if every
 * attempt fails we log the full entry at ERROR and report `wormPersisted: false`
 * so the caller surfaces the gap instead of returning a silent 200.
 *
 * IMPORTANT — the trail is never empty even here: the purge only runs AFTER the
 * "initiated" WORM record was durably written (phase 1 awaits it and aborts on
 * failure), so a durable record of WHO/WHEN/WHAT-launch always exists; only the
 * final counts + completed/failed status would be missing, and that is exactly
 * what `auditComplete: false` flags for reconciliation. The Firestore index copy
 * is strictly best-effort (tamperable, non-authoritative).
 */
/** Flag every person on the launch for a re-sync, a page at a time. */
async function flagLaunchPeople(repo: ReturnType<typeof forTenant>, campaignId: string): Promise<void> {
  const PAGE = 200;
  let after: string | null = null;
  for (;;) {
    const page = await repo.contacts.find({
      where: [["campaignIds", "array-contains", campaignId]],
      orderBy: [["createdAt", "desc"]],
      limit: PAGE,
      ...(after ? { startAfter: [after] } : {}),
    });
    await Promise.all(page.map((c) => repo.contacts.update(c.id, { needsSync: true })));
    if (page.length < PAGE) return;
    after = page[page.length - 1]!.createdAt;
  }
}

async function emitOutcome(
  entry: LaunchDeletionAudit,
  db: FirestoreLike | undefined,
  sink: AuditObjectSink,
): Promise<{ wormPersisted: boolean }> {
  let wormErr: unknown;
  for (let attempt = 1; attempt <= WORM_WRITE_ATTEMPTS; attempt += 1) {
    try {
      await writeAuditObject(entry, sink);
      wormErr = undefined;
      break;
    } catch (err) {
      wormErr = err;
    }
  }
  if (wormErr) {
    console.error(
      `[audit] WORM audit write FAILED after ${WORM_WRITE_ATTEMPTS} attempts for ${auditEntryId(entry)}: ${JSON.stringify(entry)}`,
      wormErr,
    );
  }
  try {
    await recordLaunchDeletion(entry, db);
  } catch (err) {
    console.error(
      `[audit] Firestore audit index write failed for ${auditEntryId(entry)}`,
      err,
    );
  }
  return { wormPersisted: !wormErr };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The structured failure code (Firestore gRPC codes are strings or numbers), if
 * the error carries one — captured on the audit trail for forensic triage.
 */
function errorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string" || typeof code === "number") return String(code);
  }
  return undefined;
}
