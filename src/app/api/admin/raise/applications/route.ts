import { NextResponse } from "next/server";
import { applicationCreate, applicationsAdmin, applicationsRead } from "@/lib/raise/applications/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/** Content › Raise kit › Applications (RAISE_APPLICATIONS_ENABLED): every application. Any member. */
export async function GET(req: Request) {
  const gate = await applicationsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  return send(await applicationsRead(gate.ctx));
}

/** New application: `{ name, paste? }`, the form's questions one per line. Admins only. */
export async function POST(req: Request) {
  const gate = await applicationsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return send(await applicationCreate(gate.ctx, await req.json().catch(() => null)));
}
