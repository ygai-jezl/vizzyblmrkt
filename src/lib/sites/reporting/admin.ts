import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { originFromHeaders } from "@/lib/http/origin";
import { isLoopsOperator } from "@/lib/loops/operators";
import { platformOrigin } from "@/lib/platform/origin";
import { forTenant, getPageTakedown, getTenantById, listPageReports, type PageReportRecord } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { isSitesPublishEnabled } from "../flags";
import { livePageUrl } from "../built/publish";
import { pageAddress } from "../pages/paths";
import { dismissPageReport, finishTakeDown, mayStillShow, restoreTakenDownPage, takeDownPage, type ReportDeps } from "./service";

/**
 * Page reports for the people who run this copy (SITES_PUBLISH_ENABLED, LOOPS_OPERATOR_EMAILS):
 * the open reports and the pages taken down, across every brand, with Take down, Dismiss and
 * Restore. Not found for anyone else and while the switch is off, so the screen's existence says
 * nothing.
 */

export interface PageReportRow {
  id: string;
  state: PageReportRecord["state"];
  reason: PageReportRecord["reason"];
  details: string;
  createdAt: string;
  decidedAt: string | null;
  brandName: string;
  ideaName: string;
  /** The idea was deleted since: only its take down and this report are left, and its name is its id. */
  ideaGone: boolean;
  /** The idea's address, to look at the page. */
  address: string;
  /** Its page at the brand's own address, when one built in an editor can be seen there. */
  hosted: string | null;
  /** Taken down, and visitors may still see it at that address: Try again is offered. */
  behind: boolean;
}

export interface PageReportLists {
  open: PageReportRow[];
  down: PageReportRow[];
}

/** Whether this person sees page reports: the switch on, and named in LOOPS_OPERATOR_EMAILS with a verified address. */
export function seesPageReports(ctx: Pick<TenantContext, "email" | "emailVerified"> | null): boolean {
  return Boolean(ctx) && isSitesPublishEnabled() && isLoopsOperator(ctx!);
}

/** The open reports and the pages taken down, each with its brand's and idea's names. */
export async function pageReportLists(origin: string, deps: ReportDeps = {}): Promise<PageReportLists> {
  const [open, down] = await Promise.all([listPageReports("open", deps.controlDb), listPageReports("taken_down", deps.controlDb)]);
  const brands = new Map<string, Promise<Tenant | null>>();
  const brandOf = (id: string) => {
    if (!brands.has(id)) brands.set(id, getTenantById(id, deps.controlDb).catch(() => null));
    return brands.get(id)!;
  };
  const row = async (r: PageReportRecord): Promise<PageReportRow> => {
    const brand = await brandOf(r.tenantId);
    const ctx: TenantContext = { tenantId: r.tenantId, region: r.region, source: "system" };
    // null when it was deleted, undefined when it couldn't be read.
    const idea = await forTenant(ctx, deps.db).campaigns.getById(r.campaignId).catch(() => undefined);
    const behind = r.state === "taken_down" && (await mayStillShow(ctx, brand, r.campaignId, deps));
    return {
      id: r.id,
      state: r.state,
      reason: r.reason,
      details: r.details,
      createdAt: r.createdAt,
      decidedAt: r.decidedAt,
      brandName: brand?.tenantName ?? r.tenantId,
      ideaName: idea?.waitlistName ?? r.campaignId,
      ideaGone: idea === null,
      address: pageAddress(origin, r.tenantId, r.campaignId),
      hosted: r.state === "open" || behind ? await livePageUrl(ctx, brand, r.campaignId, deps).catch(() => null) : null,
      behind,
    };
  };
  // One that couldn't follow when its page was put back isn't down any more, whatever it says itself.
  // While that can't be read the row stays, so one failed read never hides the list.
  const still = await Promise.all(down.map((r) => getPageTakedown(r.tenantId, r.campaignId, deps.controlDb).catch(() => true)));
  return { open: await Promise.all(open.map(row)), down: await Promise.all(down.filter((_, i) => still[i]).map(row)) };
}

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

async function gate(req: Request): Promise<{ ok: true; ctx: TenantContext } | { ok: false; response: Response }> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSitesPublishEnabled()) return { ok: false, response: json(404, { error: "not_found" }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (!isLoopsOperator(ctx)) return { ok: false, response: json(404, { error: "not_found" }) };
  return { ok: true, ctx };
}

/** GET: the open reports and the pages taken down. */
export async function handleListPageReports(req: Request, deps: ReportDeps = {}): Promise<Response> {
  const g = await gate(req);
  if (!g.ok) return g.response;
  return json(200, await pageReportLists(platformOrigin() || originFromHeaders(req.headers), deps));
}

const DecideSchema = z.object({ action: z.enum(["take_down", "finish", "dismiss", "restore"]) }).strict();

/**
 * POST: take the report's page down, dismiss the report, or restore a page taken down. `behind` when
 * a hosted page's address didn't follow; `finish` tries that again.
 */
export async function handleDecidePageReport(req: Request, reportId: string, deps: ReportDeps = {}): Promise<Response> {
  const g = await gate(req);
  if (!g.ok) return g.response;
  const body = DecideSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return json(400, { error: "invalid_input" });
  if (!g.ctx.userId) return json(401, { error: "unauthorized" });
  const op = { userId: g.ctx.userId };
  const act = { take_down: takeDownPage, finish: finishTakeDown, dismiss: dismissPageReport, restore: restoreTakenDownPage }[body.data.action];
  const done = await act(op, reportId, deps);
  if (!done.ok) return json(done.status, { error: done.error });
  return json(200, { report: { id: done.value.id, state: done.value.state, behind: "behind" in done.value && done.value.behind === true } });
}

