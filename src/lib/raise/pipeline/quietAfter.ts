import { z } from "zod";
import { mostOf } from "@/lib/loops/picks/cutoff";
import { answerQuietOffer, readQuietAnswers } from "@/lib/loops/picks/keep";
import { LOOP_RULES } from "@/lib/loops/registry";
import { getTenantById, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import { changeTenantRuleNumbers } from "@/lib/tenant/control";
import type { FirestoreLike } from "@/lib/tenant/types";
import { QUIET_AFTER_CHOICES, QuietAfterSchema, type QuietAfter } from "@/lib/types/ruleNumbers";
import type { Tenant } from "@/lib/types/tenant";
import type { ApiResult } from "./board";
import { QUIET_AFTER_DAYS, todayFor } from "./due";
import { isInvestorQuietLearningEnabled, isRaiseFollowupsEnabled, quietAfterOf } from "./flags";
import { clearTooSoon } from "./followups";
import { QUIET_WORDS } from "./words";

/**
 * A brand's own Quiet after (INVESTOR_QUIET_LEARNING_ENABLED, Work task 53, ADR-0060): how many days
 * without a touch before someone in a stage in play is quiet. Only an admin changes it. It is one
 * number for the brand, read through quietAfterOf (./flags.ts) by the board, the follow-ups, the
 * timeline and Vizzy, so they always agree.
 *
 * When most of a team's newest quiet follow-ups were dismissed, admins are offered the next number
 * up, worked out each time from the answers ./followups.ts keeps. At 30 there is nothing more to
 * offer, and a lower one is only ever an admin's own pick: nobody is asked about someone who isn't
 * quiet yet, so no answer could say so. Server only.
 */

export interface QuietOffer {
  /** How many of the newest answers were Dismiss, and the number offered. */
  dismissed: number;
  of: number;
  to: QuietAfter;
}

export interface QuietDeps {
  db?: FirestoreLike;
  controlDb?: FirestoreLike;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  now?: () => Date;
  forget?: (tenantId: string) => void;
}

const LIMIT: RateLimitConfig = { prefix: "raise_quiet_after", burstLimit: 20, hourlyLimit: 200 };
const Body = z.object({ from: QuietAfterSchema, to: QuietAfterSchema }).strict();
const changed: ApiResult = { status: 409, body: { error: "changed", message: QUIET_WORDS.changed } };

/** The next number up, once enough of the team's newest answers since it last changed were Dismiss; null when there is none to offer. */
export async function quietOffer(ctx: TenantContext, now: QuietAfter, db?: FirestoreLike): Promise<QuietOffer | null> {
  const to = QUIET_AFTER_CHOICES.find((n) => n > now);
  if (!to || !isInvestorQuietLearningEnabled() || !isRaiseFollowupsEnabled()) return null;
  const kept = await readQuietAnswers(ctx, db);
  const { of, dismissed } = LOOP_RULES.quietDismissed;
  const most = mostOf(kept.picks.map((p) => p.picked === "dismissed"), kept, { of, hits: dismissed });
  return most && { dismissed: most.hits, of: most.of, to };
}

/** Off, a member, or too many at once: the answer, or null to go on. */
async function refused(ctx: TenantContext, deps: QuietDeps): Promise<ApiResult | null> {
  if (!isInvestorQuietLearningEnabled()) return { status: 404, body: { error: "not_found" } };
  if (ctx.role !== "admin") return { status: 403, body: { error: "forbidden" } };
  return (await isRateLimited(`user:${ctx.tenantId}:${ctx.userId ?? "anon"}`, LIMIT, { db: deps.db })) ? { status: 429, body: { error: "rate_limited", message: QUIET_WORDS.failed } } : null;
}

/**
 * Set it to `to`, from the number the board showed (409 when that has changed). A longer one clears
 * the open follow-ups that came up sooner, and answers given before it no longer count towards an
 * offer. YouGrow's own number is kept as none.
 */
export async function setQuietAfter(ctx: TenantContext, raw: unknown, deps: QuietDeps = {}): Promise<ApiResult> {
  const no = await refused(ctx, deps);
  if (no) return no;
  const body = Body.safeParse(raw);
  if (!body.success || body.data.from === body.data.to) return { status: 400, body: { error: "invalid_input" } };
  const { from, to } = body.data;
  const now = deps.now?.() ?? new Date();
  try {
    const saved = await changeTenantRuleNumbers(
      ctx.tenantId,
      ({ quietAfterDays: was = QUIET_AFTER_DAYS, ...others }) => (was !== from ? null : to === QUIET_AFTER_DAYS ? others : { ...others, quietAfterDays: to }),
      deps.controlDb,
    );
    if (!saved) return changed;
  } catch (err) {
    console.warn("[raise] saving Quiet after failed:", err instanceof Error ? err.name : "error");
    return { status: 503, body: { error: "not_saved", message: QUIET_WORDS.failed } };
  }
  // It is saved. What fails from here comes right by itself: the hourly run clears the rest, and the worst of a count that didn't start again is an offer that comes early.
  const warn = (what: string) => (err: unknown) => {
    console.warn(`[raise] ${what} failed:`, err instanceof Error ? err.name : "error");
    return 0;
  };
  await answerQuietOffer(ctx, "change", { db: deps.db, now }).catch(warn("starting the quiet answers again"));
  let cleared = 0;
  if (to > from && isRaiseFollowupsEnabled()) {
    const tenant = await (deps.loadTenant ?? ((id: string) => getTenantById(id, deps.controlDb)))(ctx.tenantId).catch(() => null);
    cleared = await clearTooSoon(ctx, { quietAfterDays: to, today: todayFor(tenant?.timeZone, now) }, { type: "member", id: ctx.userId ?? null }, { db: deps.db, now }).catch(warn("clearing follow-ups that came up sooner"));
  }
  if (deps.forget) deps.forget(ctx.tenantId);
  else (await import("@/lib/review/summary")).forgetReviewCount(ctx.tenantId);
  return { status: 200, body: { ok: true, quietAfterDays: to, cleared } };
}

/**
 * Keep it as it is, for the offer the board showed: 409 when that is no longer what is offered. The
 * offer rests until enough new answers came (LOOP_RULES.offerRest).
 */
export async function keepQuietAfter(ctx: TenantContext, raw: unknown, deps: QuietDeps = {}): Promise<ApiResult> {
  const no = await refused(ctx, deps);
  if (no) return no;
  const body = Body.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  try {
    const now = quietAfterOf(await (deps.loadTenant ?? ((id: string) => getTenantById(id, deps.controlDb)))(ctx.tenantId));
    if (now !== body.data.from || (await quietOffer(ctx, now, deps.db))?.to !== body.data.to) return changed;
    await answerQuietOffer(ctx, "no", { db: deps.db, now: deps.now?.() });
  } catch (err) {
    console.warn("[raise] keeping Quiet after as it is failed:", err instanceof Error ? err.name : "error");
    return { status: 503, body: { error: "not_saved", message: QUIET_WORDS.failed } };
  }
  return { status: 200, body: { ok: true } };
}
