import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import type { AdminGate } from "@/lib/connect/admin";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isRateLimited } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import { forgetReviewCount } from "@/lib/review/summary";
import { PublisherPatchSchema, WatchPublisherSchema } from "@/lib/types/publisher";
import { isPublisherArticlesEnabled, isPublishersEnabled } from "./flags";
import { publisherArticlesOn, publisherDetail, publisherReadsMonth, publisherStatuses, publisherSummaries, type ReadDeps } from "./read";
import { advancePublisher, type StepDeps } from "./steps";
import { checkPublisherNow, publishersWatchedLimit, removePublisher, retryPublisher, updatePublisher, watchPublisher, type Result } from "./store";

/**
 * The APIs behind Brand › Who we watch › Publishers: origin, switch, sign-in, admin (to change
 * anything) and the brand's access to the feature, in that order, as Competitors' are. Members
 * read; admins watch, change, check and stop watching. Nothing here reads or writes a competitor.
 */

async function gate(req: Request, admin: boolean): Promise<AdminGate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isPublishersEnabled()) return { ok: false, response: NextResponse.json({ error: "publishers_disabled" }, { status: 503 }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  if (admin && ctx.role !== "admin") return { ok: false, response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  if (!(await brandCanUse(ctx, "publishers"))) return { ok: false, response: NextResponse.json({ error: "not_included" }, { status: 403 }) };
  return { ok: true, ctx };
}

export const publishersAdmin = (req: Request) => gate(req, true);
export const publishersReader = (req: Request) => gate(req, false);

/** Watch: five new publishers an hour per brand. */
export const WATCH_LIMIT = { prefix: "publishers_watch", burstLimit: 3, hourlyLimit: 5 };
/** Check now and Try again: three an hour per publisher (each reads their feed again). */
export const CHECK_LIMIT = { prefix: "publishers_check", burstLimit: 2, hourlyLimit: 3 };
/** A new address or Resume: three an hour per publisher too (each finds or reads its feed again). */
export const CHANGE_LIMIT = { prefix: "publishers_change", burstLimit: 2, hourlyLimit: 3 };
/** Work done in one request while a person waits. */
const ADVANCE_MS = 20_000;

export type ApiDeps = StepDeps & ReadDeps & { limit?: typeof isRateLimited };

const noStore = { "cache-control": "no-store" };

function fail(r: Extract<Result<unknown>, { ok: false }>): Response {
  return NextResponse.json({ error: r.error, ...(r.id ? { id: r.id } : {}), ...(r.limit !== undefined ? { limit: r.limit, from: r.from } : {}) }, { status: r.status });
}

function invalid(issues: { path: PropertyKey[]; message: string }[]): Response {
  return NextResponse.json(
    { error: "invalid_input", issues: issues.slice(0, 5).map((i) => `${i.path.map(String).join(".") || "input"}: ${i.message}`) },
    { status: 400 },
  );
}

/**
 * The list, with this month's numbers (day counters only) and how many the brand may watch. `light`
 * (the tab's look while one finds its feed) reads the publishers alone, no day at all. With
 * publisher reads on (PUBLISHER_ARTICLES_ENABLED), each publisher's articles read this month and
 * the brand's reads this month against its plan's (`reads`).
 */
export async function listFromRequest(ctx: TenantContext, deps: ApiDeps = {}, opts: { light?: boolean } = {}): Promise<Response> {
  if (opts.light) return NextResponse.json({ publishers: await publisherStatuses(ctx, deps), light: true }, { headers: noStore });
  const articles = isPublisherArticlesEnabled() && (await publisherArticlesOn(ctx, deps));
  const [publishers, watchLimit, reads] = await Promise.all([
    articles ? publisherSummaries(ctx, deps, { articles }) : publisherSummaries(ctx, deps),
    publishersWatchedLimit(ctx, deps),
    articles ? publisherReadsMonth(ctx, deps) : Promise.resolve(null),
  ]);
  return NextResponse.json({ publishers, watchLimit, ...(reads ? { reads } : {}) }, { headers: noStore });
}

export async function detailFromRequest(ctx: TenantContext, id: string, deps: ApiDeps = {}): Promise<Response> {
  const publisher = await publisherDetail(ctx, id, deps);
  return publisher ? NextResponse.json({ publisher }, { headers: noStore }) : NextResponse.json({ error: "not_found" }, { status: 404 });
}

/** Watch: start watching, then find its feed and read it while the person waits. */
export async function watchFromRequest(ctx: TenantContext, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = WatchPublisherSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  if (await (deps.limit ?? isRateLimited)(`tenant:${ctx.tenantId}`, WATCH_LIMIT, { db: deps.db })) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const r = await watchPublisher(ctx, parsed.data, deps);
  if (!r.ok) return fail(r);
  await advancePublisher(ctx, r.value.id, (deps.clock ?? Date.now)() + ADVANCE_MS, deps);
  forgetReviewCount(ctx.tenantId);
  return detailAfter(ctx, r.value.id, deps, 201);
}

/** The publisher's page after a change, or 404 not_found when it was stopped part way. */
async function detailAfter(ctx: TenantContext, id: string, deps: ApiDeps, status = 200): Promise<Response> {
  const publisher = await publisherDetail(ctx, id, deps);
  return publisher ? NextResponse.json({ publisher }, { status }) : NextResponse.json({ error: "not_found" }, { status: 404 });
}

/** Rename it, give it a new address (its feed is found again), or pause and resume. */
export async function updateFromRequest(ctx: TenantContext, id: string, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = PublisherPatchSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  // A new address or Resume reads their site again while the person waits: rate limited per publisher.
  const rereads = parsed.data.address !== undefined || parsed.data.paused === false;
  if (rereads && (await (deps.limit ?? isRateLimited)(`publisher:${ctx.tenantId}:${id}`, CHANGE_LIMIT, { db: deps.db }))) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const r = await updatePublisher(ctx, id, parsed.data, deps);
  if (!r.ok) return fail(r);
  if (rereads && !(await advancePublisher(ctx, id, (deps.clock ?? Date.now)() + ADVANCE_MS, deps))) return NextResponse.json({ error: "not_found" }, { status: 404 });
  forgetReviewCount(ctx.tenantId);
  return detailAfter(ctx, id, deps);
}

const ActionBody = z.object({ action: z.enum(["check", "retry"]) });

/** Check now, or try again after it needed a person: rate limited per publisher, then run while the person waits. */
export async function actionFromRequest(ctx: TenantContext, id: string, body: unknown, deps: ApiDeps = {}): Promise<Response> {
  const parsed = ActionBody.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues);
  if (await (deps.limit ?? isRateLimited)(`publisher:${ctx.tenantId}:${id}`, CHECK_LIMIT, { db: deps.db })) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const r = parsed.data.action === "check" ? await checkPublisherNow(ctx, id, deps) : await retryPublisher(ctx, id, deps);
  if (!r.ok) return fail(r);
  const advanced = await advancePublisher(ctx, id, (deps.clock ?? Date.now)() + ADVANCE_MS, deps);
  forgetReviewCount(ctx.tenantId);
  // Stopped part way (someone stopped watching it meanwhile): as Competitors answer.
  if (!advanced) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return detailAfter(ctx, id, deps);
}

/** Stop watching. */
export async function removeFromRequest(ctx: TenantContext, id: string, deps: ApiDeps = {}): Promise<Response> {
  const r = await removePublisher(ctx, id, deps);
  if (!r.ok) return fail(r);
  forgetReviewCount(ctx.tenantId);
  return NextResponse.json({ ok: true });
}
