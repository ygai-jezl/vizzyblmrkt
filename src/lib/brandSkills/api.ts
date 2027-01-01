import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContextWithHome } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { forgetReviewCount } from "@/lib/review/summary";
import { isBrandAdminLive, verifiedPersonOf } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BrandSkillSaveSchema, BrandSkillWordsSchema } from "@/lib/types/brandSkill";
import { adaptSkill } from "./adapt";
import { isBrandSkillsEnabled } from "./flags";
import { markNotForPiece, markNotForThis } from "./uses";
import { createSkill, declineVersion, exportSkill, goBack, listSkills, removeSkill, saveSkill, turnOff, turnOn, type SkillsResult } from "./store";

/**
 * The APIs behind Brand › Skills: origin, switch, sign-in, plan, then who may do it, in that order.
 * Anyone in the brand reads, drafts and exports. Only an admin turns a skill on or off, read live
 * from the registry, because a skill that is on changes what Vizzy is told.
 */

const noStore = { "cache-control": "no-store" };
export const refuse = (error: string, status: number) => NextResponse.json({ error }, { status, headers: noStore });

type Gate = { ok: true; ctx: TenantContext; /** Asked only when it matters: it reads the registry. */ isAdmin: () => Promise<boolean> } | { ok: false; response: Response };

export async function skillsGate(req: Request): Promise<Gate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isBrandSkillsEnabled()) return { ok: false, response: refuse("brand_skills_disabled", 503) };
  const session = await getAdminContextWithHome();
  if (!session) return { ok: false, response: refuse("unauthorized", 401) };
  if (!(await brandCanUse(session.ctx, "brand_skills"))) return { ok: false, response: refuse("not_included", 403) };
  const person = verifiedPersonOf(session);
  return { ok: true, ctx: session.ctx, isAdmin: async () => !!person && isBrandAdminLive(person, session.ctx.tenantId) };
}

/** Gate, act, answer. `change` says Review's count may have moved. */
export async function act<T>(req: Request, run: (g: Extract<Gate, { ok: true }>) => Promise<SkillsResult<T> | Response>, body: (value: T) => unknown, opts: { change: boolean; status?: number }): Promise<Response> {
  const g = await skillsGate(req);
  if (!g.ok) return g.response;
  const r = await run(g);
  if (r instanceof Response) return r;
  if (!r.ok) return refuse(r.error, r.status);
  if (opts.change) forgetReviewCount(g.ctx.tenantId);
  return NextResponse.json(body(r.value), { status: opts.status ?? 200, headers: noStore });
}

export function invalid(error: z.ZodError): Response {
  return NextResponse.json({ error: "invalid_input", issues: error.issues.slice(0, 5).map((i) => `${i.path.map(String).join(".") || "skill"}: ${i.message}`) }, { status: 400, headers: noStore });
}

const jsonOf = (req: Request): Promise<unknown> => req.json().catch(() => null);
const Version = z.number().int().min(1);

export const listFromRequest = (req: Request) => act(req, async (g) => ({ ok: true, value: await listSkills(g.ctx) }), (skills) => ({ skills }), { change: false });

export const createFromRequest = (req: Request) =>
  act(
    req,
    async (g) => {
      const parsed = BrandSkillWordsSchema.safeParse(await jsonOf(req));
      return parsed.success ? createSkill(g.ctx, parsed.data, { admin: await g.isAdmin() }) : invalid(parsed.error);
    },
    (skill) => ({ skill }),
    { change: true, status: 201 },
  );

export const saveFromRequest = (req: Request, id: string) =>
  act(
    req,
    async (g) => {
      const parsed = BrandSkillSaveSchema.safeParse(await jsonOf(req));
      if (!parsed.success) return invalid(parsed.error);
      const { base, ...words } = parsed.data;
      return saveSkill(g.ctx, id, words, base, { admin: await g.isAdmin() });
    },
    (skill) => ({ skill }),
    { change: true },
  );

export const removeFromRequest = (req: Request, id: string) =>
  act(req, async (g) => removeSkill(g.ctx, id, { admin: await g.isAdmin() }), () => ({ ok: true }), { change: true });

export const turnOnFromRequest = (req: Request, id: string) =>
  act(
    req,
    async (g) => {
      if (!(await g.isAdmin())) return refuse("forbidden", 403);
      const parsed = z.object({ version: Version }).safeParse(await jsonOf(req));
      return parsed.success ? turnOn(g.ctx, id, parsed.data.version) : invalid(parsed.error);
    },
    (skill) => ({ skill }),
    { change: true },
  );

export const turnOffFromRequest = (req: Request, id: string) =>
  act(req, async (g) => ((await g.isAdmin()) ? turnOff(g.ctx, id) : refuse("forbidden", 403)), (skill) => ({ skill }), { change: true });

export const declineFromRequest = (req: Request, id: string) =>
  act(
    req,
    async (g) => {
      if (!(await g.isAdmin())) return refuse("forbidden", 403);
      const parsed = z.object({ version: Version }).safeParse(await jsonOf(req));
      return parsed.success ? declineVersion(g.ctx, id, parsed.data.version) : invalid(parsed.error);
    },
    (skill) => ({ skill }),
    { change: true },
  );

export const goBackFromRequest = (req: Request, id: string) =>
  act(
    req,
    async (g) => {
      const parsed = z.object({ to: Version, base: Version }).safeParse(await jsonOf(req));
      return parsed.success ? goBack(g.ctx, id, parsed.data.to, parsed.data.base, { admin: await g.isAdmin() }) : invalid(parsed.error);
    },
    (skill) => ({ skill }),
    { change: true },
  );

/** Ask Vizzy for an adapted draft of the version on screen (anyone in the brand). Nothing is saved. */
export const adaptFromRequest = (req: Request, id: string) =>
  act(
    req,
    async (g) => {
      const parsed = z.object({ version: Version }).safeParse(await jsonOf(req));
      return parsed.success ? adaptSkill(g.ctx, id, parsed.data.version) : invalid(parsed.error);
    },
    (draft) => ({ draft }),
    { change: false },
  );

const UseId = z.string().regex(/^bsu_[a-f0-9]{32}$/);
const PlaceId = z.string().regex(/^[\w-]{1,64}$/);
/** A kept use, or a piece in a content workflow: the piece is told even when its use wasn't kept. */
const NotForThisSchema = z
  .object({ use: UseId.nullable(), piece: z.object({ workspaceId: PlaceId, planId: PlaceId, nodeId: PlaceId, /** Of a LinkedIn post, its carousel. */ part: z.literal("carousel").optional() }).optional() })
  .refine((v) => v.use || v.piece);

/** "Not for this" on a Vizzy answer, or on a piece a writer made with the skill (anyone in the brand). */
export const notForThisFromRequest = (req: Request, id: string) =>
  act(
    req,
    async (g) => {
      const parsed = NotForThisSchema.safeParse(await jsonOf(req));
      if (!parsed.success) return invalid(parsed.error);
      const { use, piece } = parsed.data;
      return piece ? markNotForPiece(g.ctx, id, use, piece) : markNotForThis(g.ctx, id, use!);
    },
    () => ({ ok: true }),
    { change: false },
  );

export async function exportFromRequest(req: Request, id: string): Promise<Response> {
  const g = await skillsGate(req);
  if (!g.ok) return g.response;
  const asked = new URL(req.url).searchParams.get("version");
  const version = asked === null ? null : Number(asked);
  if (version !== null && !Version.safeParse(version).success) return refuse("invalid_input", 400);
  const r = await exportSkill(g.ctx, id, version);
  if (!r.ok) return refuse(r.error, r.status);
  return new Response(Buffer.from(r.value.zip), {
    headers: { ...noStore, "content-type": "application/zip", "content-disposition": `attachment; filename="${r.value.filename}"`, "x-content-type-options": "nosniff" },
  });
}
