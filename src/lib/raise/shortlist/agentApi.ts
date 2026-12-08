import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { FitQuerySchema, readInvestorFit } from "./fit";
import { isRaiseShortlistEnabled } from "./flags";
import { FIT_NOTE } from "./words";

/**
 * Vizzy's investor fit read (/api/agent/raise/shortlist, RAISE_SHORTLIST_ENABLED). GET reads the
 * board's firms; POST takes `where` conditions on their fields (the company filter's shapes) and a
 * `limit`. Any member may read, for a brand with the Raise kit. The brand comes from the signed
 * canvas token in `X-Canvas-Context`, never the request. Names firms, never a person.
 */

export type ApiResult = { status: number; body: unknown };
export const FIT_LIMIT: RateLimitConfig = { prefix: "raise_fit", burstLimit: 10, hourlyLimit: 120 };

export interface FitDeps {
  db?: FirestoreLike;
  /** The Raise kit grant (tests pass their own). */
  granted?: (ctx: TenantContext) => Promise<boolean>;
}

/** The switch, the canvas key, the token and the limit. */
export async function fitAgentGate(req: Request, deps: FitDeps = {}): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isRaiseShortlistEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (await isRateLimited(`tenant:${ctx.tenantId}`, FIT_LIMIT, { db: deps.db })) return { ok: false, result: { status: 429, body: { error: "rate_limited" } } };
  return { ok: true, ctx };
}

/** The board's firms that fit `raw` (null for all), for a brand with the Raise kit. */
export async function fitAgentRead(ctx: TenantContext, raw: unknown, deps: FitDeps = {}): Promise<ApiResult> {
  const granted = await (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
  if (!granted) return { status: 403, body: { error: "not_included" } };
  const parsed = FitQuerySchema.safeParse(raw ?? {});
  if (!parsed.success) return { status: 400, body: { error: "invalid_input", issues: parsed.error.issues.slice(0, 4).map((i) => `${i.path.join(".")}: ${i.message}`) } };
  const r = await readInvestorFit(ctx, parsed.data, deps.db);
  if (!r.ok) return { status: r.status, body: { error: r.error, ...(r.field ? { field: r.field } : {}) } };
  if (!r.setUp) return { status: 200, body: { setUp: false, note: "The brand has no Investors or Funding board yet: an admin presses Set up for raising in Settings, Data model." } };
  const { ok: _ok, ...body } = r;
  return { status: 200, body: { ...body, note: FIT_NOTE } };
}
