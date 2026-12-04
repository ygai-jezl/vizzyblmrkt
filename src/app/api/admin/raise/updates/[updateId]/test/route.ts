import { testFromRequest, updatesAdmin } from "@/lib/raise/updates/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Send me a test: the draft as it is, to the signed-in admin only (RAISE_UPDATES_ENABLED). */
export async function POST(req: Request, { params }: { params: Promise<{ updateId: string }> }) {
  const g = await updatesAdmin(req);
  if (!g.ok) return g.response;
  return testFromRequest(g.ctx, (await params).updateId);
}
