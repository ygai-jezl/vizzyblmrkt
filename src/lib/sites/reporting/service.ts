import { z } from "zod";
import {
  addPageReport,
  forTenant,
  getPageReport,
  listPageReportsFor,
  liftPageTakedown,
  movePageReportsFor,
  putPageTakedown,
  setPageReportState,
  type PageReportRecord,
} from "@/lib/tenant";
// From the store itself, not the barrel: the schema reads it as this module loads, and route tests mock "@/lib/tenant".
import { PAGE_REPORT_REASONS } from "@/lib/tenant/pageReports";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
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

export interface ReportDeps {
  /** The brand's regional database (tests). */
  db?: FirestoreLike;
  /** The control plane database (tests). */
  controlDb?: FirestoreLike;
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

/**
 * Take an idea's page down for an open report: its address says the page isn't available and its
 * sign-ups are refused. Every open report on that page is decided with it. 409 when it is already down.
 */
export async function takeDownPage(op: Operator, reportId: string, deps: ReportDeps = {}): Promise<ServiceResult<PageReportRecord>> {
  const report = await getPageReport(reportId, deps.controlDb);
  if (!report) return { ok: false, status: 404, error: "not_found" };
  if (report.state !== "open") return { ok: false, status: 409, error: "not_open" };
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const put = await putPageTakedown({ tenantId: report.tenantId, campaignId: report.campaignId, reason: report.reason, reportId: report.id, takenDownAt: at, takenDownBy: op.userId }, deps.controlDb);
  forgetTakedown(report.tenantId, report.campaignId);
  if (!put) return { ok: false, status: 409, error: "already_taken_down" };
  await movePageReportsFor(report.tenantId, report.campaignId, { from: "open", state: "taken_down", decidedAt: at, decidedBy: op.userId }, deps.controlDb);
  return { ok: true, value: { ...report, state: "taken_down", decidedAt: at, decidedBy: op.userId } };
}

/** Nothing to do about an open report. */
export async function dismissPageReport(op: Operator, reportId: string, deps: ReportDeps = {}): Promise<ServiceResult<PageReportRecord>> {
  const report = await getPageReport(reportId, deps.controlDb);
  if (!report) return { ok: false, status: 404, error: "not_found" };
  if (report.state !== "open") return { ok: false, status: 409, error: "not_open" };
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  await setPageReportState(report.id, { state: "dismissed", decidedAt: at, decidedBy: op.userId }, deps.controlDb);
  return { ok: true, value: { ...report, state: "dismissed", decidedAt: at, decidedBy: op.userId } };
}

/** Put a taken down page back: the take down is lifted and the reports it came from say restored. */
export async function restoreTakenDownPage(op: Operator, reportId: string, deps: ReportDeps = {}): Promise<ServiceResult<PageReportRecord>> {
  const report = await getPageReport(reportId, deps.controlDb);
  if (!report) return { ok: false, status: 404, error: "not_found" };
  if (report.state !== "taken_down") return { ok: false, status: 409, error: "not_taken_down" };
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  await liftPageTakedown(report.tenantId, report.campaignId, deps.controlDb);
  forgetTakedown(report.tenantId, report.campaignId);
  await movePageReportsFor(report.tenantId, report.campaignId, { from: "taken_down", state: "restored", decidedAt: at, decidedBy: op.userId }, deps.controlDb);
  return { ok: true, value: { ...report, state: "restored", decidedAt: at, decidedBy: op.userId } };
}
