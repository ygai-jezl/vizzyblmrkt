import { createHash } from "node:crypto";
import { forTenant } from "@/lib/tenant";
import { listAllTenants } from "@/lib/tenant/registry";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { tenantMayUse } from "@/lib/plans/brandAccess";
import { MAX_WATCHED } from "@/lib/plans/limits";
import { parsePublisher, type Publisher } from "@/lib/types/publisher";
import { cleanOldDays } from "./days";
import { isPublishersEnabled } from "./flags";
import type { SubjectVectors } from "./match";
import { advancePublisher, nextStep, type StepDeps } from "./steps";

/**
 * The scheduled side of Publishers (`publishers`, a job of the lifecycle tick, every 2 minutes,
 * worker secret only), within its own 40 second budget. For each brand that may use Publishers:
 *
 * 1. setups first: every publisher still finding its feed (a cheap equality query, usually empty);
 * 2. the checks that are due, on a scan tick (about every 30 minutes; each publisher is due once a
 *    day, or 6 hours after a check that found every item new);
 * 3. once a day per brand, in the 2 minute slot its id falls in, its days older than 120 deleted by id.
 *
 * Nothing is started with too little time left, and one publisher's failure never stops the rest.
 * A brand's subject vectors are made once a run and shared by its publishers' checks. The run's
 * line in the log carries how much the heap grew, as the loops lane's does.
 */

export interface PublisherTickDeps extends StepDeps {
  listTenants?: () => Promise<Tenant[]>;
  /** The instance's memory, for the log line. */
  memory?: () => { heapUsed: number };
}

export interface PublisherTickResult {
  brands: number;
  setups: number;
  checks: number;
  failed: number;
  cleaned: number;
  scanned: boolean;
  heapDeltaMiB: number;
}

const TICK_MS = 120_000;
/** One in 15 ticks is a scan tick: about every 30 minutes. */
const SCAN_EVERY = 15;
/** 2 minute slots in a day, for the daily clean-up per brand. */
const SLOTS = 720;
/** No one publisher holds the run longer than this. */
const PER_PUBLISHER_MS = 20_000;
/** Below this, no setup or check is started. */
const MIN_LEFT_MS = 12_000;
/** Below this, no clean-up is started. */
const CLEAN_MIN_LEFT_MS = 2_000;
const MIB = 1024 * 1024;

/** The fields the run reads to see what is due: never the ring. */
const DUE_FIELDS = ["status", "reader", "feedUrl", "nextCheckAt", "createdAt"] as const;

export function isScanTick(nowMs: number): boolean {
  return Math.floor(nowMs / TICK_MS) % SCAN_EVERY === 0;
}

/** The 2 minute slot of the day a brand's id falls in, 0 to 719. */
export function cleanSlotOf(tenantId: string): number {
  return parseInt(createHash("sha256").update(`publishers\n${tenantId}`).digest("hex").slice(0, 8), 16) % SLOTS;
}

/** True during the brand's own clean-up slot of the day. */
export function inCleanSlot(tenantId: string, nowMs: number): boolean {
  return Math.floor(nowMs / TICK_MS) % SLOTS === cleanSlotOf(tenantId);
}

export async function runPublisherChecks(opts: { deadlineMs: number }, deps: PublisherTickDeps = {}): Promise<PublisherTickResult> {
  const result: PublisherTickResult = { brands: 0, setups: 0, checks: 0, failed: 0, cleaned: 0, scanned: false, heapDeltaMiB: 0 };
  if (!isPublishersEnabled()) return result;
  const memory = deps.memory ?? (() => process.memoryUsage());
  const before = memory().heapUsed;
  const clock = deps.clock ?? Date.now;
  const scan = isScanTick(clock());
  result.scanned = scan;
  const tenants = (await (deps.listTenants ?? listAllTenants)()).filter((t) => tenantMayUse(t, "publishers"));

  const setups: Array<{ ctx: TenantContext; id: string }> = [];
  const checks: Array<{ ctx: TenantContext; id: string }> = [];
  const cleanups: TenantContext[] = [];
  for (const t of tenants) {
    if (opts.deadlineMs - clock() < MIN_LEFT_MS) break;
    const ctx: TenantContext = { tenantId: t.id, region: t.region, source: "system" };
    try {
      const repo = forTenant(ctx, deps.db).publishers;
      const rows = scan
        ? await repo.findFields(DUE_FIELDS, { limit: MAX_WATCHED.publishers + 10 })
        : await repo.findFields(DUE_FIELDS, { where: [["status", "==", "finding"]], limit: MAX_WATCHED.publishers + 10 });
      result.brands += 1;
      const nowMs = clock();
      for (const row of rows) {
        const p = parsePublisher({ ...row, tenantId: t.id, name: "", address: "", site: "" }) as Publisher;
        const step = nextStep(p, nowMs);
        if (step === "find" || step === "find_google") setups.push({ ctx, id: p.id });
        else if (step === "check") checks.push({ ctx, id: p.id });
      }
      if (inCleanSlot(t.id, nowMs)) cleanups.push(ctx);
    } catch (err) {
      console.warn(`[publishers] tenant ${t.id} (${t.region}) list failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }

  // A brand's subjects, made once for the run and shared by its publishers.
  const cache = deps.cache ?? new Map<string, SubjectVectors>();
  const run = async (work: Array<{ ctx: TenantContext; id: string }>, count: "setups" | "checks") => {
    // Take turns across brands, starting somewhere new each tick.
    const offset = work.length ? Math.floor(clock() / TICK_MS) % work.length : 0;
    for (const { ctx, id } of [...work.slice(offset), ...work.slice(0, offset)]) {
      if (opts.deadlineMs - clock() < MIN_LEFT_MS) break;
      try {
        await advancePublisher(ctx, id, Math.min(opts.deadlineMs, clock() + PER_PUBLISHER_MS), { ...deps, cache });
        result[count] += 1;
      } catch (err) {
        result.failed += 1;
        console.warn(`[publishers] ${ctx.tenantId}/${id} failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
  };
  await run(setups, "setups");
  await run(checks, "checks");

  for (const ctx of cleanups) {
    if (opts.deadlineMs - clock() < CLEAN_MIN_LEFT_MS) break;
    try {
      result.cleaned += await cleanOldDays(ctx, clock(), deps);
    } catch (err) {
      console.warn(`[publishers] ${ctx.tenantId} clean-up failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }
  result.heapDeltaMiB = Math.round(((memory().heapUsed - before) / MIB) * 10) / 10;
  return result;
}
