import { NextResponse } from "next/server";
import { saidAdmin } from "@/lib/raise/said/admin";
import { saveDraftRequest } from "@/lib/raise/said/kept";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Save the intro an admin is drafting to one investor, as they type (RAISE_INTRO_KEEP_ENABLED):
 * `{ personId, channel, subject, body, privacyLine }`, kept on the person's record. Admins only.
 * Never sends anything.
 */
export async function PUT(req: Request) {
  const gate = await saidAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await saveDraftRequest(gate.ctx, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
