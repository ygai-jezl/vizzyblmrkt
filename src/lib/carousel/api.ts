import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { indexPlanAfterSave } from "@/lib/search/writeThrough";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { getContentPlan, saveCarousel } from "@/lib/tenant/workspaceContent";
import { mayMakeCarousels } from "./access";
import { isCarouselsEnabled } from "./flags";
import { deleteCarouselFiles } from "./keptFiles";
import { CarouselWordsSchema } from "./types";

/**
 * The APIs behind the carousel editor: origin, switch, sign in, plan, then the post, in that order.
 * Anyone in the brand may change a carousel, as they may the post's words.
 */

export type PostParams = { params: Promise<{ workspaceId: string; planId: string; nodeId: string }> };

const noStore = { "cache-control": "no-store" };
export const answer = (body: object, status = 200) => NextResponse.json(body, { status, headers: noStore });
export const refuse = (error: string, status: number, more: object = {}) => answer({ error, ...more }, status);

type Gate = { ok: true; ctx: TenantContext; post: { workspaceId: string; planId: string; nodeId: string } } | { ok: false; response: Response };

export async function carouselGate(req: Request, { params }: PostParams): Promise<Gate> {
  const no = (response: Response): Gate => ({ ok: false, response });
  const blocked = sameOriginGuard(req);
  if (blocked) return no(blocked);
  if (!isCarouselsEnabled()) return no(refuse("carousels_disabled", 503));
  const ctx = await getAdminContext();
  if (!ctx) return no(refuse("unauthorized", 401));
  if (!(await mayMakeCarousels(ctx))) return no(refuse("not_included", 403));
  const post = await params;
  if (!(await forTenant(ctx).workspaces.getById(post.workspaceId))) return no(refuse("not_found", 404));
  return { ok: true, ctx, post };
}

/** A post's carousel, or null when it never had one. */
export async function readFromRequest(req: Request, params: PostParams): Promise<Response> {
  const gate = await carouselGate(req, params);
  if (!gate.ok) return gate.response;
  const plan = await getContentPlan(gate.ctx, gate.post.workspaceId, gate.post.planId);
  const node = plan?.graph.nodes.find((n) => n.id === gate.post.nodeId);
  if (!node) return refuse("not_found", 404);
  return node.channel === "linkedin" ? answer({ carousel: node.carousel ?? null }) : refuse("not_linkedin", 409);
}

export const refuseInput = ({ issues }: z.ZodError) => refuse("invalid_input", 400, { issues: issues.slice(0, 5).map((i) => `${i.path.map(String).join(".")}: ${i.message}`) });

const SaveSchema = z.object({ /** The version that was changed, 0 for a first one. */ base: z.number().int().min(0), carousel: CarouselWordsSchema });
const STATUS = { not_found: 404, not_linkedin: 409, changed: 409, locked: 409, too_big: 413 } as const;

/** Keeps a carousel over the version it was changed from. When somebody else saved in between, theirs comes back and nothing is written. */
export async function saveFromRequest(req: Request, params: PostParams): Promise<Response> {
  const gate = await carouselGate(req, params);
  if (!gate.ok) return gate.response;
  const sent = SaveSchema.safeParse(await req.json().catch(() => null));
  if (!sent.success) return refuseInput(sent.error);
  const saved = await saveCarousel(gate.ctx, gate.post, sent.data.carousel, sent.data.base);
  if (!saved.ok) return refuse(saved.error, STATUS[saved.error], saved.error === "changed" ? { carousel: saved.carousel } : {});
  indexPlanAfterSave(gate.ctx, saved.plan);
  if (saved.old) await deleteCarouselFiles(gate.ctx, gate.post.workspaceId, saved.old);
  return answer({ carousel: saved.carousel });
}
