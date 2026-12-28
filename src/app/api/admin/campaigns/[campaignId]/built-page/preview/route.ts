import { handleOpenPreview } from "@/lib/sites/built/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Open a day's preview of the draft of a page from an editor (SITES_HOSTING_ENABLED). */
export async function POST(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handleOpenPreview(req, (await params).campaignId);
}
