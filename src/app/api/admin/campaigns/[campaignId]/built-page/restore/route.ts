import { handleRestoreBuiltPage } from "@/lib/sites/built/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Make an earlier version of a page from an editor live again (SITES_HOSTING_ENABLED). */
export async function POST(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handleRestoreBuiltPage(req, (await params).campaignId);
}
