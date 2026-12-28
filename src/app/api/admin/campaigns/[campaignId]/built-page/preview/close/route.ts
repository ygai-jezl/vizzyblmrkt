import { handleClosePreview } from "@/lib/sites/built/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Close the preview of a page from an editor (SITES_HOSTING_ENABLED). */
export async function POST(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handleClosePreview(req, (await params).campaignId);
}
