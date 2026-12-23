import { randomUUID } from "node:crypto";
import { z } from "zod";
import { forTenant } from "@/lib/tenant";
import { getBrandNewsletter } from "@/lib/tenant/newsletter";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { listReadyHubs } from "@/lib/distribute/weeklyHubs";
import { cancelScheduledBroadcast, enqueueBroadcast, processEmailJobs } from "@/lib/email/delivery";
import { isOrderGuardsEnabled } from "@/lib/guards/flags";
import type { Broadcast } from "@/lib/types/broadcast";
import type { Workspace } from "@/lib/types/workspace";
import { newsletterAudienceProblem, type ProblemDeps } from "./audience";
import type { ApiResult } from "./adminApi";

/**
 * Sending an issue of the brand's newsletter (Work task 57), behind /api/admin/newsletter/broadcasts.
 * An issue's broadcast is made from the week's plan's ready Newsletter hub, its words copied in at
 * that moment, and goes to the brand's newsletter tag (see processNewsletterBroadcast). Send and
 * Schedule follow the launch broadcasts' rules: a send is queued once, a schedule can be moved or
 * cancelled until the worker takes it. The routes check the origin, the switch, sign-in and the
 * role first: only admins send.
 */

export interface BroadcastApiDeps extends ProblemDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The worker kick after a send (tests inject a stub). */
  drain?: typeof processEmailJobs;
  /** Whether a send would find anyone (tests inject a stub; newsletterAudienceProblem otherwise). */
  audienceProblem?: (ctx: TenantContext, ws: Workspace) => Promise<string | null>;
}

const problemOf = (ctx: TenantContext, ws: Workspace, deps: BroadcastApiDeps) =>
  deps.audienceProblem ? deps.audienceProblem(ctx, ws) : newsletterAudienceProblem(ctx, ws, deps);

const err = (status: number, error: string, extra: Record<string, unknown> = {}): ApiResult => ({ status, body: { error, ...extra } });
const nowOf = (deps: BroadcastApiDeps) => (deps.now ?? (() => new Date()))();

/** A year out is the furthest a send may be scheduled, as for launches. */
const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;
const LIVE: ReadonlySet<Broadcast["status"]> = new Set(["queued", "sending", "sent"]);

/** The brand's newsletter and one of its issue broadcasts, or why not. */
async function issueBroadcast(ctx: TenantContext, broadcastId: string, db?: FirestoreLike) {
  const nl = await getBrandNewsletter(ctx, db);
  if (!nl) return { error: err(404, "no_newsletter") } as const;
  const b = await forTenant(ctx, db).broadcasts.getById(broadcastId);
  if (!b || b.audienceMode !== "newsletter" || b.newsletterId !== nl.id) return { error: err(404, "broadcast_not_found") } as const;
  return { nl, b } as const;
}

const CreateSchema = z
  .object({
    planId: z.string().min(1).max(128),
    subject: z.string().trim().min(1).max(300),
  })
  .strict();

/**
 * Make (or bring up to date) the broadcast for an issue: the plan's ready Newsletter hub, with the
 * subject a person confirmed. One per issue: a draft, failed or scheduled one is reused with the
 * hub's words as they are now; one already on its way is refused.
 */
export async function createIssueBroadcast(ctx: TenantContext, raw: unknown, deps: BroadcastApiDeps = {}): Promise<ApiResult> {
  const parsed = CreateSchema.safeParse(raw);
  if (!parsed.success) return err(400, "invalid_input");
  const { planId, subject } = parsed.data;
  const nl = await getBrandNewsletter(ctx, deps.db);
  if (!nl) return err(404, "no_newsletter");
  const plan = await getContentPlan(ctx, nl.id, planId, deps.db);
  if (!plan) return err(404, "plan_not_found");
  const hub = listReadyHubs([plan])[0];
  if (!hub) return err(409, "issue_not_ready");

  const repo = forTenant(ctx, deps.db).broadcasts;
  const mine = (await repo.find({ where: [["sourcePlanId", "==", planId]], limit: 20 })).filter(
    (b) => b.audienceMode === "newsletter" && b.newsletterId === nl.id,
  );
  const live = mine.find((b) => LIVE.has(b.status));
  if (live) return err(409, "already_sent", { broadcast: live });
  const words = { name: subject.slice(0, 140), subject, body: hub.body, sourceHubNodeId: hub.nodeId };
  const reuse = mine.find((b) => b.status === "draft" || b.status === "failed" || b.status === "scheduled");
  if (reuse) {
    await repo.update(reuse.id, words);
    return { status: 200, body: { broadcast: { ...reuse, ...words } } };
  }
  const broadcast = await repo.create(`bcast_${randomUUID()}`, {
    campaignId: null,
    newsletterId: nl.id,
    audienceMode: "newsletter",
    ...words,
    heroImageUrl: null,
    status: "draft",
    mailchimpCampaignId: null,
    stats: null,
    lastError: null,
    sourceWorkspaceId: nl.id,
    sourcePlanId: planId,
    createdAt: nowOf(deps).toISOString(),
    sentAt: null,
  });
  return { status: 201, body: { broadcast } };
}

/**
 * Send an issue now: queue it and kick the worker, as a launch broadcast's Send now does. Sending
 * twice is a no-op. Nothing ticked, nobody on the lists or no Mailchimp refuses it here, so the page
 * says why at once rather than showing it on its way while the worker retries a send that can't go.
 */
export async function sendIssueBroadcast(ctx: TenantContext, broadcastId: string, deps: BroadcastApiDeps = {}): Promise<ApiResult> {
  const found = await issueBroadcast(ctx, broadcastId, deps.db);
  if ("error" in found) return found.error!;
  const { nl, b } = found;
  if (b.status === "sent") return { status: 200, body: { ok: true, status: "sent" } };
  if (b.status === "queued" || b.status === "sending") return { status: 200, body: { ok: true, status: b.status } };
  const problem = await problemOf(ctx, nl, deps);
  if (problem) return err(409, problem);
  const repo = forTenant(ctx, deps.db).broadcasts;
  await repo.update(b.id, { status: "queued", lastError: null, scheduledAt: null });
  await enqueueBroadcast(ctx, b.id, nl.id, undefined, deps.db);
  await (deps.drain ?? processEmailJobs)(ctx, 25, deps.db);
  const after = await repo.getById(b.id);
  return { status: 200, body: { ok: true, status: after?.status ?? "queued", lastError: after?.lastError ?? null } };
}

const ScheduleSchema = z.object({
  // An absolute instant: parseable and with a timezone, so the server never reads it as local.
  scheduledAt: z
    .string()
    .refine((s) => !Number.isNaN(Date.parse(s)), "invalid datetime")
    .refine((s) => /([zZ]|[+-]\d{2}:?\d{2})$/.test(s.trim()), "missing timezone"),
});

/** Schedule an issue for a future time, or move its time. Refused once it is on its way, or when nobody would get it. */
export async function scheduleIssueBroadcast(ctx: TenantContext, broadcastId: string, raw: unknown, deps: BroadcastApiDeps = {}): Promise<ApiResult> {
  const found = await issueBroadcast(ctx, broadcastId, deps.db);
  if ("error" in found) return found.error!;
  const { nl, b } = found;
  if (LIVE.has(b.status)) return err(409, "not_schedulable");
  const parsed = ScheduleSchema.safeParse(raw);
  if (!parsed.success) return err(400, "invalid_input");
  const whenMs = Date.parse(parsed.data.scheduledAt);
  const nowMs = nowOf(deps).getTime();
  if (whenMs <= nowMs) return err(400, "must_be_future");
  if (whenMs > nowMs + MAX_SCHEDULE_AHEAD_MS) return err(400, "too_far_ahead");
  const scheduledAt = new Date(whenMs).toISOString();
  if (isOrderGuardsEnabled()) {
    const problem = await problemOf(ctx, nl, deps);
    if (problem) return err(409, problem);
  }
  await forTenant(ctx, deps.db).broadcasts.update(b.id, { status: "scheduled", scheduledAt, lastError: null });
  await enqueueBroadcast(ctx, b.id, nl.id, scheduledAt, deps.db);
  return { status: 200, body: { ok: true, status: "scheduled", scheduledAt } };
}

/** Cancel a scheduled issue: its job goes first, so the send stops even if the status write fails. */
export async function unscheduleIssueBroadcast(ctx: TenantContext, broadcastId: string, deps: BroadcastApiDeps = {}): Promise<ApiResult> {
  const found = await issueBroadcast(ctx, broadcastId, deps.db);
  if ("error" in found) return found.error!;
  const { b } = found;
  if (b.status !== "scheduled") return err(409, "not_scheduled");
  if (!(await cancelScheduledBroadcast(ctx, b.id, deps.db))) return err(409, "already_sending");
  await forTenant(ctx, deps.db).broadcasts.update(b.id, { status: "draft", scheduledAt: null });
  return { status: 200, body: { ok: true, status: "draft" } };
}
