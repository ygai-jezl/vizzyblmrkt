import { listPageReports } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ReviewItem } from "@/lib/review/summary";
import { PAGE_REPORT_WORDS } from "../words";
import { seesPageReports } from "./admin";

/** The Review row for the people who run this copy: how many page reports wait, across every brand. */
export async function pageReportReviewItems(ctx: TenantContext, deps: { db?: FirestoreLike } = {}): Promise<ReviewItem[]> {
  if (!seesPageReports(ctx)) return [];
  const { reports: open, more } = await listPageReports("open", deps.db);
  if (!open.length) return [];
  const many = more ? PAGE_REPORT_WORDS.reviewMore : PAGE_REPORT_WORDS.reviewMany;
  return [
    {
      id: "page_reports",
      kind: "page_report",
      title: open.length === 1 ? PAGE_REPORT_WORDS.reviewOne : many.replace("{n}", open.length.toLocaleString("en")),
      detail: PAGE_REPORT_WORDS.reviewDetail,
      href: "/admin/account/page-reports",
      action: "Open",
    },
  ];
}
