import { handleSaveSitePageDraft } from "@/lib/sites/pages/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Save the idea page's draft from the editor (SITES_EDITOR_ENABLED). */
export async function PUT(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handleSaveSitePageDraft(req, (await params).campaignId);
}
