import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant, getTenantById, verifyOwner } from "@/lib/tenant";
import { KnowledgeChunkSource, KnowledgeOwnerKind } from "@/lib/types/knowledgeBase";
import { isContentMatrixTopic } from "@/lib/content/contentMatrix";
import { normalizeTags } from "@/lib/knowledge/tags";
import { isCiteSourcesEnabled, isWebSource } from "@/lib/knowledge/cite";
import { enqueueIngestionTicket } from "@/lib/knowledge/tickets";
import { triggerIngestionJob, isIngestionJobConfigured } from "@/lib/knowledge/runJob";
import { isUsageMeterEnabled } from "@/lib/plans/flags";
import { validateIngestUrl } from "@/lib/knowledge/url";
import { isGitRepoSelectionEnabled, isRepoSelected } from "@/lib/integrations/repos";
import { prepareGitTokenForWorker } from "@/lib/integrations/tokenRefresh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const IngestSchema = z.object({
  ownerKind: KnowledgeOwnerKind,
  ownerId: z.string().min(1),
  // A Google Drive file is read by the app through its own route (api/admin/knowledge/drive), never
  // by the worker, which can't read one: refused here.
  source: KnowledgeChunkSource.exclude(["google_drive"]),
  // A raw string (validated by validateIngestUrl below, which requires https + a
  // resolvable host). NOT z.string().url() — that rejects a scheme-less "github.com/
  // foo" that we happily default to https; the front door should be forgiving.
  sourceUri: z.string().min(1).max(2048),
  // git branch / tag / commit SHA — constrained charset, no leading '-'.
  ref: z
    .string()
    .max(255)
    .regex(/^(?!-)[A-Za-z0-9._/-]+$/, "invalid ref")
    .optional(),
  includeGlobs: z.array(z.string().max(255)).max(50).optional(),
  // Content Matrix topic id (optional). nullish so a re-ingest that echoes a stored
  // `topic: null` (a topic-less source) is accepted, not rejected as invalid_input.
  topic: z.string().min(1).nullish(),
  /** Free-form custom tags (aligned to the normalizer's caps: 20 × ≤40 chars). */
  tags: z.array(z.string().max(40)).max(20).optional(),
  /** A web source read as ONE page, with no crawl (flag CREATE_BLOG_CITE_SOURCES_ENABLED).
   *  Left out on a re-ingest = the source stays what it was. */
  onePage: z.boolean().optional(),
});

/** Default a scheme-less URL to https (users paste "github.com/foo"). */
function normalizeScheme(raw: string): string {
  const t = raw.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
}

/**
 * Dispatch a knowledge-ingestion run for a polymorphic owner (campaign|workspace).
 * Validates input + topic + ownership, creates an idempotent ticket, and triggers
 * the scraper Cloud Run Job.
 */
export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const parsed = IngestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { ownerKind, ownerId, source, ref, includeGlobs, topic } = parsed.data;
  const sourceUri = normalizeScheme(parsed.data.sourceUri);

  if (topic && !isContentMatrixTopic(topic)) {
    return NextResponse.json({ error: "invalid_topic" }, { status: 400 });
  }
  const tags = normalizeTags(parsed.data.tags);
  // One page is a thing a page on the web can be, and only while cite sources are on.
  const onePage = isCiteSourcesEnabled() && isWebSource(source) ? parsed.data.onePage : undefined;

  const url = validateIngestUrl(sourceUri, source);
  if (!url.ok) {
    return NextResponse.json({ error: "invalid_source_url", reason: url.reason }, { status: 400 });
  }

  // Authorize: the owner must belong to this tenant (also authorizes the worker's
  // later writes into {owner}/{id}/knowledge_bases).
  if (!(await verifyOwner(ctx, ownerKind, ownerId))) {
    return NextResponse.json({ error: "owner_not_found" }, { status: 404 });
  }

  // A repo that isn't selected on the tenant's git connection is cloned WITHOUT the
  // token (the worker enforces it), so it only works if public — say so up front.
  let warning: "repo_not_selected" | undefined;
  if ((source === "github" || source === "gitlab") && isGitRepoSelectionEnabled()) {
    const conn = (await getTenantById(ctx.tenantId))?.gitConnections?.[source];
    if (conn && !isRepoSelected(source, conn.repos, url.url)) warning = "repo_not_selected";
  }

  const enq = await enqueueIngestionTicket(ctx, {
    ownerKind,
    ownerId,
    source,
    sourceUri: url.url,
    ref: ref ?? null,
    includeGlobs: includeGlobs ?? null,
    topic: topic ?? null,
    tags,
    ...(onePage !== undefined ? { onePage } : {}),
  });
  if (enq.status === "rate_limited") {
    return NextResponse.json({ error: "too_many_active_ingestions" }, { status: 429 });
  }
  if (enq.status === "duplicate") {
    return NextResponse.json({ ticketId: enq.ticketId, status: "duplicate" }, { status: 200 });
  }

  if (!isIngestionJobConfigured()) {
    return NextResponse.json(
      { ticketId: enq.ticketId, status: "pending", jobTriggered: false, warning },
      { status: 202 },
    );
  }
  // The worker can't refresh a GitLab token, so make sure the stored one outlasts its
  // run. Never fails the request: at worst the worker uses what is stored.
  if (source === "gitlab") await prepareGitTokenForWorker(ctx, "gitlab").catch(() => {});
  try {
    await triggerIngestionJob({
      ticketId: enq.ticketId,
      tenantId: ctx.tenantId,
      ownerKind,
      ownerId,
      region: ctx.region,
      source,
      sourceUri: url.url,
      ref: ref ?? null,
      includeGlobs: includeGlobs ?? null,
      topic: topic ?? null,
      tags,
      onePage: isCiteSourcesEnabled() && isWebSource(source) && enq.onePage,
      usageMeter: isUsageMeterEnabled(),
    });
  } catch (err) {
    await forTenant(ctx)
      .ingestionTickets.update(enq.ticketId, {
        status: "failed",
        lastError: `job_trigger_failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`,
        finishedAt: new Date().toISOString(),
      })
      .catch(() => {});
    return NextResponse.json({ error: "job_trigger_failed", ticketId: enq.ticketId }, { status: 502 });
  }

  return NextResponse.json(
    { ticketId: enq.ticketId, status: "pending", jobTriggered: true, warning },
    { status: 202 },
  );
}
