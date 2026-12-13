import { NextResponse } from "next/server";
import { lookAdmin, lookMember, saveLook } from "@/lib/looks/admin";
import { lookOriginFrom, lookView } from "@/lib/looks/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Brand › Look (SITES_LOOKS_ENABLED): the brand's look, the six looks in its colour and fonts, and its links. Any member. */
export async function GET(req: Request) {
  const g = await lookMember();
  if (!g.ok) return g.response;
  return NextResponse.json({ look: await lookView(g.ctx, {}, lookOriginFrom(req.headers)) }, { headers: { "cache-control": "no-store" } });
}

/** Pick the brand's look: `{ key }`, one of the six. Admins. A deck look also sets where new decks start. */
export async function PUT(req: Request) {
  const g = await lookAdmin(req);
  if (!g.ok) return g.response;
  return saveLook(g.ctx, await req.json().catch(() => null), {}, lookOriginFrom(req.headers));
}
