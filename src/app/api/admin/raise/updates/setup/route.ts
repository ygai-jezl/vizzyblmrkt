import { setUpFromRequest, updatesAdmin } from "@/lib/raise/updates/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Set up updates (RAISE_UPDATES_ENABLED): the brand's private list and its link only page. Admins only. */
export async function POST(req: Request) {
  const g = await updatesAdmin(req);
  if (!g.ok) return g.response;
  return setUpFromRequest(g.ctx);
}
