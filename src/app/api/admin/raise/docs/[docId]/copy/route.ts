import { copyFromRequest, raiseAdmin } from "@/lib/raise/docs/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A deck for one fund: a linked copy in the brand's default look (RAISE_REASONS_ENABLED). Admins. */
export async function POST(req: Request, { params }: { params: Promise<{ docId: string }> }) {
  const g = await raiseAdmin(req);
  if (!g.ok) return g.response;
  const { docId } = await params;
  return copyFromRequest(g.ctx, docId, await req.json().catch(() => null));
}
