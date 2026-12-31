import { createHash } from "node:crypto";
import { isStoppedBrand, listAllTenants } from "@/lib/tenant/registry";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { tenantMayUse } from "@/lib/plans/brandAccess";
import type { Publisher } from "@/lib/types/publisher";
import { cleanArticlesLeft } from "./articleIndex";
import { duePublishers, dueRecordOf, patchBrandState, readBrandState } from "./brandState";
import { cleanOldDays, cleanUpOverdue } from "./days";
import { isPublisherArticlesEnabled, isPublisherSuggestEnabled, isPublishersEnabled } from "./flags";
import { subjectsReady, type SubjectVectors } from "./match";
import type { PublisherReadDeps, PublisherReadsResult } from "./reads";
import { advancePublisherSteps, nextStep, type Step } from "./steps";
import { suggestInSpareTime, type SuggestDeps } from "./suggest";

/**
 * The scheduled side of Publishers (`publishers`, a job of the lifecycle tick, every 2 minutes,
 * worker secret only), within its own 40 second budget:
 *
 * 1. first, each brand in its own 2 minute slot of the day deletes its days older than 120 (a few
 *    cheap deletes, from its clean up marker); a brand that lost the grant but still has days is
 *    cleaned too, when its marker is old or it has none;
 * 2. then the brands that may use Publishers are looked at, 8 at once, starting somewhere new each
 *    tick: each costs one small read of its state record, and its publishers are read only when
 *    the record says one is due (every brand's on a scan tick, about every 30 minutes, which also
 *    puts a stale record right). Setups go first, then checks, the longest overdue first, so a tick
 *    carries on where the last stopped;
 * 3. on a scan tick, spare time matches posts still waiting, for brands that have subjects to
 *    match against (looked at once a tick);
 * 4. with PUBLISHER_SUGGEST_ENABLED, spare time works out one brand's suggested publishers when a
 *    week has passed, its sources changed, or a day after a run that found none (suggest.ts): each
 *    brand's record is looked at in its own turn, about every 30 minutes, and one brand at most is
 *    worked out a tick.
 *
 * With PUBLISHER_ARTICLES_ENABLED, publisher reads (src/lib/publishers/reads.ts) start right after
 * the clean up, for the brands that may use Publishers and Publisher articles, and run beside the
 * checks and the suggestions: a run with many checks due never leaves them waiting, and they never
 * hold the checks or the suggestions up.
 *
 * Nothing is started with too little time left, and one publisher's failure never stops the rest.
 * A brand's subject vectors are made once a run and shared by its publishers. The run's line in the
 * log says how many were due and how many ran, and how much the heap grew, as the loops lane's does.
 */

export interface PublisherTickDeps extends PublisherReadDeps {
  listTenants?: () => Promise<Tenant[]>;
  /** The instance's memory, for the log line. */
  memory?: () => { heapUsed: number };
  /** Suggested publishers' own deps (tests pass the AI answers read and the brand's own hosts). */
  suggest?: Omit<SuggestDeps, "db" | "now" | "clock" | "deadlineMs">;
}

export interface PublisherTickResult {
  brands: number;
  /** Brands whose publishers were read (the rest had nothing due). */
  read: number;
  /** Setups and checks due this run. */
  due: number;
  /** Setup steps and checks that ran. */
  setups: number;
  checks: number;
  /** Publishers whose waiting posts were matched in spare time. */
  drained: number;
  failed: number;
  cleaned: number;
  /** Brands whose suggested publishers were worked out this run (one at most). */
  suggested: number;
  /** Brands whose suggestions failed this run (apart from `failed`, which counts the checks). */
  suggestFailed: number;
  scanned: boolean;
  heapDeltaMiB: number;
  /** Publisher reads this run (PUBLISHER_ARTICLES_ENABLED); absent with the switch off. */
  articles?: PublisherReadsResult;
}

const TICK_MS = 120_000;
/** One in 15 ticks is a scan tick: about every 30 minutes. */
const SCAN_EVERY = 15;
/** 2 minute slots in a day, for the daily clean up per brand. */
const SLOTS = 720;
/** Brands looked at side by side. */
const BRANDS_AT_ONCE = 8;
/** No one publisher holds the run longer than this. */
const PER_PUBLISHER_MS = 20_000;
/** Below this, no setup or check is started. */
const MIN_LEFT_MS = 12_000;
/** Below this, no matching of waiting posts is started. */
const DRAIN_MIN_LEFT_MS = 8_000;
/** Below this, no clean up is started. */
const CLEAN_MIN_LEFT_MS = 2_000;
const MIB = 1024 * 1024;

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

/** The brands in an order that starts somewhere new each tick, so none waits behind the same others every time. */
export function rotated<T>(items: readonly T[], nowMs: number): T[] {
  if (!items.length) return [];
  const offset = Math.floor(nowMs / TICK_MS) % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}

/** Run `work` over `items`, `limit` at a time, in order. */
async function eachLimited<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await work(item);
    }
  });
  await Promise.all(lanes);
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
  const result: PublisherTickResult = { brands: 0, read: 0, due: 0, setups: 0, checks: 0, drained: 0, failed: 0, cleaned: 0, suggested: 0, suggestFailed: 0, scanned: false, heapDeltaMiB: 0 };
  if (!isPublishersEnabled()) return result;
  const memory = deps.memory ?? (() => process.memoryUsage());
  const before = memory().heapUsed;
  const clock = deps.clock ?? Date.now;
  const scan = isScanTick(clock());
  result.scanned = scan;
  const all = await (deps.listTenants ?? listAllTenants)();
  const granted = rotated(
    all.filter((t) => !isStoppedBrand(t) && tenantMayUse(t, "publishers")),
    clock(),
  );
  const grantedIds = new Set(granted.map((t) => t.id));

  // 1. Clean up first: a few cheap deletes per brand, in its own slot of the day.
  for (const t of all.filter((x) => inCleanSlot(x.id, clock()))) {
    if (opts.deadlineMs - clock() < CLEAN_MIN_LEFT_MS) break;
    const ctx = ctxOf(t);
    try {
      // A brand that is stopped, or lost the grant or this copy's Publishers, is cleaned only when it has old days.
      if (!grantedIds.has(t.id) && !(await cleanUpOverdue(ctx, clock(), deps))) continue;
      // Articles of publishers stopped while they couldn't be removed, whatever the reads' switch
      // says: first, and on their own, so a failure of the days' clean up never skips them.
      await cleanArticlesLeft(ctx, { db: deps.db, search: deps.search, embedSearch: deps.embed }).catch((err: unknown) =>
        console.warn(`[publishers] ${t.id} articles left not cleaned: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`),
      );
      result.cleaned += await cleanOldDays(ctx, clock(), deps);
    } catch (err) {
      console.warn(`[publishers] ${t.id} clean up failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }

  // Publisher reads start now, beside everything below, for brands that may use them too.
  const reading = isPublisherArticlesEnabled()
    ? import("./reads")
        .then(({ runPublisherReads }) => runPublisherReads(granted.filter((t) => tenantMayUse(t, "publisher_articles")), opts, deps))
        .catch((err: unknown) => {
          console.warn(`[publishers] reads failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
          return null;
        })
    : null;

  // 2. What is due, across brands, 8 at once: one small read each, its publishers only when due.
  const due: Due[] = [];
  const waiting: Array<{ ctx: TenantContext; id: string }> = [];
  await eachLimited(granted, BRANDS_AT_ONCE, async (t) => {
    if (opts.deadlineMs - clock() < MIN_LEFT_MS) return;
    const ctx = ctxOf(t);
    try {
      result.brands += 1;
      const nowMs = clock();
      const state = scan ? null : await readBrandState(ctx, deps);
      // A brand with a record and nothing due costs this one read.
      if (state && (state.nextDueAt === null || Date.parse(state.nextDueAt) > nowMs)) return;
      const rows: Publisher[] = await duePublishers(ctx, deps);
      result.read += 1;
      // A scan, or a brand with no record yet, puts the brand's due record right.
      if (scan || !state) await patchBrandState(ctx, dueRecordOf(rows), deps).catch(() => undefined);
      for (const p of rows) {
        const step = nextStep(p, nowMs);
        if (step) due.push({ ctx, id: p.id, step, at: p.nextCheckAt ?? p.createdAt });
        else if (p.status === "watching" && p.waiting > 0) waiting.push({ ctx, id: p.id });
      }
    } catch (err) {
      console.warn(`[publishers] tenant ${t.id} (${t.region}) list failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  });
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

  // 3. Spare time on a scan tick: posts still waiting, for brands with subjects to match against.
  if (scan) {
    const ready = new Map<string, boolean>();
    for (const { ctx, id } of waiting) {
      if (opts.deadlineMs - clock() < DRAIN_MIN_LEFT_MS) break;
      try {
        // Looked at once a tick per brand: a brand with no subjects (no map) has nothing claimed, read or saved.
        if (!ready.has(ctx.tenantId)) ready.set(ctx.tenantId, await subjectsReady(ctx, { ...deps, cache }));
        if (!ready.get(ctx.tenantId)) continue;
        const ran = await advancePublisherSteps(ctx, id, Math.min(opts.deadlineMs, clock() + PER_PUBLISHER_MS), { ...deps, cache, drain: true });
        if (ran.steps.includes("drain")) result.drained += 1;
      } catch (err) {
        result.failed += 1;
        console.warn(`[publishers] ${ctx.tenantId}/${id} matching failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      }
    }
  }

  // 4. Spare time: one brand's suggested publishers, worked out again once a week (sooner when its
  // sources change, daily while none are found), while the reads (started after the clean up) go on
  // beside it.
  if (isPublisherSuggestEnabled()) {
    const run = await suggestInSpareTime(granted, opts.deadlineMs, { ...deps.suggest, db: deps.db, now: deps.now ?? (() => new Date(clock())), clock });
    result.suggested = run.suggested;
    result.suggestFailed = run.failed;
  }
  if (reading) {
    const articles = await reading;
    if (articles) result.articles = articles;
  }
  result.heapDeltaMiB = Math.round(((memory().heapUsed - before) / MIB) * 10) / 10;
  return result;
}
