import { getDb, isAlreadyExists } from "./firestore";
import type { FirestoreLike } from "./types";
import { gcsAuditSink, type AuditObjectSink } from "./auditSink";
import type { Region } from "@/lib/types/tenant";
import type { TenantRole } from "@/lib/types/tenantUser";

/**
 * Append-only audit trail, written to TWO stores:
 *
 *  1. The WORM object store (GCS bucket with a locked retention policy) — the
 *     tamper-resistant SYSTEM-OF-RECORD. The runtime service account can append
 *     but can never read, overwrite, or delete a record (see auditSink.ts). This
 *     is what makes the trail resistant to tampering by the very operators it
 *     describes.
 *  2. The flat control-plane `audit_events` Firestore collection in the (default)
 *     database — a convenient, queryable OPERATIONAL INDEX for the in-app/admin
 *     view. DELIBERATELY separate from the regional data plane it describes, so
 *     purging a tenant's regional data can never cascade into its audit trail.
 *
 * COMPLIANCE NOTES (apply to BOTH stores):
 *  - PII-free by construction. We record WHO / WHEN / WHAT / HOW-MANY, never the
 *    erased end-user data, so the trail is compatible with GDPR erasure and the
 *    tenant's data-residency boundary (deleted signup PII does not reappear here,
 *    in this region or any other). `campaignName`/`actorEmail` are operational
 *    metadata about the launch and the operator, already held in the control
 *    plane (`tenants`, `tenant_users`) — not waitlist-member PII.
 *  - Append-only: both writers ONLY ever create, with a deterministic id/path so
 *    a retry is an idempotent no-op rather than a duplicate. Nothing in the app
 *    updates or deletes a record. The Firestore copy alone is NOT tamper-proof
 *    (the admin SDK bypasses Security Rules and Firestore IAM can't be scoped per
 *    collection) — that is exactly why the GCS WORM store is the authoritative
 *    record; the Firestore copy is a best-effort index.
 */

/** Per-collection counts of documents purged. Counts only — never the PII. */
export interface LaunchDeletionCounts {
  campaigns: number;
  signups: number;
  broadcasts: number;
  journeys: number;
  emailJobs: number;
  /** Invites and invite waves (nav v2 phase 4); present only when any were purged. */
  invites?: number;
  inviteWaves?: number;
  /** The launch's waitlist journey on the lifecycle engine and its enrolments (engine move); only when present. */
  waitlistJourneys?: number;
  waitlistEnrolments?: number;
  /** The launch's site key (LAUNCH_SITE_SIGNUPS_ENABLED); only when present. */
  siteKeys?: number;
  /** The launch's page key (SITES_PAGE_KEYS_ENABLED); only when present. */
  pageKeys?: number;
  /** Its test sign-ups (SITES_TEST_SIGNUPS_ENABLED); only when present. */
  testSignups?: number;
  launchPages?: number;
  /** Its page made from blocks and that page's versions (SITES_PUBLISH_ENABLED); only when present. */
  sitePages?: number;
  sitePageVersions?: number;
  /** Its page built in an editor (SITES_HOSTING_ENABLED), files and all; only when present. */
  builtPages?: number;
  /** What visitors reported about its page (SITES_PUBLISH_ENABLED), but for the report a standing take down names; only when present. */
  pageReports?: number;
  /** The AI drafts of its emails kept beside the team's (AI_DRAFTS_KEPT_ENABLED); only when present. */
  aiDrafts?: number;
  /** The idea's event history and the agent actions about it; only when present. */
  events?: number;
  agentActions?: number;
  /** The launch's voice chat themes (VOICE_INSIGHTS_THEMES_ENABLED, ADR-0032); only when present. */
  voiceThemes?: number;
}

/**
 * Immutable record of a single launch lifecycle event. Covers the destructive
 * `launch.delete` (with per-collection counts + an "initiated"→"completed"/"failed"
 * lifecycle) AND the reversible, non-destructive `launch.archive`/`launch.restore`
 * (a single "recorded" event, no counts — nothing is purged).
 */
export interface LaunchDeletionAudit {
  action: "launch.delete" | "launch.archive" | "launch.restore";
  // WHO — the authenticated actor, from the verified session/ID-token context.
  actorUid?: string;
  actorEmail?: string;
  actorRole?: TenantRole;
  // WHERE — the tenant and residency region of the affected data.
  tenantId: string;
  region: Region;
  // WHAT — the launch. `campaignName` is operational metadata, not member PII.
  campaignId: string;
  campaignName: string;
  // OUTCOME. For delete: "initiated" is written BEFORE the purge (durable intent,
  // zero counts yet); "completed"/"failed" after — a "failed" row carries whatever
  // was purged before the error, so even a partial/crashed delete is traceable.
  // For archive/restore (nothing destroyed): a single "recorded" event.
  status: "initiated" | "completed" | "failed" | "recorded";
  // Per-collection purge counts. Set only on the delete path; omitted for the
  // archive/restore events, which destroy nothing.
  deleted?: LaunchDeletionCounts;
  reason?: string;
  // On a "failed" row: a human-readable message plus a structured code (e.g. the
  // Firestore gRPC code) so a post-incident audit can tell a PERMISSION_DENIED
  // from a transient error. Both are non-PII.
  error?: string;
  errorCode?: string;
  // WHEN — ISO-8601 UTC.
  createdAt: string;
}

/**
 * An owner's erase of an archived field's values (Settings › History, ADR-0023): "initiated" before
 * the first page is erased, then "completed" or "failed". Who (a user id, never an address), where,
 * which field (its id, never its name) and counts only, never a value.
 */
export interface FieldEraseAudit {
  action: "field.erase";
  actorUid: string;
  tenantId: string;
  region: Region;
  fieldId: string;
  object: "person" | "company";
  status: "initiated" | "completed" | "failed";
  /** What was erased so far: records, history entries and Vizzy suggestions. All zero on "initiated". */
  counts: { records: number; events: number; agentActions: number };
  /** On "failed": a code, never a value. */
  error?: string;
  createdAt: string;
}

/**
 * A whole brand's deletion (Work task 81, scripts/delete-brand.ts): "initiated" before anything goes,
 * then "completed" or "failed". Each run has its own pair, so one that stopped half way and the one
 * that finished it are both here. Who is an operator's short label, never an address; the brand is
 * named by id only; and what went is counts, never what was in it.
 */
export interface BrandDeletionAudit {
  action: "brand.delete";
  actor: string;
  tenantId: string;
  region: Region;
  status: "initiated" | "completed" | "failed";
  /** How much this run deleted, by the place it was in (src/lib/brands/deletePlan.ts). */
  deleted: Record<string, number>;
  /** The settings the operator said this copy doesn't have, so what they name was never looked at. */
  without: string[];
  /** On "failed": what it was doing, and a code. */
  step?: string;
  error?: string;
  createdAt: string;
}

/** Every entry the audit trail holds. */
export type AuditEntry = LaunchDeletionAudit | FieldEraseAudit | BrandDeletionAudit;

/**
 * Stable id for an audit entry, used as BOTH the Firestore doc id and the GCS
 * object name so the two stores cross-reference. Derived from the entry itself
 * (`tenant_campaign_createdAt_status`), so re-deriving it for the SAME entry —
 * e.g. an internal retry that reuses the already-captured `createdAt` — yields
 * the same key, making the write idempotent. Two DISTINCT delete attempts get
 * distinct `createdAt`s → distinct keys, which is correct: each is a separately
 * audited event, not a duplicate.
 */
export function auditEntryId(entry: AuditEntry): string {
  const what = entry.action === "field.erase" ? entry.fieldId : entry.action === "brand.delete" ? "brand" : entry.campaignId;
  return `${entry.tenantId}_${what}_${entry.createdAt}_${entry.status}`.replace(
    /[^\w.-]/g,
    "_",
  );
}

/**
 * GCS object path for an audit entry, under a per-action prefix derived from
 * `entry.action` (e.g. `audit/launch-delete/...`, `audit/launch-archive/...`).
 * Note `"launch.delete"` maps to the same `launch-delete` prefix used before
 * this was generalised, so existing delete records keep the same path.
 */
export function auditObjectPath(entry: AuditEntry): string {
  return `audit/${entry.action.replace(".", "-")}/${auditEntryId(entry)}.json`;
}

/**
 * Write one immutable audit record to the WORM object store (the authoritative,
 * tamper-resistant system-of-record). Create-only and idempotent (see the sink).
 * Throws on a hard failure so callers can decide whether to proceed — the
 * "initiated" record is awaited BEFORE any destructive write for exactly this
 * reason (no purge without a durable trail).
 */
export async function writeAuditObject(
  entry: AuditEntry,
  sink: AuditObjectSink = gcsAuditSink(),
): Promise<void> {
  await sink.put(auditObjectPath(entry), JSON.stringify(entry));
}

/**
 * Append an audit row (a launch's deletion, a brand's, or a field's erase: recordFieldErase) to the control-plane `audit_events`
 * Firestore collection — the OPERATIONAL INDEX (the WORM object is the
 * authoritative record). Idempotent via the deterministic id + atomic create().
 * Mirrors logDomainGrant(). Writes to the (default) database.
 */
export async function recordLaunchDeletion(
  entry: AuditEntry,
  db: FirestoreLike = getDb() as unknown as FirestoreLike,
): Promise<void> {
  const id = auditEntryId(entry);
  try {
    await db.collection("audit_events").doc(id).create({ ...entry });
  } catch (err) {
    if (isAlreadyExists(err)) return; // duplicate audit write — fine
    throw err;
  }
}

/** The ids of a brand's ideas that the operational index names: each one archived, restored or deleted, gone or not. */
export async function ideasInAudit(tenantId: string, db: FirestoreLike = getDb() as unknown as FirestoreLike): Promise<string[]> {
  const { docs } = await db.collection("audit_events").where("tenantId", "==", tenantId).get();
  return [...new Set(docs.map((d) => d.data().campaignId).filter((id): id is string => typeof id === "string"))];
}

/** The field erase's audit row in the operational index, as a launch's deletion is. */
export const recordFieldErase = (entry: FieldEraseAudit, db?: FirestoreLike): Promise<void> => recordLaunchDeletion(entry, db);
