import { handleGetSitePageVersion } from "@/lib/sites/pages/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One published version of the idea's page, to look at before restoring it (SITES_FULL_EDITOR_ENABLED). */
export async function GET(req: Request, { params }: { params: Promise<{ campaignId: string; number: string }> }) {
  const { campaignId, number } = await params;
  return handleGetSitePageVersion(req, campaignId, number);
}
