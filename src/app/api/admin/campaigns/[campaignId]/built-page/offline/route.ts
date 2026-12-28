import { handleTakeBuiltPageOffline } from "@/lib/sites/built/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Take a page from an editor offline (SITES_HOSTING_ENABLED). */
export async function POST(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handleTakeBuiltPageOffline(req, (await params).campaignId);
}
