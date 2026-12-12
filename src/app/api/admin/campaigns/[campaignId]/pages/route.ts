import { handleConnectPage, handleListPages } from "@/lib/sites/pageAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ campaignId: string }> };

/** The launch's pages that carry its waitlist, with what each shows (Your pages). */
export async function GET(req: Request, { params }: Params) {
  return handleListPages(req, (await params).campaignId);
}

/** Connect a page by its address, checked now. */
export async function POST(req: Request, { params }: Params) {
  return handleConnectPage(req, (await params).campaignId);
}
