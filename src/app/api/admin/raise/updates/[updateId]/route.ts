import { deleteFromRequest, getFromRequest, saveFromRequest, updatesAdmin, updatesMember } from "@/lib/raise/updates/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ updateId: string }> };

/** One update with its checks, who it goes to and its From line (RAISE_UPDATES_ENABLED). Any member. */
export async function GET(req: Request, { params }: Ctx) {
  const g = await updatesMember(req);
  if (!g.ok) return g.response;
  return getFromRequest(g.ctx, (await params).updateId);
}

/** Save a draft's words and numbers from the version it was opened at. Any member. */
export async function PUT(req: Request, { params }: Ctx) {
  const g = await updatesMember(req);
  if (!g.ok) return g.response;
  return saveFromRequest(g.ctx, (await params).updateId, await req.json().catch(() => null));
}

/** Delete a draft; a sent update is kept. Admins only. */
export async function DELETE(req: Request, { params }: Ctx) {
  const g = await updatesAdmin(req);
  if (!g.ok) return g.response;
  return deleteFromRequest(g.ctx, (await params).updateId);
}
