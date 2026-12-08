import { NextResponse } from "next/server";
import { saidAdmin } from "@/lib/raise/said/admin";
import { faqAdminChange, faqRead } from "@/lib/raise/said/faqApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/** The FAQ of questions investors asked (RAISE_REASONS_ENABLED): any member reads it. */
export async function GET(req: Request) {
  const gate = await saidAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  return send(await faqRead(gate.ctx));
}

/** Write or clear an answer, or remove a question: `{ op, id, answer? }`. Admins only. */
export async function POST(req: Request) {
  const gate = await saidAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return send(await faqAdminChange(gate.ctx, await req.json().catch(() => null)));
}
