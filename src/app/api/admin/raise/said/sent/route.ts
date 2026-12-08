import { NextResponse } from "next/server";
import { saidAdmin } from "@/lib/raise/said/admin";
import { sentRequest } from "@/lib/raise/said/sent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * I sent it (RAISE_REASONS_ENABLED): `{ personId, docId, n }`. Admins only. Stage forward to
 * Contacted from Research, Last touch today and Deck sent, in one write; the version is kept for good.
 */
export async function POST(req: Request) {
  const gate = await saidAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await sentRequest(gate.ctx, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
