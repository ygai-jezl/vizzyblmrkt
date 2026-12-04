import { sendFromRequest, updatesAdmin } from "@/lib/raise/updates/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Send: checked, frozen and queued for each person who confirmed (RAISE_UPDATES_ENABLED). Admins only. */
export async function POST(req: Request, { params }: { params: Promise<{ updateId: string }> }) {
  const g = await updatesAdmin(req);
  if (!g.ok) return g.response;
  return sendFromRequest(g.ctx, (await params).updateId, await req.json().catch(() => null));
}
