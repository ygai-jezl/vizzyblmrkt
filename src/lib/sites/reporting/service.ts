import { z } from "zod";
import {
  addPageReport,
  clearPreview,
  clearPreviewsOf,
  decidePageReport,
  deletePageReportsFor,
  forTenant,
  getPageReport,
  getPageTakedown,
  listPageReportsFor,
  livePageStoreOf,
  movePageReportsFor,
  previewsOf,
  rebuildAddress,
  type LiveDeps,
  type PageReportDecision,
  type PageReportRecord,
} from "@/lib/tenant";
// From the store itself, not the barrel: the schema reads it as this module loads, and route tests mock "@/lib/tenant".
import { PAGE_REPORT_REASONS } from "@/lib/tenant/pageReports";
import type { TenantContext } from "@/lib/tenant/types";
import { siteAddressOf } from "@/lib/types/siteAddress";
import { cleanText } from "../blocks/schema";
import type { ServiceResult } from "../pages/service";
import { forgetTakedown, isTakenDown } from "./takedowns";

/**
 * Report this page and what the people who run the copy do with a report (SITES_PUBLISH_ENABLED):
 * send one, take the page down, dismiss, restore. A report keeps no name, address or IP; its words
 * are plain text, cut to 1,000 characters.
 */

export const REPORT_DETAILS_MAX = 1_000;

/** The report form's body. Longer words are cut, not refused, so a visitor never loses what they typed. */
export const ReportInputSchema = z
  .object({
    idea: z.string().min(1).max(200),
    reason: z.enum(PAGE_REPORT_REASONS),
    details: z.string().max(10_000).optional(),
    recaptchaToken: z.string().max(4_000).optional(),
  })
  .strict();

export interface ReportDeps extends LiveDeps {
  nowMs?: number;
}

/**
 * Open reports one page keeps at most. Past it the page is already in front of the people who run
 * the copy, so a further report is thanked and not kept: a flood can't fill their list.
 */
export const OPEN_REPORTS_PER_PAGE = 20;

/**
 * A visitor's report on an idea's page. Not found for a link only list or no idea; 410 while taken
 * down. `id` is null when the page already has OPEN_REPORTS_PER_PAGE open reports.
 */
export async function sendPageReport(
  ctx: TenantContext,
  campaignId: string,
  input: { reason: PageReportRecord["reason"]; details?: string },
  deps: ReportDeps = {},
): Promise<ServiceResult<{ id: string | null }>> {
  const campaign = await forTenant(ctx, deps.db).campaigns.getById(campaignId);
  if (!campaign || campaign.linkOnly) return { ok: false, status: 404, error: "unknown_page" };
  if (await isTakenDown(ctx.tenantId, campaignId, { db: deps.controlDb, nowMs: deps.nowMs })) return { ok: false, status: 410, error: "page_taken_down" };
  if ((await listPageReportsFor(ctx.tenantId, campaignId, deps.controlDb, "open")).length >= OPEN_REPORTS_PER_PAGE) return { ok: true, value: { id: null } };
  const details = cleanText(input.details ?? "").slice(0, REPORT_DETAILS_MAX).trim();
  const row = await addPageReport(
    { tenantId: ctx.tenantId, region: ctx.region, campaignId, reason: input.reason, details, createdAt: new Date(deps.nowMs ?? Date.now()).toISOString() },
    deps.controlDb,
  );
  return { ok: true, value: { id: row.id } };
}

/** Who decided: the signed in person who runs the copy. */
export interface Operator {
  userId: string;
}

/** The report as it was decided. `behind`: the page's own address hasn't followed, so visitors may still see it as it was. */
export type Decided = PageReportRecord & { behind: boolean };

/**
 * Bring a page built in an editor in step with a take down or a restore (Work task 28): its brand's
 * address is built from the records again, and a take down closes its previews. Asked whatever the
 * switches say now, since a page published before one went off is still out there. False when it
 * couldn't be done: the operator is told, and Try again or the daily pass finishes it.
 */
async function followAtAddress(report: PageReportRecord, down: boolean, deps: ReportDeps): Promise<boolean> {
  const who = { tenantId: report.tenantId, region: report.region };
  try {
    const page = await forTenant({ ...who, source: "system" }, deps.db).builtPages.getById(report.campaignId);
    if (page?.live || page?.preview) await rebuildAddress(who, deps);
    if (down && page?.preview) await clearPreview(who, page.id, page.preview.id, deps);
    // And any the record doesn't name, as when a newer one took its place and it couldn't be closed.
    if (down) await clearPreviewsOf(who, report.campaignId, deps);
    return true;
  } catch (err) {
    console.error(JSON.stringify({ severity: "ERROR", message: "[live_pages] an address didn't follow a take down or a restore", ...who, campaignId: report.campaignId, down, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return false;
  }
}

/**
 * Whether a page taken down may still be out there: its brand's address still lists it, or a
 * preview of it is still open. Read from what the pages server reads, so it's true after a reload too.
 * True when that can't be read: the operator is told, never left to think it's gone.
 */
export async function mayStillShow(who: Pick<TenantContext, "tenantId" | "region">, brand: { siteAddress?: unknown } | null, campaignId: string, deps: ReportDeps = {}): Promise<boolean> {
  try {
    const page = await forTenant({ ...who, source: "system" }, deps.db).builtPages.getById(campaignId);
    const nowMs = deps.nowMs ?? Date.now();
    if ((await previewsOf(who, campaignId, deps)).some((p) => !(Date.parse(p.expiresAt) <= nowMs))) return true;
    if (!page?.live) return false;
    if (!brand) return true;
    const store = livePageStoreOf(deps);
    const address = siteAddressOf(brand);
    // The names it had before too: one that hasn't heard of the new name yet still shows its pages.
    for (const name of address ? [address.name, ...address.old] : []) if (Object.hasOwn((await store.readHost(name)).host?.pages ?? {}, campaignId)) return true;
    return false;
  } catch {
    return true;
  }
}

/**
 * Take an idea's page down for an open report: its address says the page isn't available and its
 * sign-ups are refused. A page built in an editor leaves its brand's address and its preview closes.
 * Every open report on that page is decided with it. A page that is down already stays down, and
 * this report joins the ones it can be restored from. 409 when someone put it back meanwhile.
 */
export async function takeDownPage(op: Operator, reportId: string, deps: ReportDeps = {}): Promise<ServiceResult<Decided>> {
  const report = await getPageReport(reportId, deps.controlDb);
  if (!report) return { ok: false, status: 404, error: "not_found" };
  const change = decision(op, "open", "taken_down", deps);
  if (report.state !== change.from || !(await decidePageReport(report, change, deps.controlDb))) return { ok: false, status: 409, error: "not_open" };
  forgetTakedown(report.tenantId, report.campaignId);
  const behind = !(await followAtAddress(report, true, deps));
  await othersFollow(report, change, deps);
  if (!(await stillDown(report, deps))) return { ok: false, status: 409, error: "not_taken_down" };
  return { ok: true, value: { ...report, ...decided(change), behind } };
}

const decision = <S extends PageReportDecision["state"]>(op: Operator, from: PageReportDecision["from"], state: S, deps: ReportDeps) => ({ from, state, decidedAt: new Date(deps.nowMs ?? Date.now()).toISOString(), decidedBy: op.userId });
const decided = ({ state, decidedAt, decidedBy }: PageReportDecision) => ({ state, decidedAt, decidedBy });

/** Whether nobody put the page back since. While that can't be read, what was just written stands. */
const stillDown = async (report: PageReportRecord, deps: ReportDeps) => Boolean(await getPageTakedown(report.tenantId, report.campaignId, deps.controlDb).catch(() => true));

/** The page's other reports go the same way. One that couldn't stays in the list it is in, where it can be decided on its own. */
async function othersFollow(report: PageReportRecord, change: PageReportDecision, deps: ReportDeps): Promise<void> {
  await movePageReportsFor(report.tenantId, report.campaignId, change, deps.controlDb).catch((err: unknown) =>
    console.warn(JSON.stringify({ severity: "WARNING", message: "[page_reports] a page's other reports didn't follow", tenantId: report.tenantId, campaignId: report.campaignId, state: change.state, error: err instanceof Error ? err.message.slice(0, 200) : "error" })),
  );
}

/** Nothing to do about an open report. */
export async function dismissPageReport(op: Operator, reportId: string, deps: ReportDeps = {}): Promise<ServiceResult<PageReportRecord>> {
  const report = await getPageReport(reportId, deps.controlDb);
  if (!report) return { ok: false, status: 404, error: "not_found" };
  const change = decision(op, "open", "dismissed", deps);
  if (report.state !== change.from || !(await decidePageReport(report, change, deps.controlDb))) return { ok: false, status: 409, error: "not_open" };
  return { ok: true, value: { ...report, ...decided(change) } };
}

/**
 * Try again for a page taken down whose address didn't follow: a second take down does nothing else,
 * and says whether the address follows now.
 */
export async function finishTakeDown(_op: Operator, reportId: string, deps: ReportDeps = {}): Promise<ServiceResult<Decided>> {
  const report = await getPageReport(reportId, deps.controlDb);
  if (!report) return { ok: false, status: 404, error: "not_found" };
  if (report.state !== "taken_down") return { ok: false, status: 409, error: "not_taken_down" };
  const behind = !(await followAtAddress(report, true, deps));
  if (!(await stillDown(report, deps))) return { ok: false, status: 409, error: "not_taken_down" };
  return { ok: true, value: { ...report, behind } };
}

/**
 * Put a taken down page back: the take down is lifted and the reports it came from say restored. A
 * page built in an editor is back at its address as it was, unless its brand took it offline since.
 * When the idea is gone, its report stayed only for this (deleteLaunch), so now it goes too.
 */
export async function restoreTakenDownPage(op: Operator, reportId: string, deps: ReportDeps = {}): Promise<ServiceResult<Decided>> {
  const report = await getPageReport(reportId, deps.controlDb);
  if (!report) return { ok: false, status: 404, error: "not_found" };
  const change = decision(op, "taken_down", "restored", deps);
  if (report.state !== change.from || !(await decidePageReport(report, change, deps.controlDb))) return { ok: false, status: 409, error: "not_taken_down" };
  forgetTakedown(report.tenantId, report.campaignId);
  await othersFollow(report, change, deps);
  const behind = !(await followAtAddress(report, false, deps));
  await clearIfIdeaGone(report, deps);
  return { ok: true, value: { ...report, ...decided(change), behind } };
}

/** The page is back by now, so what can't be read or cleared is only said in the log. */
async function clearIfIdeaGone({ tenantId, region, campaignId }: PageReportRecord, deps: ReportDeps): Promise<void> {
  try {
    const idea = await forTenant({ tenantId, region, source: "system" }, deps.db).campaigns.getById(campaignId);
    if (!idea) await deletePageReportsFor(tenantId, campaignId, deps.controlDb);
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[page_reports] a deleted idea's report may be left behind", tenantId, campaignId, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
}
