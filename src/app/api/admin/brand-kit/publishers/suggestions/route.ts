import { dismissFromRequest, suggestionsAdmin, suggestionsFromRequest, suggestionsReader } from "@/lib/publishers/suggestApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Brand › Who we watch › Publishers › Suggested (PUBLISHER_SUGGEST_ENABLED): the publishers the brand
 * could watch (members read), and Dismiss (admins): `{ action: "dismiss", site }`.
 */
export async function GET(req: Request) {
  const g = await suggestionsReader(req);
  if (!g.ok) return g.response;
  return suggestionsFromRequest(g.ctx);
}

export async function POST(req: Request) {
  const g = await suggestionsAdmin(req);
  if (!g.ok) return g.response;
  return dismissFromRequest(g.ctx, await req.json().catch(() => null));
}
