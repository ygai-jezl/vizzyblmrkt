import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { pageReportLists, seesPageReports } from "@/lib/sites/reporting/admin";
import { PageReportsView } from "@/components/admin/sites/PageReportsView";

export const dynamic = "force-dynamic";

/**
 * Settings › Page reports (SITES_PUBLISH_ENABLED): what visitors sent with Report this page, across
 * every brand in this copy, and the pages taken down. Only the people LOOPS_OPERATOR_EMAILS names
 * see it, with a verified address; for anyone else, or with the switch off, it is not found and its
 * tab isn't there.
 */
export default async function PageReportsPage() {
  const ctx = await requireAdminContext();
  if (!seesPageReports(ctx)) notFound();
  const lists = await pageReportLists(platformOrigin() || originFromHeaders(await headers()));
  return <PageReportsView initial={lists} />;
}
