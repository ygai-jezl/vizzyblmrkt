import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import type { AdminGate } from "@/lib/connect/admin";
import { isSitesLooksEnabled } from "@/lib/sites/flags";
import { setTenantLook } from "@/lib/tenant/control";
import type { TenantContext } from "@/lib/tenant/types";
import type { ThemeDeps } from "@/lib/raise/docs/theme";
import { PAGE_LOOK_KEYS } from "./keys";
import { lookView } from "./view";

/**
 * Brand › Look's routes (SITES_LOOKS_ENABLED). Reading: switch, then sign-in (any member).
 * Saving: origin, switch, sign-in and admin, in that order, then a strict body.
 */

const off = () => NextResponse.json({ error: "sites_looks_disabled" }, { status: 503 });

export async function lookAdmin(req: Request): Promise<AdminGate> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  if (!isSitesLooksEnabled()) return { ok: false, response: off() };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  if (ctx.role !== "admin") return { ok: false, response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  return { ok: true, ctx };
}

export async function lookMember(): Promise<AdminGate> {
  if (!isSitesLooksEnabled()) return { ok: false, response: off() };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  return { ok: true, ctx };
}

export const SaveLookSchema = z.object({ key: z.enum(PAGE_LOOK_KEYS) }).strict();

export interface SaveLookDeps extends ThemeDeps {
  save?: typeof setTenantLook;
}

/** Save the brand's look and answer with the view as it now is. Only this brand's record changes. */
export async function saveLook(ctx: TenantContext, body: unknown, deps: SaveLookDeps = {}, origin?: string): Promise<Response> {
  const parsed = SaveLookSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  await (deps.save ?? setTenantLook)(ctx.tenantId, { key: parsed.data.key, by: ctx.userId ?? null });
  return NextResponse.json({ look: await lookView(ctx, deps, origin) }, { headers: { "cache-control": "no-store" } });
}
