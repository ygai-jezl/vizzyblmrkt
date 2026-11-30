import { tenantMayUse } from "@/lib/plans/brandAccess";
import { pickNextUp } from "@/lib/nextUp/pick";
import { nextUpCandidates } from "@/lib/nextUp/candidates";
import { readBrandMap } from "@/lib/brandMap/store";
import { forTenant } from "@/lib/tenant";
import { listAllTenants } from "@/lib/tenant/registry";
import type { TenantContext } from "@/lib/tenant/types";
import { AutopilotSettingsSchema, nextUpDocId, type NextUpDoc } from "@/lib/types/autopilot";
import type { Tenant } from "@/lib/types/tenant";
import { advanceRun, STEP_MS } from "./advance";
import { DRAFT_STEP_MS, DRAFT_STEPS, releasePlan, type DraftDeps } from "./draftSteps";
import { isAutopilotEnabled, isNextUpKeepUpEnabled } from "./flags";
import { activeRuns, createRun, getRun, heldQuestionIds, scheduledRunId } from "./runs";
import { takeAnswers } from "./answers";

/**
 * The autopilot lane of the lifecycle tick (every 2 minutes, CREATE_ARTICLE_AUTOPILOT_ENABLED). On
 * a brand's chosen weekday it starts that week's runs (one at a time: a brand never has two going),
 * and each tick it moves at most two runs on by one step, only when there's time for that step.
 * With NEXT_UP_KEEP_UP_ENABLED, after the runs, it gives one brand whose Next up emptied new picks.
 */

export interface AutopilotTickDeps extends DraftDeps {
  listTenants?: () => Promise<Tenant[]>;
  clock?: () => number;
  /** Next up's picking (tests inject it). */
  pick?: typeof pickNextUp;
  /** Whether the map has no open question at all (tests inject it). */
  nothingOpen?: typeof nothingOpen;
}

export interface AutopilotTickResult {
  tenants: number;
  started: number;
  advanced: number;
  /** Brands whose empty Next up was refilled this tick (NEXT_UP_KEEP_UP_ENABLED; absent while off). */
  refilled?: number;
}

/**
 * Whether a brand's map was read and has no open question at all, leaving none out for being held
 * by a run or skipped lately: only then will a refill never find a pick. False when the map can't
 * be read (or isn't saved), so a passing failure never stops the refill.
 */
export async function nothingOpen(ctx: TenantContext, deps: Pick<AutopilotTickDeps, "db">): Promise<boolean> {
  const read = await readBrandMap(ctx, deps.db).catch(() => null);
  if (read?.state !== "ok") return false;
  const open = await nextUpCandidates(ctx, { max: 1 }, { db: deps.db }).catch(() => null);
  return open !== null && open.length === 0;
}

/** Next up records read per tick for the refill, at most. */
const REFILL_READS = 20;
/** Time left in the tick for a refill: picking may take as long as Choose again. */
const REFILL_MS = 50_000;

/**
 * Whether a brand's Next up is due new picks: its list is empty, the time it said has passed, and
 * it wasn't refilled today (UTC). Pure.
 */
export function dueRefill(doc: Pick<NextUpDoc, "picks" | "refillAt" | "refilledOn"> | null, now: Date): boolean {
  return Boolean(doc?.refillAt && Date.parse(doc.refillAt) <= now.getTime() && !doc.picks.length && doc.refilledOn !== now.toISOString().slice(0, 10));
}

/**
 * Next up keeps up: an emptied list gets new picks from here, one brand a tick, at most once a day
 * each, for brands with Next up whatever their autopilot mode. A few records are read a tick, in
 * turn. The day is marked before picking, so two ticks never both pick, and a pick that fails
 * waits for tomorrow. True when it picked.
 */
async function refillOne(granted: Tenant[], opts: { deadlineMs: number }, deps: AutopilotTickDeps): Promise<boolean> {
  const clock = deps.clock ?? Date.now;
  const now = new Date(clock());
  const offset = granted.length ? Math.floor(clock() / TICK_MS) % granted.length : 0;
  const order = [...granted.slice(offset), ...granted.slice(0, offset)].slice(0, REFILL_READS);
  for (const t of order) {
    const ctx: TenantContext = { tenantId: t.id, region: t.region, source: "system" };
    try {
      const repo = forTenant(ctx, deps.db).nextUp;
      if (!dueRefill(await repo.getById(nextUpDocId(t.id)), now)) continue;
      const marked = await repo.claim(nextUpDocId(t.id), (cur) => (dueRefill(cur, now) ? { refilledOn: now.toISOString().slice(0, 10) } : null));
      if (!marked) continue;
      const got = await (deps.pick ?? pickNextUp)(ctx, { by: "schedule", deadlineMs: opts.deadlineMs - 5_000 }, {
        db: deps.db,
        loadTenant: deps.loadTenant ?? (async () => t),
        // As the autopilot passes them: every question a run took lately stays out.
        activeQuestionIds: (c) => heldQuestionIds(c, { db: deps.db, now: () => new Date(clock()) }),
        ...(deps.search ? { search: deps.search } : {}),
      });
      // Nothing to choose from: no new picks are coming, so the card says so instead of New picks soon.
      // A map that couldn't be read, or questions held only by runs and skips, try again tomorrow.
      if (!got.ok && (got.error === "no_questions" || got.error === "no_map") && (await (deps.nothingOpen ?? nothingOpen)(ctx, deps))) {
        await repo.claim(nextUpDocId(t.id), (cur) => (cur.refillAt ? { refillAt: null } : null));
      }
      return got.ok;
    } catch (err) {
      console.warn(`[autopilot] refilling Next up for ${t.id} failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
      return false;
    }
  }
  return false;
}

const STEPS_PER_TICK = 2;
const TICK_MS = 120_000;
const DEFAULT_STEP_MS = 30_000;

/** "2026-W47": the ISO week a date falls in. */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** 1 (Monday) to 7 (Sunday), in UTC. */
export const isoWeekday = (d: Date) => d.getUTCDay() || 7;

/**
 * Start this week's next run for a brand: the first on its chosen day, the rest one after another,
 * carrying on through the rest of the week when they don't all fit that day. Never two at once.
 */
async function startRun(ctx: TenantContext, t: Tenant, now: Date, deps: AutopilotTickDeps): Promise<boolean> {
  const settings = AutopilotSettingsSchema.parse(t.autopilot ?? {});
  const today = isoWeekday(now);
  if (settings.mode === "off" || today < settings.weekday) return false;
  if ((await activeRuns(ctx, deps)).some((r) => r.trigger === "schedule")) return false;
  const week = isoWeek(now);
  // After the chosen day, only a week that already started carries on (turning it on late waits for next week).
  if (today !== settings.weekday && !(await getRun(ctx, scheduledRunId(t.id, week, 0), deps))) return false;
  for (let slot = 0; slot < settings.perWeek; slot += 1) {
    const id = scheduledRunId(t.id, week, slot);
    if (await getRun(ctx, id, deps)) continue;
    const mode = settings.mode === "draft" && tenantMayUse(t, "article_autopilot") ? "draft" : "suggest";
    await createRun(ctx, { id, mode, trigger: "schedule", step: "pick", question: null }, deps);
    return true;
  }
  return false;
}

export async function runAutopilot(opts: { deadlineMs: number }, deps: AutopilotTickDeps = {}): Promise<AutopilotTickResult> {
  const result: AutopilotTickResult = { tenants: 0, started: 0, advanced: 0 };
  if (!isAutopilotEnabled()) return result;
  const clock = deps.clock ?? Date.now;
  // Brands with Next up; of those, the ones whose autopilot runs.
  const granted = (await (deps.listTenants ?? listAllTenants)()).filter((t) => tenantMayUse(t, "next_up"));
  const tenants = granted.filter((t) => AutopilotSettingsSchema.parse(t.autopilot ?? {}).mode !== "off");
  const offset = tenants.length ? Math.floor(clock() / TICK_MS) % tenants.length : 0;
  const order = [...tenants.slice(offset), ...tenants.slice(0, offset)];
  const stepDeps: DraftDeps = { ...deps, now: () => new Date(clock()), steps: DRAFT_STEPS, onEnded: (c, r) => releasePlan(c, r, deps) };
  for (const t of order) {
    if (result.advanced >= STEPS_PER_TICK || opts.deadlineMs - clock() < DEFAULT_STEP_MS) break;
    const ctx: TenantContext = { tenantId: t.id, region: t.region, source: "system" };
    try {
      result.tenants += 1;
      if (await startRun(ctx, t, new Date(clock()), deps)) result.started += 1;
      // Team answers to a draft's questions: the draft goes round again, or Review says they're in.
      await takeAnswers(ctx, { db: deps.db, now: () => new Date(clock()) }).catch(() => 0);
      for (const run of await activeRuns(ctx, deps)) {
        if (result.advanced >= STEPS_PER_TICK) break;
        const needs = STEP_MS[run.step] ?? DRAFT_STEP_MS[run.step] ?? DEFAULT_STEP_MS;
        if (opts.deadlineMs - clock() < needs || Date.parse(run.nextAt) > clock()) continue;
        if (await advanceRun(ctx, run.id, { deadlineMs: opts.deadlineMs }, stepDeps)) result.advanced += 1;
      }
    } catch (err) {
      console.warn(`[autopilot] ${t.id} failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    }
  }
  // Next up keeps up (NEXT_UP_KEEP_UP_ENABLED): after the runs, with time left for a pick.
  if (isNextUpKeepUpEnabled()) {
    result.refilled = opts.deadlineMs - clock() >= REFILL_MS && (await refillOne(granted, opts, deps)) ? 1 : 0;
  }
  return result;
}
