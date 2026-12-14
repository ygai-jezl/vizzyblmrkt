import { createHash } from "node:crypto";
import { forTenant, TenantIsolationError } from "@/lib/tenant";
import type { TenantContext, FirestoreLike } from "@/lib/tenant/types";
import type {
  DriveKnowledgeFile,
  KnowledgeChunkSource,
  KnowledgeOwnerKind,
} from "@/lib/types/knowledgeBase";
import type { IngestionStatus } from "@/lib/types/ingestionTicket";
import { isStaleDriveRead } from "./driveSource";

/**
 * The knowledge-ingestion ticket queue (Firestore `ingestion_tickets`,
 * tenant-scoped, regional). Idempotent: the document id IS the dedupeKey, so
 * re-posting the same (tenant, owner, source, url, ref, globs) returns "duplicate"
 * instead of spawning a second Cloud Run Job. A terminal ticket can be re-ingested
 * (reset + re-dispatched).
 */

const ACTIVE_STATUSES: IngestionStatus[] = ["pending", "running", "embedding"];
const TERMINAL_STATUSES: IngestionStatus[] = ["done", "failed", "partial"];

export function maxActiveIngestions(): number {
  const n = Number(process.env.KNOWLEDGE_MAX_ACTIVE_INGESTIONS);
  return Number.isFinite(n) && n > 0 ? n : 10;
}

export interface EnqueueIngestionInput {
  ownerKind: KnowledgeOwnerKind;
  ownerId: string;
  source: KnowledgeChunkSource;
  sourceUri: string;
  ref?: string | null;
  includeGlobs?: string[] | null;
  /** Content Matrix topic id (optional). */
  topic: string | null;
  /** Normalized custom tags. */
  tags: string[];
  /** Read a web source as one page, with no crawl. Left out = keep what the source already
   *  is (a re-ingest that doesn't say stays one page if it was). */
  onePage?: boolean;
  /** A Google Drive source's file, as Drive described it (source `google_drive` only). */
  driveFile?: DriveKnowledgeFile;
}

/**
 * Deterministic ticket id / dedupeKey. tenantId is included so ids never collide
 * across tenants. topic/tags/onePage are editable metadata and NOT part of the key
 * (the same source re-ingested with a different topic is the same source).
 */
export function ingestionDedupeKey(
  tenantId: string,
  input: EnqueueIngestionInput,
): string {
  const h = createHash("sha256")
    .update(
      [
        tenantId,
        input.ownerKind,
        input.ownerId,
        input.source,
        input.sourceUri,
        input.ref ?? "",
        (input.includeGlobs ?? []).join(","),
      ].join("|"),
    )
    .digest("hex")
    .slice(0, 20);
  return `tkt_${h}`;
}

/** The most active tickets read to count them: far past the cap, so the count stays exact where it matters. */
const ACTIVE_READ_LIMIT = 500;

/**
 * The sources being read now, against the brand's cap. A Google Drive read still running after 15
 * minutes never finished (isStaleDriveRead), so it doesn't count: it can't hold the cap forever.
 * Reads the active tickets' status and times (the same filter the count used), which are few.
 */
export async function activeIngestionCount(
  ctx: TenantContext,
  db?: FirestoreLike,
  now: Date = new Date(),
): Promise<number> {
  const active = await forTenant(ctx, db).ingestionTickets.findFields(["source", "status", "startedAt", "createdAt"], {
    where: [["status", "in", ACTIVE_STATUSES]],
    limit: ACTIVE_READ_LIMIT,
  });
  return active.filter((t) => !isStaleDriveRead(t, now.getTime())).length;
}

export type EnqueueResult =
  | { status: "created" | "duplicate" | "retried"; ticketId: string; onePage: boolean }
  | { status: "rate_limited"; ticketId: null };

export async function enqueueIngestionTicket(
  ctx: TenantContext,
  input: EnqueueIngestionInput,
  db?: FirestoreLike,
  at: Date = new Date(),
): Promise<EnqueueResult> {
  const repo = forTenant(ctx, db).ingestionTickets;
  const ticketId = ingestionDedupeKey(ctx.tenantId, input);
  const now = at.toISOString();

  const existing = await repo.getById(ticketId);
  if (existing) {
    // Still in-flight → idempotent no-op (do NOT re-trigger), regardless of cap.
    if (!TERMINAL_STATUSES.includes(existing.status)) {
      return { status: "duplicate", ticketId, onePage: existing.onePage === true };
    }
    // Terminal → allow re-ingest: it becomes active again, so respect the cap;
    // refresh topic/tags too (they may have changed), then reset to pending.
    if ((await activeIngestionCount(ctx, db, at)) >= maxActiveIngestions()) {
      return { status: "rate_limited", ticketId: null };
    }
    await repo.update(ticketId, {
      status: "pending",
      topic: input.topic,
      tags: input.tags,
      ...(input.onePage !== undefined ? { onePage: input.onePage } : {}),
      ...(input.driveFile ? { driveFile: input.driveFile } : {}),
      lastError: null,
      claimedAt: null,
      // A Drive file's old chunks stay live until the new read writes its own, so its count stays too.
      ...(input.driveFile ? {} : { chunksWritten: 0 }),
      pagesProcessed: 0,
      startedAt: null,
      finishedAt: null,
    });
    return { status: "retried", ticketId, onePage: input.onePage ?? (existing.onePage === true) };
  }

  if ((await activeIngestionCount(ctx, db, at)) >= maxActiveIngestions()) {
    return { status: "rate_limited", ticketId: null };
  }
  try {
    await repo.create(ticketId, {
      ownerKind: input.ownerKind,
      ownerId: input.ownerId,
      source: input.source,
      sourceUri: input.sourceUri,
      ref: input.ref ?? null,
      includeGlobs: input.includeGlobs ?? null,
      topic: input.topic,
      tags: input.tags,
      ...(input.onePage !== undefined ? { onePage: input.onePage } : {}),
      ...(input.driveFile ? { driveFile: input.driveFile } : {}),
      status: "pending",
      dedupeKey: ticketId,
      attempts: 0,
      claimedAt: null,
      chunksWritten: 0,
      pagesProcessed: 0,
      lastError: null,
      region: ctx.region,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
    });
    return { status: "created", ticketId, onePage: input.onePage === true };
  } catch (err) {
    if (err instanceof TenantIsolationError) {
      return { status: "duplicate", ticketId, onePage: input.onePage === true };
    }
    throw err;
  }
}
