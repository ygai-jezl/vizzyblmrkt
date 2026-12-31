import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { isLinkTagsEnabled } from "@/lib/linkTags/flags";
import { setTenantLinkTags } from "@/lib/tenant/control";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SaveSchema = z.object({ on: z.boolean() }).strict();

/** Insights › Overview › Tag the links in what I send (LINK_TAGS_ENABLED): `{ on }`, for this brand. Admins. */
export async function PUT(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isLinkTagsEnabled()) return NextResponse.json({ error: "link_tags_disabled" }, { status: 503 });
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (ctx.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const parsed = SaveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  const { on } = parsed.data;
  if (!(await setTenantLinkTags(ctx.tenantId, { on, by: ctx.userId ?? null }))) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ on }, { headers: { "cache-control": "no-store" } });
}
