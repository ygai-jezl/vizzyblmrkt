import { NextResponse } from "next/server";
import { screensGate } from "@/lib/productScreens/gate";
import { forgetWaitingScreen } from "@/lib/tenant/waitingScreens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Bins a page somebody gave a link to, with whatever was taken of it. */
export async function DELETE(req: Request, { params }: { params: Promise<{ readId: string }> }) {
  const gate = await screensGate(req);
  if ("no" in gate) return gate.no;
  await forgetWaitingScreen(gate.ctx.tenantId, (await params).readId);
  return NextResponse.json({ ok: true });
}
