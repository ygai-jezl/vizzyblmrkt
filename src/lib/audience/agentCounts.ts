import { isRateLimited, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { isOneViewEnabled } from "./flags";
import { peopleFilters } from "./peopleList";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isConsentCheckEnabled } from "@/lib/consent/flags";
import { ideaReach, REACH_READ_MAX } from "@/lib/consent/reach";

/**
 * What Vizzy may read about a brand's audience (AUDIENCE_ONE_VIEW_ENABLED): how many
 * people there are, how many we can email, and how many are on each launch, from the
 * brand's own site, and in each product at each stage. Counts only, never a person, a
 * name or an address. Auth is the signed canvas token, which also names the brand.
 *
 * With the consent check on (CONSENT_CHECK_ENABLED, piece F2), each launch also says how many of
 * its confirmed people its emails can reach, counted from the consent record as every send asks it
 * (`canEmail`, a floor when `canEmailAtLeast`). At most REACH_READ_MAX people are read in all; a
 * launch past that says null.
 */

/** Each launch's reach from the record, read across launches until the budget runs out. */
async function launchReach(ctx: TenantContext, launches: ReadonlyArray<{ id: string }>, db?: FirestoreLike) {
  const out = new Map<string, { canEmail: number | null; canEmailAtLeast?: true }>();
  let budget = REACH_READ_MAX;
  for (const l of launches) {
    if (budget <= 0) {
      out.set(l.id, { canEmail: null });
      continue;
    }
    const r = await ideaReach(ctx, l.id, { db, max: budget });
    budget -= Math.min(r.total, budget);
    out.set(l.id, { canEmail: r.get, ...(r.atLeast ? { canEmailAtLeast: true as const } : {}) });
  }
  return out;
}

export type ApiResult = { status: number; body: unknown };

/** One read is a few count() queries per launch and product; plenty for a chat. */
const COUNTS_LIMIT = { prefix: "audience_agent", burstLimit: 10, hourlyLimit: 120 };

export function audienceAgentGate(req: Request): { ok: true; ctx: TenantContext } | { ok: false; result: ApiResult } {
  if (!isOneViewEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  return { ok: true, ctx: tenantContextFromCanvasToken(verified.claims) };
}

export async function agentAudienceCounts(ctx: TenantContext, db?: FirestoreLike): Promise<ApiResult> {
  if (await isRateLimited(`tenant:${ctx.tenantId}`, COUNTS_LIMIT, { db })) return { status: 429, body: { error: "rate_limited" } };
  const f = await peopleFilters(ctx, db);
  const reach = isConsentCheckEnabled() ? await launchReach(ctx, f.launches, db) : null;
  return {
    status: 200,
    body: {
      people: f.everyone,
      canEmail: f.canEmail,
      fromYourSite: f.via.site,
      launches: f.launches.map((l) => ({ name: l.name, people: l.count, ...(reach?.get(l.id) ?? {}) })),
      products: f.products.map((p) => ({ name: p.name, people: p.count, stages: p.stages })),
      // Vizzy reads the note: while the app calls launches ideas, it says so, so Vizzy uses the app's word.
      note:
        (isIdeaWordsEnabled()
          ? "One person per address across every launch (the app calls them ideas) and product. Stages are per product: someone stuck is not counted as onboarding, and quiet overlaps the other stages."
          : "One person per address across every launch and product. Stages are per product: someone stuck is not counted as onboarding, and quiet overlaps the other stages.") +
        (reach
          ? " A launch's canEmail is how many of its confirmed people its emails can reach, from each person's consent record, as every send checks it; canEmailAtLeast means more may, and null means it wasn't counted."
          : ""),
    },
  };
}
