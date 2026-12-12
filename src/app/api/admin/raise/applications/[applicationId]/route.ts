import { NextResponse } from "next/server";
import { applicationDelete, applicationRead, applicationSave, applicationsAdmin } from "@/lib/raise/applications/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ applicationId: string }> };
const send = (r: { status: number; body: unknown }) => NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });

/** One application with what to check in each answer (RAISE_APPLICATIONS_ENABLED). Any member. */
export async function GET(req: Request, { params }: Ctx) {
  const gate = await applicationsAdmin(req, { mutate: false });
  if (!gate.ok) return gate.response;
  return send(await applicationRead(gate.ctx, (await params).applicationId));
}

/** Save its name, questions and answers from the version it was opened at. Admins only. */
export async function PUT(req: Request, { params }: Ctx) {
  const gate = await applicationsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return send(await applicationSave(gate.ctx, (await params).applicationId, await req.json().catch(() => null)));
}

/** Delete it and its answers. Admins only. */
export async function DELETE(req: Request, { params }: Ctx) {
  const gate = await applicationsAdmin(req, { mutate: true });
  if (!gate.ok) return gate.response;
  return send(await applicationDelete(gate.ctx, (await params).applicationId));
}
