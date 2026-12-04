import { refreshFromRequest, updatesMember } from "@/lib/raise/updates/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Refresh numbers: each number YouGrow fills, as of now (RAISE_UPDATES_ENABLED). Any member. */
export async function POST(req: Request, { params }: { params: Promise<{ updateId: string }> }) {
  const g = await updatesMember(req);
  if (!g.ok) return g.response;
  return refreshFromRequest(g.ctx, (await params).updateId, await req.json().catch(() => null));
}
