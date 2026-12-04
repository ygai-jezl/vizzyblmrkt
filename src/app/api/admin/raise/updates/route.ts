import { draftFromRequest, overviewFromRequest, updatesMember } from "@/lib/raise/updates/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

/** Content › Raise kit › Updates (RAISE_UPDATES_ENABLED): the list's link and counts, and every update. Any member. */
export async function GET(req: Request) {
  const g = await updatesMember(req);
  if (!g.ok) return g.response;
  return overviewFromRequest(g.ctx);
}

/** Draft this month's update: numbers filled now, words by Vizzy with the Raise kit in the plan. Any member. */
export async function POST(req: Request) {
  const g = await updatesMember(req);
  if (!g.ok) return g.response;
  return draftFromRequest(g.ctx, await req.json().catch(() => null));
}
