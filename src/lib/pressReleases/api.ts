import { NextResponse } from "next/server";
import { z } from "zod";
import { closePlanDraft } from "@/lib/agentRecord/drafts";
import { getAdminContext } from "@/lib/auth/session";
import { recordApprovals } from "@/lib/content/create/aiOriginals";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { indexPlanAfterSave } from "@/lib/search/writeThrough";
import { forTenant, getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { approveRelease, getContentPlan, saveRelease, type ReleaseApproved, type ReleasePlace } from "@/lib/tenant/workspaceContent";
import { PressContactSchema } from "@/lib/types/pressDetails";
import { mayWriteReleases } from "./access";
import { newRelease, releaseBrand } from "./brand";
import { pressAbout, rememberAbout, savePressContact } from "./details";
import { isPressReleasesEnabled } from "./flags";
import { isRelease } from "./kind";
import { ReleaseWordsSchema } from "./types";

/**
 * The APIs behind a press release's page (PRESS_RELEASES_ENABLED): origin, switch, sign in, plan,
 * role, then the release, in that order. Anyone in the brand may write one, as they may any other
 * piece. Only an admin may approve it.
 */

export type ReleaseParams = { params: Promise<{ workspaceId: string; planId: string }> };

const answer = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (error: string, status: number, more: object = {}) => answer({ error, ...more }, status);
const refuseInput = ({ issues }: z.ZodError) => refuse("invalid_input", 400, { issues: issues.slice(0, 5).map((i) => `${i.path.map(String).join(".")}: ${i.message}`) });

type Who = { ok: true; ctx: TenantContext } | { ok: false; response: Response };
type Gate = { ok: true; ctx: TenantContext; at: ReleasePlace } | { ok: false; response: Response };

/** Who is asking, and whether they may. `always` leaves the switch and the brand's plan out of it. */
async function who(req: Request, { admin = false, always = false }: { admin?: boolean; always?: boolean } = {}): Promise<Who> {
  const no = (response: Response): Who => ({ ok: false, response });
  const blocked = sameOriginGuard(req);
  if (blocked) return no(blocked);
  if (!always && !isPressReleasesEnabled()) return no(refuse("press_releases_disabled", 503));
  const ctx = await getAdminContext();
  if (!ctx) return no(refuse("unauthorized", 401));
  if (!always && !(await mayWriteReleases(ctx))) return no(refuse("not_included", 403));
  if (admin && ctx.role !== "admin") return no(refuse("forbidden", 403));
  return { ok: true, ctx };
}

async function gate(req: Request, { params }: ReleaseParams, may: { admin?: boolean } = {}): Promise<Gate> {
  const w = await who(req, may);
  if (!w.ok) return w;
  const { workspaceId, planId } = await params;
  if (!(await forTenant(w.ctx).workspaces.getById(workspaceId))) return { ok: false, response: refuse("not_found", 404) };
  return { ok: true, ctx: w.ctx, at: { workspaceId, planId } };
}

type Refused = Extract<ReleaseApproved, { ok: false }>;
const STATUS: Record<Refused["error"], number> = { not_found: 404, not_a_release: 409, unreadable: 409, changed: 409, not_ready: 409, too_long: 413, too_big: 413, forbidden: 403 };
/** Why nothing was written, with what the page needs to go on: the newer release, or what is missing. */
function refuseSave({ ok: _no, error, ...more }: Refused): Response {
  return refuse(error, STATUS[error], more);
}

/** The release as its page opens it: as it is stored, or one nobody has saved yet. */
export async function readFromRequest(req: Request, params: ReleaseParams): Promise<Response> {
  const g = await gate(req, params);
  if (!g.ok) return g.response;
  const plan = await getContentPlan(g.ctx, g.at.workspaceId, g.at.planId);
  if (!plan) return refuse("not_found", 404);
  const node = plan.graph.nodes.find((n) => isRelease(plan, n));
  if (!node) return refuse("not_a_release", 409);
  if (node.body && !node.release) return refuse("unreadable", 409);
  if (node.release) return answer({ release: node.release });
  const [tenant, about] = await Promise.all([getTenantById(g.ctx.tenantId), pressAbout(g.ctx)]);
  return answer({ release: newRelease(releaseBrand(tenant), about) });
}

const SaveSchema = z.object({ /** The version that was changed, 0 for a first one. */ base: z.number().int().min(0), release: ReleaseWordsSchema });

/** Keeps a release over the version it was changed from. When somebody else saved in between, theirs comes back and nothing is written. */
export async function saveFromRequest(req: Request, params: ReleaseParams): Promise<Response> {
  const g = await gate(req, params);
  if (!g.ok) return g.response;
  const sent = SaveSchema.safeParse(await req.json().catch(() => null));
  if (!sent.success) return refuseInput(sent.error);
  const saved = await saveRelease(g.ctx, g.at, sent.data.release, sent.data.base, releaseBrand(await getTenantById(g.ctx.tenantId)), { byPerson: true });
  if (!saved.ok) return refuseSave(saved);
  indexPlanAfterSave(g.ctx, saved.plan);
  return answer({ release: saved.release });
}

const ApproveSchema = z.object({ /** The version the admin read. */ version: z.number().int().min(1), approved: z.boolean() });

/** An admin approves the release they read, or takes that back. */
export async function approveFromRequest(req: Request, params: ReleaseParams): Promise<Response> {
  const g = await gate(req, params, { admin: true });
  if (!g.ok) return g.response;
  const sent = ApproveSchema.safeParse(await req.json().catch(() => null));
  if (!sent.success) return refuseInput(sent.error);
  const done = await approveRelease(g.ctx, g.at, sent.data);
  if (!done.ok) return refuseSave(done);
  // What follows any piece's approval: its first draft is kept beside it, and Vizzy's own draft counts as used.
  await recordApprovals(g.ctx, { before: done.before, after: done.plan });
  await closePlanDraft(g.ctx, g.at.workspaceId, done.before, done.plan);
  if (done.release.approved) await rememberAbout(g.ctx, done.release.about);
  indexPlanAfterSave(g.ctx, done.plan);
  return answer({ release: done.release });
}

const ContactSchema = z.object({ contact: PressContactSchema });

/** An admin names the brand's press contact. Every copy of every release ends with them from now on. */
export async function saveContactFromRequest(req: Request): Promise<Response> {
  const w = await who(req, { admin: true });
  if (!w.ok) return w.response;
  const sent = ContactSchema.safeParse(await req.json().catch(() => null));
  if (!sent.success) return refuseInput(sent.error);
  await savePressContact(w.ctx, sent.data.contact);
  return answer({ contact: sent.data.contact });
}

/** An admin takes the press contact out of every release. No switch and no plan stands in the way: it is somebody's email address and phone number. */
export async function removeContactFromRequest(req: Request): Promise<Response> {
  const w = await who(req, { admin: true, always: true });
  if (!w.ok) return w.response;
  await savePressContact(w.ctx, null);
  return answer({ contact: null });
}
