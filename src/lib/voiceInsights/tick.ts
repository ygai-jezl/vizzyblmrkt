import { forTenant, takeVoiceInsightCall } from "@/lib/tenant";
import { listAllTenants } from "@/lib/tenant/registry";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { tenantMayUse } from "@/lib/plans/brandAccess";
import type { Tenant } from "@/lib/types/tenant";
import { isVoiceInsightsEnabled } from "./flags";
import type { ReadDeps } from "./read";
import { summarizeChat } from "./service";

/**
 * The voice chat insights lane of the lifecycle tick (VOICE_INSIGHTS_ENABLED, ADR-0032), every 5th
 * tick (about every 10 minutes). For each brand that may use voice_insights, taking turns, it reads
 * a page of the sign-ups marked `voiceInsightDue` (an equality query on the brand and the marker,
 * so no composite index) and sums up each, within the brand's daily cap. A chat the cap passes
 * over keeps its marker for the next day, and an admin can sum it up by hand.
 */

export const LANE = {
  TICK_MS: 120_000,
  EVERY: 5,
  OFFSET: 3,
  BUDGET_MS: 70_000,
  /** A read starts only with this much of the run left. */
  MIN_START_MS: 32_000,
  /** Chats one brand gets read a run. */
  PER_BRAND: 5,
  /** Chats one brand gets read a day. */
  DAILY_CAP: 200,
} as const;

/** A tick the lane runs on: Math.floor(now / 120_000) % 5 === 3. */
export const isVoiceInsightsTick = (nowMs: number) => Math.floor(nowMs / LANE.TICK_MS) % LANE.EVERY === LANE.OFFSET;

export interface VoiceInsightsDeps extends ReadDeps {
  listTenants?: () => Promise<Tenant[]>;
  clock?: () => number;
  /** The control database, for the brand's daily count (tests pass the fake). */
  controlDb?: FirestoreLike;
  /**
   * After a brand's summaries, before the next brand, while time allows (themes, group 3): how
   * many launches it rebuilt.
   */
  afterBrand?: (ctx: TenantContext, tenant: Tenant, summed: number) => Promise<number>;
}

export interface VoiceInsightsResult {
  brands: number;
  read: number;
  summed: number;
  failed: number;
  capped: number;
  /** Launches whose themes were rebuilt (VOICE_INSIGHTS_THEMES_ENABLED). */
  themes?: number;
  skipped?: "off" | "tick";
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export async function runVoiceInsights(opts: { deadlineMs: number }, deps: VoiceInsightsDeps = {}): Promise<VoiceInsightsResult> {
  const result: VoiceInsightsResult = { brands: 0, read: 0, summed: 0, failed: 0, capped: 0 };
  if (!isVoiceInsightsEnabled()) return { ...result, skipped: "off" };
  const clock = deps.clock ?? Date.now;
  const now = clock();
  if (!isVoiceInsightsTick(now)) return { ...result, skipped: "tick" };
  const tenants = (await (deps.listTenants ?? listAllTenants)()).filter((t) => tenantMayUse(t, "voice_insights"));
  const offset = tenants.length ? Math.floor(now / (LANE.TICK_MS * LANE.EVERY)) % tenants.length : 0;
  const rotated = [...tenants.slice(offset), ...tenants.slice(0, offset)];
  for (const t of rotated) {
    if (opts.deadlineMs - clock() < LANE.MIN_START_MS) break;
    const ctx: TenantContext = { tenantId: t.id, region: t.region, source: "system" };
    try {
      const due = await forTenant(ctx, deps.db).signups.find({ where: [["voiceInsightDue", "==", true]], limit: LANE.PER_BRAND });
      if (due.length) result.brands += 1;
      let summed = 0;
      for (const s of due) {
        if (opts.deadlineMs - clock() < LANE.MIN_START_MS) break;
        // The daily cap is taken just before the model is asked, so a chat set aside costs nothing.
        const beforeRead = async () => {
          const ok = await takeVoiceInsightCall(t.id, day(clock()), LANE.DAILY_CAP, deps.controlDb);
          if (ok) result.read += 1;
          return ok;
        };
        const r = await summarizeChat(ctx, s.id, { by: { type: "system", id: null } }, { ...deps, tenant: t, nowMs: clock(), beforeRead });
        if (r.ok) summed += 1;
        else if (r.error === "capped") {
          result.capped += 1;
          break;
        } else if (r.error === "failed" || r.error === "nothing_found") result.failed += 1;
      }
      result.summed += summed;
      // Themes are looked at for every granted brand: Sum up this chat can make a launch due too.
      if (deps.afterBrand && opts.deadlineMs - clock() >= LANE.MIN_START_MS) {
        const built = await deps.afterBrand(ctx, t, summed).catch(() => 0);
        if (built) {
          result.themes = (result.themes ?? 0) + built;
          if (!due.length) result.brands += 1;
        }
      }
    } catch (err) {
      result.failed += 1;
      console.warn(`[voice-insights] ${t.id} (${t.region}) failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }
  return result;
}
