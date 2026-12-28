import { handleGetBuiltPage } from "@/lib/sites/built/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Page from your editor for an idea: its draft, versions and what is live (SITES_HOSTING_ENABLED). */
export async function GET(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handleGetBuiltPage(req, (await params).campaignId);
}
