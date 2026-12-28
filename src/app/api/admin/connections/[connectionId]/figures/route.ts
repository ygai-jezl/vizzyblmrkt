import { getAdminContext } from "@/lib/auth/session";
import { deleteFigure, getFigures, postFigure } from "@/lib/brandFigures/adminApi";
import { isBrandFiguresEnabled } from "@/lib/brandFigures/flags";
import { readJson, respond } from "@/lib/connect/admin";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import type { TenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Counting a busy product reads up to 10,000 people and 12 events. */
export const maxDuration = 60;

type Params = { params: Promise<{ connectionId: string }> };

/** In order: the origin, the switch, sign-in, the role. */
async function gate(req: Request, o: { admin: boolean }): Promise<{ ok: true; ctx: TenantContext } | { ok: false; response: Response }> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isBrandFiguresEnabled()) return { ok: false, response: respond({ status: 503, body: { error: "brand_figures_disabled" } }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: respond({ status: 401, body: { error: "unauthorized" } }) };
  if (o.admin && ctx.role !== "admin") return { ok: false, response: respond({ status: 403, body: { error: "forbidden" } }) };
  return { ok: true, ctx };
}

/** What we can say from this product: the figures approved, the ones waiting, and what can't be offered yet. */
export async function GET(req: Request, { params }: Params) {
  const g = await gate(req, { admin: false });
  if (!g.ok) return g.response;
  return respond(await getFigures(g.ctx, (await params).connectionId));
}

/** Approve the figure an admin saw, in their words. Counted again first: a number that moved isn't approved. */
export async function POST(req: Request, { params }: Params) {
  const g = await gate(req, { admin: true });
  if (!g.ok) return g.response;
  return respond(await postFigure(g.ctx, (await params).connectionId, await readJson(req)));
}

/** Withdraw a figure ({ id }): out of new articles at once, and flagged where one states it. */
export async function DELETE(req: Request, { params }: Params) {
  const g = await gate(req, { admin: true });
  if (!g.ok) return g.response;
  return respond(await deleteFigure(g.ctx, (await params).connectionId, await readJson(req)));
}
