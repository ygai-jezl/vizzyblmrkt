import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { newsletterGate } from "@/lib/newsletter/adminApi";
import type { TenantContext } from "@/lib/tenant/types";

/**
 * The newsletter routes' gate, in order: origin, switch, sign-in, role. Members read; only admins
 * change anything.
 */
export async function newsletterAdmin(
  req: Request,
  opts: { mutate: boolean },
): Promise<{ ok: true; ctx: TenantContext } | { ok: false; response: Response }> {
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  const off = newsletterGate();
  if (off) return { ok: false, response: NextResponse.json(off.body, { status: off.status }) };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  if (opts.mutate && ctx.role !== "admin") return { ok: false, response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  return { ok: true, ctx };
}
