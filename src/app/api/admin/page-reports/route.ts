import { handleListPageReports } from "@/lib/sites/reports/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Page reports for the people who run this copy (SITES_PUBLISH_ENABLED): see src/lib/sites/reports/admin.ts. */
export async function GET(req: Request) {
  return handleListPageReports(req);
}
