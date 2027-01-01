import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { CampaignSettingsSchema } from "@/lib/admin/campaignSettings";
import { newIdea } from "@/lib/admin/newIdea";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Create a new launch (campaign). Same auth model as the PUT update route:
 * authenticated via the admin session cookie (NOT host origin), and the write
 * goes through the tenant-scoped repository so the campaign is always stamped
 * with the admin's own tenant. The id is the public `/waitlist/<id>` slug —
 * taken from the caller or derived from the name. A DERIVED slug that collides
 * is auto-suffixed (`-2`, `-3`, …) so a brand never blocks another's launch
 * name; an EXPLICIT slug that collides is reported as 409 (see createLaunch).
 *
 * Body: `{ id?: string, settings: CampaignSettings }`.
 */
export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;

  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as
    | { id?: unknown; settings?: unknown }
    | null;

  const settings = CampaignSettingsSchema.safeParse(body?.settings);
  if (!settings.success) {
    return NextResponse.json(
      {
        error: "invalid_input",
        issues: settings.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 },
    );
  }

  const made = await newIdea(ctx, { id: typeof body?.id === "string" ? body.id : "", settings: settings.data });
  if (!made.ok) {
    return NextResponse.json({ error: made.error, message: made.message }, { status: made.error === "id_taken" ? 409 : 400 });
  }
  return NextResponse.json({ ok: true, id: made.id }, { status: 201 });
}
