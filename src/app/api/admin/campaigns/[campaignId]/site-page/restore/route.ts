import { handleRestoreSitePage } from "@/lib/sites/pages/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Make an earlier version of the idea's page live again (SITES_PUBLISH_ENABLED). */
export async function POST(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handleRestoreSitePage(req, (await params).campaignId);
}
