import { handleFinishBuiltPage } from "@/lib/sites/built/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Try again where a page's address didn't catch up with its last change (SITES_HOSTING_ENABLED). */
export async function POST(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handleFinishBuiltPage(req, (await params).campaignId);
}
