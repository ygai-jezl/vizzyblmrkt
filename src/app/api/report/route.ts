import { handleReport } from "@/lib/sites/reports/public";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Report this page (SITES_PUBLISH_ENABLED): see src/lib/sites/reports/public.ts. */
export async function POST(req: Request) {
  return handleReport(req);
}
