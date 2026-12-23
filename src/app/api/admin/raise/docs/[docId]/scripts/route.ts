import { raiseAdmin, scriptFromRequest } from "@/lib/raise/docs/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Write a 1 or 3 minute pitch script from the deck's newest version (RAISE_SCRIPTS_ENABLED). Admins. */
export async function POST(req: Request, { params }: { params: Promise<{ docId: string }> }) {
  const g = await raiseAdmin(req);
  if (!g.ok) return g.response;
  const { docId } = await params;
  return scriptFromRequest(g.ctx, docId, await req.json().catch(() => null));
}
