import { createHash } from "node:crypto";
import { forTenant } from "@/lib/tenant";
import { listAllTenants } from "@/lib/tenant/registry";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { tenantMayUse } from "@/lib/plans/brandAccess";
import { MAX_WATCHED } from "@/lib/plans/limits";
import { parsePublisher, type Publisher } from "@/lib/types/publisher";
import { cleanOldDays, cleanUpOverdue } from "./days";
import { isPublishersEnabled } from "./flags";
import type { SubjectVectors } from "./match";
import { advancePublisherSteps, nextStep, type Step, type StepDeps } from "./steps";

/**
 * The scheduled side of Publishers (`publishers`, a job of the lifecycle tick, every 2 minutes,
 * worker secret only), within its own 40 second budget:
 *
 * 1. first, each brand in its own 2 minute slot of the day deletes its days older than 120 (a few
 *    cheap deletes, from its clean up marker); a brand that lost the grant but still has days is
 *    cleaned too, when its marker is more than a day old;
 * 2. then, across the brands that may use Publishers, every publisher that is due, read each tick
 *    (its few small fields, never its ring): setups first, then the checks, the longest overdue
 *    first, so a tick carries on where the last one stopped;
 * 3. on a scan tick (about every 30 minutes), spare time matches posts still waiting.
 *
 * Nothing is started with too little time left, and one publisher's failure never stops the rest.
 * A brand's subject vectors are made once a run and shared by its publishers. The run's line in the
 * log says how many were due and how many ran, and how much the heap grew, as the loops lane's does.
 */

export interface PublisherTickDeps extends StepDeps {
  listTenants?: () => Promise<Tenant[]>;
  /** The instance's memory, for the log line. */
  memory?: () => { heapUsed: number };
}

export interface PublisherTickResult {
  brands: number;
  /** Setups and checks due this run. */
  due: number;
  /** Setup steps and checks that ran. */
  setups: number;
  checks: number;
  /** Publishers whose waiting posts were matched in spare time. */
  drained: number;
  failed: number;
  cleaned: number;
  scanned: boolean;
  heapDeltaMiB: number;
}

const TICK_MS = 120_000;
/** One in 15 ticks is a scan tick: about every 30 minutes. */
const SCAN_EVERY = 15;
/** 2 minute slots in a day, for the daily clean up per brand. */
const SLOTS = 720;
/** No one publisher holds the run longer than this. */
const PER_PUBLISHER_MS = 20_000;
/** Below this, no setup or check is started. */
const MIN_LEFT_MS = 12_000;
/** Below this, no matching of waiting posts is started. */
const DRAIN_MIN_LEFT_MS = 8_000;
/** Below this, no clean up is started. */
const CLEAN_MIN_LEFT_MS = 2_000;
const MIB = 1024 * 1024;

/** The fields the run reads to see what is due: never the ring or the pending list. */
const DUE_FIELDS = ["status", "reader", "feedUrl", "nextCheckAt", "waiting", "createdAt"] as const;

export function isScanTick(nowMs: number): boolean {
  return Math.floor(nowMs / TICK_MS) % SCAN_EVERY === 0;
}

/** The 2 minute slot of the day a brand's id falls in, 0 to 719. */
export function cleanSlotOf(tenantId: string): number {
  return parseInt(createHash("sha256").update(`publishers\n${tenantId}`).digest("hex").slice(0, 8), 16) % SLOTS;
}

/** True during the brand's own clean up slot of the day. */
export function inCleanSlot(tenantId: string, nowMs: number): boolean {
  return Math.floor(nowMs / TICK_MS) % SLOTS === cleanSlotOf(tenantId);
}

interface Due {
  ctx: TenantContext;
  id: string;
  step: Step;
  /** When it fell due (or was made), to take the longest overdue first. */
  at: string;
}

const ctxOf = (t: Tenant): TenantContext => ({ tenantId: t.id, region: t.region, source: "system" });

export async function runPublisherChecks(opts: { deadlineMs: number }, deps: PublisherTickDeps = {}): Promise<PublisherTickResult> {
  const result: PublisherTickResult = { brands: 0, due: 0, setups: 0, checks: 0, drained: 0, failed: 0, cleaned: 0, scanned: false, heapDeltaMiB: 0 };
  if (!isPublishersEnabled()) return result;
  const memory = deps.memory ?? (() => process.memoryUsage());
  const before = memory().heapUsed;
  const clock = deps.clock ?? Date.now;
  const scan = isScanTick(clock());
  result.scanned = scan;
  const all = await (deps.listTenants ?? listAllTenants)();
  const granted = all.filter((t) => tenantMayUse(t, "publishers"));
  const grantedIds = new Set(granted.map((t) => t.id));

  // 1. Clean up first: a few cheap deletes per brand, in its own slot of the day.
  for (const t of all.filter((x) => inCleanSlot(x.id, clock()))) {
    if (opts.deadlineMs - clock() < CLEAN_MIN_LEFT_MS) break;
    const ctx = ctxOf(t);
    try {
      // A brand that lost the grant, or this copy's Publishers, is cleaned only when it has days and its marker is old.
      if (!grantedIds.has(t.id) && !(await cleanUpOverdue(ctx, clock(), deps))) continue;
      result.cleaned += await cleanOldDays(ctx, clock(), deps);
    } catch (err) {
      console.warn(`[publishers] ${t.id} clean up failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }

  // 2. What is due, across brands: setups, then checks, the longest overdue first.
  const due: Due[] = [];
  const waiting: Array<{ ctx: TenantContext; id: string }> = [];
  for (const t of granted) {
    if (opts.deadlineMs - clock() < MIN_LEFT_MS) break;
    const ctx = ctxOf(t);
    try {
      const rows = await forTenant(ctx, deps.db).publishers.findFields(DUE_FIELDS, { limit: MAX_WATCHED.publishers + 10 });
      result.brands += 1;
      const nowMs = clock();
      for (const row of rows) {
        const p = parsePublisher({ ...row, tenantId: t.id, name: "", address: "", site: "" }) as Publisher;
        const step = nextStep(p, nowMs);
        if (step) due.push({ ctx, id: p.id, step, at: p.nextCheckAt ?? p.createdAt });
        else if (p.status === "watching" && p.waiting > 0) waiting.push({ ctx, id: p.id });
      }
    } catch (err) {
      console.warn(`[publishers] tenant ${t.id} (${t.region}) list failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }
  const setupFirst = (s: Step) => (s === "check" ? 1 : 0);
  due.sort((a, b) => setupFirst(a.step) - setupFirst(b.step) || a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  result.due = due.length;

  // A brand's subjects, made once for the run and shared by its publishers.
  const cache = deps.cache ?? new Map<string, SubjectVectors>();
  for (const { ctx, id } of due) {
    if (opts.deadlineMs - clock() < MIN_LEFT_MS) break;
    try {
      const ran = await advancePublisherSteps(ctx, id, Math.min(opts.deadlineMs, clock() + PER_PUBLISHER_MS), { ...deps, cache, drain: false });
      if (ran.steps.includes("check")) result.checks += 1;
      if (ran.steps.some((s) => s === "find" || s === "find_google")) result.setups += 1;
    } catch (err) {
      result.failed += 1;
      console.warn(`[publishers] ${ctx.tenantId}/${id} failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }

  // 3. Spare time on a scan tick: posts still waiting to be matched.
  if (scan) {
    for (const { ctx, id } of waiting) {
      if (opts.deadlineMs - clock() < DRAIN_MIN_LEFT_MS) break;
      try {
        const ran = await advancePublisherSteps(ctx, id, Math.min(opts.deadlineMs, clock() + PER_PUBLISHER_MS), { ...deps, cache, drain: true });
        if (ran.steps.includes("drain")) result.drained += 1;
      } catch (err) {
        result.failed += 1;
        console.warn(`[publishers] ${ctx.tenantId}/${id} matching failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
  }
  result.heapDeltaMiB = Math.round(((memory().heapUsed - before) / MIB) * 10) / 10;
  return result;
}
