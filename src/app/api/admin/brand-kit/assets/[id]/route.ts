import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { mayMakeCarousels } from "@/lib/carousel/access";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { getBrandAsset, updateBrandAsset, deleteBrandAsset } from "@/lib/admin/brandAssets";
import { deleteBrandAssetBytes, folderOf, removeBrandAssetBytes } from "@/lib/tenant/brandAssetStore";
import { assetForPage, isLibraryAsset, SCREENSHOT_SHOWS_MAX } from "@/lib/types/brandAsset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ChangeSchema = z.object({ title: z.string().optional(), shows: z.string().trim().max(SCREENSHOT_SHOWS_MAX).optional(), madeUp: z.boolean().optional(), inImages: z.boolean().optional() });

/**
 * Rename a brand asset — `{ title }`. Same-origin, tenant-scoped. A brand that may make carousels
 * can also say what a screenshot shows, whether its data is made up and whether images may show it.
 * Taking that last one back is for every brand. The Brand libraries only:
 * an email header image (`category: "header"`) belongs to Email style and an idea page picture
 * (`page`) to the page editor, so each answers 404 here, as it does to DELETE.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const sent = ChangeSchema.safeParse(await req.json().catch(() => null));
  const { title: named, ...facts } = sent.success ? sent.data : {};
  const aboutIt = Object.keys(facts).length > 0;
  if (named === undefined && !aboutIt) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const title = named?.trim().slice(0, 200);
  if (title === "") {
    return NextResponse.json(
      { error: "invalid_input", message: "Name can't be empty." },
      { status: 400 },
    );
  }
  const existing = await getBrandAsset(ctx, id);
  if (!existing || !isLibraryAsset(existing.category)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const onlyTakesBack = Object.entries(facts).every(([fact, value]) => fact === "inImages" && value === false);
  if (aboutIt && !(existing.category === "screenshot" && (onlyTakesBack || (await mayMakeCarousels(ctx))))) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const asset = await updateBrandAsset(ctx, id, { ...(title ? { title } : {}), ...facts });
  if (!asset) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ asset: assetForPage(asset) });
}

/**
 * Delete a brand asset — both the Firestore row and the GCS bytes. Not an email header image
 * (404): those are deleted only through Email style's admin route, which first takes the image
 * off the saved style, so a member can't remove the banner emails use from here. Not an idea
 * page picture either (404): its own route is for admins and refuses while a page uses it.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const asset = await getBrandAsset(ctx, id);
  if (!asset || !isLibraryAsset(asset.category)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // A private screenshot can show a customer's details, so its file goes first: when that fails, it's still listed and can be tried again.
  if (asset.private && !(await removeBrandAssetBytes(ctx.tenantId, folderOf(asset), asset.filename))) {
    return NextResponse.json({ error: "delete_failed" }, { status: 502 });
  }
  await deleteBrandAsset(ctx, id);
  if (!asset.private) await deleteBrandAssetBytes(ctx.tenantId, asset.category, asset.filename);
  return NextResponse.json({ ok: true });
}
