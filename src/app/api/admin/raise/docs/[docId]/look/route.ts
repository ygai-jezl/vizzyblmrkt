import { lookFromRequest, raiseAdmin } from "@/lib/raise/docs/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Change a deck's look, as a new version, and maybe the brand's default (RAISE_REASONS_ENABLED). Admins. */
export async function POST(req: Request, { params }: { params: Promise<{ docId: string }> }) {
  const g = await raiseAdmin(req);
  if (!g.ok) return g.response;
  const { docId } = await params;
  return lookFromRequest(g.ctx, docId, await req.json().catch(() => null));
}
