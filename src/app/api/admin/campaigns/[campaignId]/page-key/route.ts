import { handleGetPageKey, handleMakePageKey } from "@/lib/sites/pageKeyAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ campaignId: string }> };

/** The launch's page key, the verified domains it works on, and the script to load. */
export async function GET(req: Request, { params }: Params) {
  return handleGetPageKey(req, (await params).campaignId);
}

/** Make a page key. */
export async function POST(req: Request, { params }: Params) {
  return handleMakePageKey(req, (await params).campaignId);
}
