import { handleGetSitePage, handleMakeSitePage } from "@/lib/sites/pages/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ campaignId: string }> };

/** The idea's page with its checks and versions (SITES_PUBLISH_ENABLED). */
export async function GET(req: Request, { params }: Params) {
  return handleGetSitePage(req, (await params).campaignId);
}

/** Make a page from the idea's own words (SITES_EDITOR_ENABLED). */
export async function POST(req: Request, { params }: Params) {
  return handleMakeSitePage(req, (await params).campaignId);
}
