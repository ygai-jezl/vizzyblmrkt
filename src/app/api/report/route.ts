import { handleReport } from "@/lib/sites/reporting/public";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Report this page (SITES_PUBLISH_ENABLED): see src/lib/sites/reporting/public.ts. */
export async function POST(req: Request) {
  return handleReport(req);
}
