import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import type { AdminGate } from "@/lib/connect/admin";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isRateLimited } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import { CompetitorPatchSchema, MonitorInputSchema } from "@/lib/types/competitor";
import { forgetReviewCount } from "@/lib/review/summary";
import { isStrategyCompetitorsEnabled } from "@/lib/brandStrategy/flags";
import { competitorsDoor } from "@/lib/brandStrategy/adminApi";
import { logStrategyDecisions, noteMonitored } from "@/lib/brandStrategy/store";
import { isCompetitorsEnabled } from "./flags";
import { advanceCompetitor, type StepDeps } from "./steps";
import {
  addToBrandMap,
  checkNow,
  getCompetitor,
  listChanges,
  listCompetitors,
  listPosts,
  markSeen,
  monitorCompetitor,
  onBrandMap,
  removeCompetitor,
  retryCompetitor,
  unseenChanges,
  updateCompetitor,
  type Result,
} from "./store";
import { articlesForDetail, type CoverageDeps } from "./coverage";
import { detailOf, summaryOf } from "./view";

/**
 * The APIs behind Brand › Competitors: origin, switch, sign-in, admin (to change anything) and
 * the brand's access to the feature, in that order. Members can read; admins add, change, check
 * and stop watching.
 */

async function gate(req: Request, admin: boolean): Promise<AdminGate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isCompetitorsEnabled()) return { ok: false, response: NextResponse.json({ error: "competitors_disabled" }, { status: 503 }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  if (admin && ctx.role !== "admin") return { ok: false, response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  if (!(await brandCanUse(ctx, "competitors"))) return { ok: false, response: NextResponse.json({ error: "not_included" }, { status: 403 }) };
  return { ok: true, ctx };
}

export const competitorsAdmin = (req: Request) => gate(req, true);
export const competitorsReader = (req: Request) => gate(req, false);

/** Monitor: five new competitors an hour per brand. */
export const MONITOR_LIMIT = { prefix: "competitors_monitor", burstLimit: 3, hourlyLimit: 5 };
/** Check now: three an hour per competitor (each reads their site again). */
export const CHECK_LIMIT = { prefix: "competitors_check", burstLimit: 2, hourlyLimit: 3 };
/** Work done in one request while a person waits. */
const ADVANCE_MS = 20_000;

export type ApiDeps = StepDeps & CoverageDeps & { limit?: typeof isRateLimited };

const noStore = { "cache-control": "no-store" };

function fail(r: Extract<Result<unknown>, { ok: false }>): Response {
  return NextResponse.json(
    {
      error: r.error,
      ...(r.id ? { id: r.id } : {}),
      ...(r.issues ? { issues: r.issues.slice(0, 5) } : {}),
      // too_many with a brand or plan limit: the page says it ("You can watch up to 3 competitors on your plan.").
      ...(r.limit !== undefined ? { limit: r.limit, from: r.from } : {}),
    },
    { status: r.status },
  );
}

function invalid(issues: { path: PropertyKey[]; message: string }[]): Response {
  return NextResponse.json(
    { error: "invalid_input", issues: issues.slice(0, 5).map((i) => `${i.path.map(String).join(".") || "input"}: ${i.message}`) },
    { status: 400 },
  );
}

async function detailView(ctx: TenantContext, id: string, deps: ApiDeps) {
  const c = await getCompetitor(ctx, id, deps);
  if (!c) return null;
  const [changes, posts, mapped, articles] = await Promise.all([
    listChanges(ctx, id, deps),
    listPosts(ctx, id, deps),
    onBrandMap(ctx, [c], deps),
    articlesForDetail(ctx, id, deps).catch(() => null),
  ]);
  return detailOf(c, changes, posts, mapped.has(c.id), articles);
}

/**
 * The list. Asked for (`suggestions`) and joined to the strategy (STRATEGY_COMPETITORS_ENABLED),
 * the finder's suggestions and group hints too: the page asks after its own changes, never on the
 * poll it runs while a competitor is set up, which needs the list alone.
 */
export async function listFromRequest(ctx: TenantContext, deps: ApiDeps = {}, opts: { suggestions?: boolean } = {}): Promise<Response> {
  const competitors = await listCompetitors(ctx, deps);
  const [changes, mapped, door] = await Promise.all([
    unseenChanges(ctx, deps),
    onBrandMap(ctx, competitors, deps),
    opts.suggestions ? competitorsDoor(ctx, competitors, deps).catch(() => null) : Promise.resolve(null),
  ]);
  return NextResponse.json(
    { competitors: competitors.map((c) => summaryOf(c, changes, mapped.has(c.id))), ...(door ? { suggestions: door.suggestions, was: door.was } : {}) },
    { headers: noStore },
  );
}

export async function detailFromRequest(ctx: TenantContext, id: string, deps: ApiDeps = {}): Promise<Response> {
  const detail = await detailView(ctx, id, deps);
  return detail ? NextResponse.json({ competitor: detail }, { headers: noStore }) : NextResponse.json({ error: "not_found" }, { status: 404 });
}

/** Monitor: start watching, then do the first steps while the person waits. */
export async function monitorFromRequest(ctx: TenantContext, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = MonitorInputSchema.safeParse(groupOff(body));
  if (!parsed.success) return invalid(parsed.error.issues);
  if (await (deps.limit ?? isRateLimited)(`tenant:${ctx.tenantId}`, MONITOR_LIMIT, { db: deps.db })) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const r = await monitorCompetitor(ctx, parsed.data, deps);
  if (!r.ok) return fail(r);
  // Joined: Monitor on one the finder suggested is what a tick was, kept on the strategy.
  if (isStrategyCompetitorsEnabled()) await noteMonitored(ctx, { name: r.value.competitor.name, site: r.value.competitor.site }, deps).catch(() => false);
  await advanceCompetitor(ctx, r.value.competitor.id, (deps.clock ?? Date.now)() + ADVANCE_MS, deps);
  const detail = await detailView(ctx, r.value.competitor.id, deps);
  return NextResponse.json({ competitor: detail, brandMap: r.value.brandMap }, { status: 201 });
}

/**
 * A body as it reads while Strategy and Competitors aren't joined: its `group` left out, as any
 * field the page didn't know was before, so nothing about a competitor's group changes.
 */
function groupOff(body: unknown): unknown {
  if (isStrategyCompetitorsEnabled() || !body || typeof body !== "object" || Array.isArray(body)) return body;
  const { group: _g, ...rest } = body as Record<string, unknown>;
  void _g;
  return rest;
}

/**
 * Rename it, choose its news page or sitemap, pause or resume, or put it in a group. A group that
 * changes is logged on the brand strategy as `competitor_grouped` (before and after), without
 * moving the strategy's revision.
 */
export async function updateFromRequest(ctx: TenantContext, id: string, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = CompetitorPatchSchema.safeParse(groupOff(body));
  if (!parsed.success) return invalid(parsed.error.issues);
  const before = parsed.data.group !== undefined ? await getCompetitor(ctx, id, deps) : null;
  const r = await updateCompetitor(ctx, id, parsed.data, deps);
  if (!r.ok) return fail(r);
  if (before && (before.group ?? null) !== (r.value.group ?? null)) {
    await logStrategyDecisions(ctx, [{ kind: "competitor_grouped", ref: r.value.name, before: before.group ?? null, after: r.value.group ?? null }], deps).catch(() => false);
  }
  return NextResponse.json({ competitor: await detailView(ctx, id, deps) });
}

export async function removeFromRequest(ctx: TenantContext, id: string, deps: ApiDeps = {}): Promise<Response> {
  const r = await removeCompetitor(ctx, id, deps);
  if (!r.ok) return fail(r);
  forgetReviewCount(ctx.tenantId);
  return NextResponse.json({ ok: true });
}

const ActionBody = z.object({ action: z.enum(["advance", "check", "retry", "brand_map"]) });

/**
 * One of a competitor's actions: carry on with setup (`advance`, while the page waits), check now,
 * try again after it needed a person, or put its name on the brand map again.
 */
export async function actionFromRequest(ctx: TenantContext, id: string, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = ActionBody.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  const action = parsed.data.action;
  if (action === "brand_map") {
    const r = await addToBrandMap(ctx, id, deps);
    if (!r.ok) return fail(r);
    return NextResponse.json({ competitor: await detailView(ctx, id, deps), brandMap: r.value.brandMap });
  }
  if (action === "check") {
    if (await (deps.limit ?? isRateLimited)(`competitor:${ctx.tenantId}:${id}`, CHECK_LIMIT, { db: deps.db })) {
      return NextResponse.json({ error: "rate_limited" }, { status: 429 });
    }
    const r = await checkNow(ctx, id, deps);
    if (!r.ok) return fail(r);
  }
  if (action === "retry") {
    const r = await retryCompetitor(ctx, id, deps);
    if (!r.ok) return fail(r);
  }
  const advanced = await advanceCompetitor(ctx, id, (deps.clock ?? Date.now)() + ADVANCE_MS, deps);
  if (!advanced) return NextResponse.json({ error: "not_found" }, { status: 404 });
  forgetReviewCount(ctx.tenantId);
  return NextResponse.json({ competitor: await detailView(ctx, id, deps) });
}

const SeenBody = z.object({ competitorId: z.string().regex(/^cmp_[a-z0-9]{8,40}$/).optional() });

/** Mark what changed as seen: one competitor's, or every competitor's. */
export async function seenFromRequest(ctx: TenantContext, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = SeenBody.safeParse(body ?? {});
  if (!parsed.success) return invalid(parsed.error.issues);
  const marked = await markSeen(ctx, parsed.data.competitorId ?? null, deps);
  forgetReviewCount(ctx.tenantId);
  return NextResponse.json({ ok: true, marked });
}
