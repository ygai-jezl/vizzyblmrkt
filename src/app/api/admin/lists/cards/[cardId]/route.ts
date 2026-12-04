import { NextResponse } from "next/server";
import { listsAdmin } from "@/lib/audience/admin";
import { decideCardRequest, readCardRequest } from "@/lib/lists/adminApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
type Params = { params: Promise<{ cardId: string }> };

/** An add card Vizzy put in Review (LISTS_VIZZY_ENABLED): the list, the stage and how many. Admins only. */
export async function GET(req: Request, { params }: Params) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await readCardRequest(gate.ctx, (await params).cardId);
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}

/** `{ action: "add" | "dismiss", rev }`: add who the card names now, or dismiss it. */
export async function POST(req: Request, { params }: Params) {
  const gate = await listsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  const r = await decideCardRequest(gate.ctx, (await params).cardId, await req.json().catch(() => null));
  return NextResponse.json(r.body, { status: r.status, headers: noStore });
}
