import { handleDecidePageReport } from "@/lib/sites/reports/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Take down, dismiss or restore (SITES_PUBLISH_ENABLED): see src/lib/sites/reports/admin.ts. */
export async function POST(req: Request, { params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params;
  return handleDecidePageReport(req, reportId);
}
