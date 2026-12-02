import { listFromRequest, publishersAdmin, publishersReader, watchFromRequest } from "@/lib/publishers/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Brand › Who we watch › Publishers: the publishers a brand watches (members read; `?light=1` reads
 * no day, for the tab's look while one finds its feed), and Watch (admins).
 */
export async function GET(req: Request) {
  const g = await publishersReader(req);
  if (!g.ok) return g.response;
  return listFromRequest(g.ctx, {}, { light: new URL(req.url).searchParams.get("light") === "1" });
}

export async function POST(req: Request) {
  const g = await publishersAdmin(req);
  if (!g.ok) return g.response;
  return watchFromRequest(g.ctx, await req.json().catch(() => null));
}
