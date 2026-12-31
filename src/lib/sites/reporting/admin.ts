import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { originFromHeaders } from "@/lib/http/origin";
import { isLoopsOperator } from "@/lib/loops/operators";
import { platformOrigin } from "@/lib/platform/origin";
import { forTenant, getPageTakedown, getTenantById, listPageReports, PAGE_REPORTS_LISTED, type PageReportRecord } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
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
  /** Whether each list goes on past what was read. */
  more: { open: boolean; down: boolean };
  /** How many of each were read at most, and how many to ask for to see older ones: null at the end. */
  upTo: number;
  next: number | null;
}

/** The most reports either list goes down to, PAGE_REPORTS_LISTED more at a time. */
export const pageReportsMost = () => 10 * PAGE_REPORTS_LISTED;

/** Whether this person sees page reports: the switch on, and named in LOOPS_OPERATOR_EMAILS with a verified address. */
export function seesPageReports(ctx: Pick<TenantContext, "email" | "emailVerified"> | null): boolean {
  return Boolean(ctx) && isSitesPublishEnabled() && isLoopsOperator(ctx!);
}

/**
 * The open reports and the pages taken down, each with its brand's and idea's names: the newest
 * `upTo` of each. All of a page's reports follow when it is taken down, so a few pages with many
 * reports can fill a list, and another page may only be reached further down.
 */
export async function pageReportLists(origin: string, deps: ReportDeps = {}, upTo = PAGE_REPORTS_LISTED): Promise<PageReportLists> {
  const [{ reports: open, more: moreOpen }, { reports: down, more: moreDown }] = await Promise.all([
    listPageReports("open", deps.controlDb, upTo),
    listPageReports("taken_down", deps.controlDb, upTo),
  ]);
  // A page can have hundreds of reports: what is read about it, and about its brand, is read once.
  const known = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, read: () => Promise<T>): Promise<T> => {
    if (!known.has(key)) known.set(key, read());
    return known.get(key) as Promise<T>;
  };
  const pageOf = (r: PageReportRecord) => `${r.tenantId} ${r.campaignId}`;
  const row = async (r: PageReportRecord): Promise<PageReportRow> => {
    const page = pageOf(r);
    const brand = await once(`brand ${r.tenantId}`, () => getTenantById(r.tenantId, deps.controlDb).catch(() => null));
    const ctx: TenantContext = { tenantId: r.tenantId, region: r.region, source: "system" };
    // null when it was deleted, undefined when it couldn't be read.
    const idea = await once(`idea ${page}`, () => forTenant(ctx, deps.db).campaigns.getById(r.campaignId).catch(() => undefined));
    const behind = r.state === "taken_down" && (await once(`behind ${page}`, () => mayStillShow(ctx, brand, r.campaignId, deps)));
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
      hosted: r.state === "open" || behind ? await once(`hosted ${page}`, () => livePageUrl(ctx, brand, r.campaignId, deps).catch(() => null)) : null,
      behind,
    };
  };
  // One that couldn't follow when its page was put back isn't down any more, whatever it says itself.
  // While that can't be read the row stays, so one failed read never hides the list.
  const still = await Promise.all(down.map((r) => once(`takedown ${pageOf(r)}`, () => getPageTakedown(r.tenantId, r.campaignId, deps.controlDb).catch(() => true))));
  return {
    open: await Promise.all(open.map(row)),
    down: await Promise.all(down.filter((_, i) => still[i]).map(row)),
    more: { open: moreOpen, down: moreDown },
    upTo,
    next: upTo < pageReportsMost() ? Math.min(upTo + PAGE_REPORTS_LISTED, pageReportsMost()) : null,
  };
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

/** GET: the open reports and the pages taken down. `?upTo=600` reads further down than the newest 300. */
export async function handleListPageReports(req: Request, deps: ReportDeps = {}): Promise<Response> {
  const g = await gate(req);
  if (!g.ok) return g.response;
  const upTo = z.coerce.number().int().min(PAGE_REPORTS_LISTED).max(pageReportsMost()).safeParse(new URL(req.url).searchParams.get("upTo") ?? PAGE_REPORTS_LISTED);
  if (!upTo.success) return json(400, { error: "invalid_input" });
  return json(200, await pageReportLists(platformOrigin() || originFromHeaders(req.headers), deps, upTo.data));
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

