import { NextResponse } from "next/server";
import { saidAdmin } from "@/lib/raise/said/admin";
import { introRequest } from "@/lib/raise/said/intro";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Draft an intro to one investor (RAISE_REASONS_ENABLED): `{ personId, docId?, channel, privacy }`.
 * Admins only; asks the plan and counts like a deck draft. Never sends anything.
 */
export async function POST(req: Request) {
  const gate = await saidAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await introRequest(gate.ctx, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
