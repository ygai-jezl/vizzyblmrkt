import { handleListPageReports } from "@/lib/sites/reporting/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Page reports for the people who run this copy (SITES_PUBLISH_ENABLED): see src/lib/sites/reporting/admin.ts. */
export async function GET(req: Request) {
  return handleListPageReports(req);
}
