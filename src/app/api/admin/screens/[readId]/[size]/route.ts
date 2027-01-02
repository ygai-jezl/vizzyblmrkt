import { NextResponse } from "next/server";
import { z } from "zod";
import { screensGate } from "@/lib/productScreens/gate";
import { SCREEN_SIZES } from "@/lib/productScreens/sizes";
import { forgetWaitingScreen, readWaitingScreen } from "@/lib/tenant/waitingScreens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type At = { params: Promise<{ readId: string; size: string }> };
const SizeSchema = z.enum(SCREEN_SIZES);

/** One waiting picture, for people signed in to its brand. It has no other address. */
export async function GET(req: Request, { params }: At) {
  const gate = await screensGate(req);
  if ("no" in gate) return gate.no;
  const { readId, size } = await params;
  const asked = SizeSchema.safeParse(size);
  const picture = asked.success ? await readWaitingScreen(gate.ctx.tenantId, readId, asked.data) : null;
  if (!picture) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return new Response(new Uint8Array(picture.bytes), {
    headers: { "Content-Type": picture.contentType, "Content-Length": String(picture.bytes.length), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** Lets go of one picture, once it's kept or binned. */
export async function DELETE(req: Request, { params }: At) {
  const gate = await screensGate(req);
  if ("no" in gate) return gate.no;
  const { readId, size } = await params;
  const asked = SizeSchema.safeParse(size);
  if (!asked.success) return NextResponse.json({ error: "not_found" }, { status: 404 });
  await forgetWaitingScreen(gate.ctx.tenantId, readId, asked.data);
  return NextResponse.json({ ok: true });
}
