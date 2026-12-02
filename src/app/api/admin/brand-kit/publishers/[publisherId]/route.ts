import { actionFromRequest, detailFromRequest, publishersAdmin, publishersReader, removeFromRequest, updateFromRequest } from "@/lib/publishers/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ publisherId: string }> };

/** One publisher: its feed, this month's posts and its latest posts (members read). */
export async function GET(req: Request, { params }: Params) {
  const g = await publishersReader(req);
  if (!g.ok) return g.response;
  return detailFromRequest(g.ctx, (await params).publisherId);
}

/** Rename it, give it a new address, or pause and resume (admins). */
export async function PATCH(req: Request, { params }: Params) {
  const g = await publishersAdmin(req);
  if (!g.ok) return g.response;
  return updateFromRequest(g.ctx, (await params).publisherId, await req.json().catch(() => null));
}

/** Check now, or try again after it needed a person (admins). */
export async function POST(req: Request, { params }: Params) {
  const g = await publishersAdmin(req);
  if (!g.ok) return g.response;
  return actionFromRequest(g.ctx, (await params).publisherId, await req.json().catch(() => null));
}

/** Stop watching (admins). */
export async function DELETE(req: Request, { params }: Params) {
  const g = await publishersAdmin(req);
  if (!g.ok) return g.response;
  return removeFromRequest(g.ctx, (await params).publisherId);
}
