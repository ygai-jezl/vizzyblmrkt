import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import type { TenantContext } from "@/lib/tenant/types";
import { mayShowProduct } from "./access";
import { isProductScreensEnabled } from "./flags";
import { isForAnother } from "./forBrand";

/** Who may use the pictures of public pages: anyone in a brand that may show its product, as anyone in it may add a screenshot. */
export async function screensGate(req: Request): Promise<{ ctx: TenantContext } | { no: NextResponse }> {
  const no = (error: string, status: number) => ({ no: NextResponse.json({ error }, { status }) });
  const blocked = sameOriginGuard(req);
  if (blocked) return { no: blocked };
  if (!isProductScreensEnabled()) return no("product_screens_disabled", 503);
  const ctx = await getAdminContext();
  if (!ctx) return no("unauthorized", 401);
  if (!(await mayShowProduct(ctx))) return no("not_included", 403);
  if (isForAnother(req, ctx.tenantId)) return no("other_brand", 409);
  return { ctx };
}
