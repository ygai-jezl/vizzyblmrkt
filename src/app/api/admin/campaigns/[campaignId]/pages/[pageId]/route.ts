import { handleCheckPage, handleRemovePage } from "@/lib/sites/pageAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ campaignId: string; pageId: string }> };

/** Check a page again. */
export async function POST(req: Request, { params }: Params) {
  const p = await params;
  return handleCheckPage(req, p.campaignId, p.pageId);
}

/** Take a page off the list. */
export async function DELETE(req: Request, { params }: Params) {
  const p = await params;
  return handleRemovePage(req, p.campaignId, p.pageId);
}
