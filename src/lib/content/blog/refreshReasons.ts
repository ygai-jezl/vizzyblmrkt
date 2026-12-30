import { z } from "zod";
import { isRefreshReasonLearningEnabled } from "@/lib/brandMap/flags";
import { mostOf } from "@/lib/loops/picks/cutoff";
import { readKept, sayNo, startAgain } from "@/lib/loops/picks/keep";
import { LOOP_RULES } from "@/lib/loops/registry";
import { getTenantById } from "@/lib/tenant";
import { changeTenantRuleNumbers } from "@/lib/tenant/control";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { REFRESH_DUE_REASONS, type RefreshDueReason } from "@/lib/types/articleRefresh";
import type { Tenant } from "@/lib/types/tenant";
import type { ApiResult } from "./refreshAdmin";
import { REASON_WORDS } from "./refreshReasonWords";

/**
 * Which reasons make a live article due by themselves, for this brand
 * (REFRESH_REASON_LEARNING_ENABLED, Work task 53, ADR-0060). Each of four is due now until an admin
 * moves it to look soon, which is offered once most of a team's newest answers to it were nothing to
 * change (./refreshDue.ts keeps them). A dead link is never one of the four.
 *
 * Worked out each time and never kept. A moved reason makes no article due, so no answer brings it
 * back: an admin does. Either way the count starts again. Server only.
 */

export interface RefreshReasonState {
  reason: RefreshDueReason;
  /** Moved to look soon. */
  soon: boolean;
  /** How many of the newest answers were nothing to change, when that is enough to offer the move. */
  offer: { hits: number; of: number } | null;
}

export interface ReasonDeps {
  db?: FirestoreLike;
  controlDb?: FirestoreLike;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  now?: () => Date;
}

/** The reasons a brand moved to look soon; none while it is off. */
export function lookSoonOf(tenant: Pick<Tenant, "ruleNumbers"> | null | undefined): RefreshDueReason[] {
  return isRefreshReasonLearningEnabled() ? (tenant?.ruleNumbers?.refreshSoon ?? []) : [];
}

/** The same, for a brand not yet read. One that can't be read has none moved. */
export async function lookSoonFor(ctx: TenantContext, deps: ReasonDeps = {}): Promise<RefreshDueReason[]> {
  if (!isRefreshReasonLearningEnabled()) return [];
  return lookSoonOf(await (deps.loadTenant ?? ((id) => getTenantById(id, deps.controlDb)))(ctx.tenantId).catch(() => null));
}

/** Each reason, where it is and what is offered; none while it is off. */
export async function refreshReasons(ctx: TenantContext, tenant: Pick<Tenant, "ruleNumbers"> | null, deps: ReasonDeps = {}): Promise<RefreshReasonState[]> {
  if (!isRefreshReasonLearningEnabled() || !tenant) return [];
  const soon = new Set(lookSoonOf(tenant));
  const kept = await readKept(ctx, "refresh_due", REFRESH_DUE_REASONS, deps.db);
  const need = { of: LOOP_RULES.reasonNothing.of, hits: LOOP_RULES.reasonNothing.nothing };
  return REFRESH_DUE_REASONS.map((reason, i) => ({ reason, soon: soon.has(reason), offer: soon.has(reason) ? null : mostOf(kept[i]!.picks.map((p) => p.picked === "nothing"), kept[i]!, need) }));
}

const Body = z.object({ reason: z.enum(REFRESH_DUE_REASONS), answer: z.enum(["soon", "keep", "now"]) }).strict();
const changed: ApiResult = { status: 409, body: { error: "changed", message: REASON_WORDS.changed } };

/**
 * An admin's answer about one reason: move it to look soon (only while that is offered), keep it due
 * now, or move it back to due now. Worked out again here, so what the page showed is never trusted.
 */
export async function answerRefreshReason(ctx: TenantContext, raw: unknown, deps: ReasonDeps = {}): Promise<ApiResult> {
  if (!isRefreshReasonLearningEnabled()) return { status: 404, body: { error: "not_found" } };
  if (ctx.role !== "admin") return { status: 403, body: { error: "forbidden" } };
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input" } };
  const { reason, answer } = parsed.data;
  const pickDeps = { db: deps.db, ...(deps.now ? { now: deps.now() } : {}) };
  try {
    if (answer !== "now") {
      const tenant = await (deps.loadTenant ?? ((id) => getTenantById(id, deps.controlDb)))(ctx.tenantId);
      if (!(await refreshReasons(ctx, tenant, deps)).find((r) => r.reason === reason)?.offer) return changed;
    }
    if (answer === "keep") {
      await sayNo(ctx, "refresh_due", reason, pickDeps);
      return { status: 200, body: { ok: true } };
    }
    const saved = await changeTenantRuleNumbers(
      ctx.tenantId,
      (was) => {
        const soon = was.refreshSoon ?? [];
        if (soon.includes(reason) === (answer === "soon")) return null;
        const next = answer === "soon" ? [...soon, reason] : soon.filter((r) => r !== reason);
        const { refreshSoon: _was, ...others } = was;
        return next.length ? { ...others, refreshSoon: next } : others;
      },
      deps.controlDb,
    );
    if (!saved) return changed;
  } catch (err) {
    console.warn("[freshness] answering a refresh reason failed:", err instanceof Error ? err.name : "error");
    return { status: 503, body: { error: "not_saved", message: REASON_WORDS.failed } };
  }
  // It is saved. If the count can't start again, the worst is an offer that comes back early.
  await startAgain(ctx, "refresh_due", reason, pickDeps).catch((err) => console.warn("[freshness] starting a refresh reason's count again failed:", err instanceof Error ? err.name : "error"));
  return { status: 200, body: { ok: true } };
}
