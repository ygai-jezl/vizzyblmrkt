import { handlePublishBuiltPage } from "@/lib/sites/built/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Publish the draft of a page from an editor as its next version (SITES_HOSTING_ENABLED). */
export async function POST(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handlePublishBuiltPage(req, (await params).campaignId);
}
