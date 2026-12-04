import { findWorkTaskByRef, isRateLimited, type RateLimitConfig } from "@/lib/tenant";
import { isWorkDeliveryEnabled } from "../flags";
import { ok, refuse, type WorkResult } from "../result";
import { seesTask, type WorkDeps, type WorkScope } from "../scope";
import { readTaskNow, type DeliveryLaneDeps } from "./lane";
import { deliverySummary, type DeliverySummary } from "./view";

/**
 * Check now (ADR-0038): a person asks Work to read a task's pull requests on GitHub straight away,
 * instead of waiting for the delivery lane's next run (about every 10 minutes). The route
 * (POST /api/admin/work/delivery) checks the switch and who is signed in; this does the rest.
 *
 * - The task is found by its ref among the tasks the person sees (seesTask), or not found.
 * - While GitHub has asked YouGrow to slow down for one of the task's pull requests, it answers 429
 *   with no GitHub call, before any limit is counted.
 * - Limits, counted in the control plane (isRateLimited), never on the route: once a minute per
 *   task, and 30 an hour per organisation. Either answers 429 with its words.
 * - The reads are the lane's own (readTaskNow), within 8 seconds, written by the system as
 *   check_now. The answer is the task's narrow DeliverySummary, never the stored line.
 */

/** How long Check now's reads may take. */
export const CHECK_NOW_DEADLINE_MS = 8_000;

/** Once a minute per task. */
export const CHECK_NOW_TASK_LIMIT: RateLimitConfig = { prefix: "work_delivery_task", burstLimit: 1, hourlyLimit: 60 };
/** 30 an hour per organisation. */
export const CHECK_NOW_ORG_LIMIT: RateLimitConfig = { prefix: "work_delivery_org", burstLimit: 30, hourlyLimit: 30 };

export interface CheckNowDeps extends WorkDeps, Omit<DeliveryLaneDeps, keyof WorkDeps | "now"> {
  /** The rate limiter (tests): true refuses. */
  limit?: (subject: string, config: RateLimitConfig) => Promise<boolean>;
  /** How long the reads may take (tests). */
  deadlineMs?: number;
}

export interface CheckNowDone {
  ref: number;
  /** The task's line after the read; null when it links no pull request. */
  delivery: DeliverySummary | null;
}

/** Read one task's pull requests now, for a person who sees it. */
export async function checkDeliveryNow(scope: WorkScope, ref: number, deps: CheckNowDeps = {}): Promise<WorkResult<CheckNowDone>> {
  if (!isWorkDeliveryEnabled()) return refuse("delivery_off");
  const found = await findWorkTaskByRef(scope.organisationId, ref, deps);
  const task = found.task && seesTask(scope, found.task) ? found.task : null;
  if (!task) return refuse("not_found");

  const now = (deps.now ?? (() => new Date()))();
  const at = now.toISOString();
  // GitHub asked to slow down: refused before any limit is counted, with no GitHub call.
  if (task.delivery?.prs.some((p) => !p.read.ok && p.read.why === "slow_down" && p.read.until !== undefined && p.read.until > at)) return refuse("delivery_slow_down");

  const limit = deps.limit ?? ((s: string, c: RateLimitConfig) => isRateLimited(s, c, { db: deps.controlDb, now: now.getTime() }));
  if (await limit(`${scope.organisationId}:${task.ref}`, CHECK_NOW_TASK_LIMIT)) return refuse("delivery_too_soon");
  if (await limit(scope.organisationId, CHECK_NOW_ORG_LIMIT)) return refuse("delivery_org_busy");

  const admin = scope.owner || scope.canDelete;
  if (!task.typedLinks.some((l) => l.kind === "pull_request")) return ok({ ref: task.ref, delivery: null });

  const clock = deps.clock ?? Date.now;
  // A read that fails to write answers with the line as it was: the lane tries again on its own.
  const recorded = await readTaskNow(task, { deadlineMs: clock() + (deps.deadlineMs ?? CHECK_NOW_DEADLINE_MS), tool: "check_now" }, { ...deps, now: () => now, clock }).then(
    (r) => r.recorded,
    (err: unknown) => {
      console.warn(`[delivery] check now not written: ${err instanceof Error ? err.message.slice(0, 120) : "error"}`);
      return null;
    },
  );
  const latest = recorded && recorded.ok ? recorded.task : recorded && recorded.why === "unchanged" ? recorded.task : task;
  return ok({ ref: task.ref, delivery: deliverySummary(latest, { admin }) });
}
