import { listFromRequest, publishersAdmin, publishersReader, watchFromRequest } from "@/lib/publishers/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Brand › Who we watch › Publishers: the publishers a brand watches (members read), and Watch (admins). */
export async function GET(req: Request) {
  const g = await publishersReader(req);
  if (!g.ok) return g.response;
  return listFromRequest(g.ctx);
}

export async function POST(req: Request) {
  const g = await publishersAdmin(req);
  if (!g.ok) return g.response;
  return watchFromRequest(g.ctx, await req.json().catch(() => null));
}
