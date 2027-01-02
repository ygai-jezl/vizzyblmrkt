import { NextResponse } from "next/server";
import { addedTooMany, atFirmAdmin, foundFirmsAdmin } from "@/lib/raise/find/admin";
import { addAtFirm, AtFirmBody, readFoundFirms } from "@/lib/raise/find/foundFirms";
import { FIND_MESSAGES } from "@/lib/raise/find/words";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
const failed = (what: string, tenantId: string, err: unknown) => {
  console.error(`[raise-find] ${what} failed tenant=${tenantId} code=${err instanceof Error ? err.name : "error"}`);
  return NextResponse.json({ error: "failed" }, { status: 500, headers: noStore });
};

/**
 * The firms an admin added from a tool's search that have nobody on the board yet, admins only:
 * `{ show: true, firms, total, added, stage }`, or `{ show: false }` for a brand with no investor board.
 */
export async function GET(req: Request) {
  const gate = await foundFirmsAdmin(req);
  if (!gate.ok) return gate.response;
  try {
    return NextResponse.json(await readFoundFirms(gate.ctx), { headers: noStore });
  } catch (err) {
    return failed("found firms", gate.ctx.tenantId, err);
  }
}

/**
 * A person at one of those firms, or at an investor on the brand's own lists (RAISE_BRIEF_ENABLED):
 * `{ companyId, firstName, lastName?, reach }` for someone new (201),
 * or `{ companyId, personId }` for someone already in People (200). Added by hand, never with
 * consent, and nothing is sent. A refusal answers `{ error, message }`, with `personId` when it is about
 * someone already here.
 */
export async function POST(req: Request) {
  const gate = await atFirmAdmin(req);
  if (!gate.ok) return gate.response;
  const ctx = gate.ctx;
  const body = AtFirmBody.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "invalid_input", message: FIND_MESSAGES.failed }, { status: 400, headers: noStore });
  if (await addedTooMany(ctx)) return NextResponse.json({ error: "slow_down", message: FIND_MESSAGES.slow_down }, { status: 429, headers: noStore });
  try {
    const r = await addAtFirm(ctx, body.data);
    if (!r.ok) return NextResponse.json({ error: r.error, message: r.message, ...(r.personId ? { personId: r.personId } : {}) }, { status: r.status, headers: noStore });
    return NextResponse.json(r.value, { status: r.status, headers: noStore });
  } catch (err) {
    return failed("person at a firm", ctx.tenantId, err);
  }
}
