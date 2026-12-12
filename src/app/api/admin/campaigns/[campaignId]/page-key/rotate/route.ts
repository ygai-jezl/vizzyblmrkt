import { handleReplacePageKey } from "@/lib/sites/pageKeyAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Replace the key: the launch gets a new one and pages still using the old one stop working. */
export async function POST(req: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  return handleReplacePageKey(req, (await params).campaignId);
}
