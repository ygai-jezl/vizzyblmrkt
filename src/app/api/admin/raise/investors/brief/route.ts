import { NextResponse } from "next/server";
import { BriefBody, briefAdmin, savedTooMuch } from "@/lib/raise/brief/admin";
import { readBrief, saveBrief } from "@/lib/raise/brief/brief";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
const refused = (status: number, error: string) => NextResponse.json({ error }, { status, headers: noStore });
const failed = (what: string, tenantId: string, err: unknown) => {
  console.error(`[raise-brief] ${what} failed tenant=${tenantId} code=${err instanceof Error ? err.name : "error"}`);
  return refused(500, "failed");
};

/**
 * What the brand is raising (RAISE_BRIEF_ENABLED), admins only: `{ show: true, saved, start, countries }`,
 * where `start` is what YouGrow already knows of the answers while none are saved, or `{ show: false }`
 * for a brand with no investor board.
 */
export async function GET(req: Request) {
  const gate = await briefAdmin(req);
  if (!gate.ok) return gate.response;
  try {
    return NextResponse.json(await readBrief(gate.ctx), { headers: noStore });
  } catch (err) {
    return failed("read", gate.ctx.tenantId, err);
  }
}

/** Save every answer at once, for the whole brand: `{ saved }`. */
export async function PUT(req: Request) {
  const gate = await briefAdmin(req);
  if (!gate.ok) return gate.response;
  const ctx = gate.ctx;
  // Who saved it is kept as a user id, never an address.
  if (!ctx.userId || ctx.userId.includes("@")) return refused(403, "forbidden");
  const body = BriefBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return refused(400, "invalid_input");
  if (await savedTooMuch(ctx)) return refused(429, "slow_down");
  try {
    const saved = await saveBrief(ctx, body.data, ctx.userId);
    return saved ? NextResponse.json({ saved }, { headers: noStore }) : refused(409, "not_set_up");
  } catch (err) {
    return failed("save", ctx.tenantId, err);
  }
}
