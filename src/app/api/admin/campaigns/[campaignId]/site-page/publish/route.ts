import { handlePublishSitePage } from "@/lib/sites/pages/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Publish the idea page's draft as its next version (SITES_PUBLISH_ENABLED). */
export async function POST(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handlePublishSitePage(req, (await params).campaignId);
}
