import { NextResponse } from "next/server";
import type { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { addCount, CountIdSchema, NewCountSchema, removeCount, type CountsResult } from "@/lib/ideas/counts";
import { isIdeaSignalsEnabled } from "@/lib/ideas/flags";
import type { TenantContext } from "@/lib/tenant/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ campaignId: string }> };

/**
 * The counts somebody types on an idea (IDEA_SIGNALS_ENABLED, Work task 87). Admins only: members read
 * them on the Overview. POST `{ what, n, of, on }` adds one and DELETE `{ id }` takes one away. Checks,
 * in order: same origin, the switch (404 while off), sign-in (401), admin (403), a strict body (400).
 * Another brand's idea is not found. Both answer `{ ok, counts }`, the newest day first.
 */
async function answer<T>(req: Request, { params }: Params, schema: z.ZodType<T>, run: (ctx: TenantContext, campaignId: string, body: T) => Promise<CountsResult>) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isIdeaSignalsEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (ctx.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const result = await run(ctx, (await params).campaignId, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, counts: result.counts });
}

export function POST(req: Request, params: Params) {
  return answer(req, params, NewCountSchema, (ctx, campaignId, count) => addCount(ctx, campaignId, count));
}

export function DELETE(req: Request, params: Params) {
  return answer(req, params, CountIdSchema, (ctx, campaignId, { id }) => removeCount(ctx, campaignId, id));
}
