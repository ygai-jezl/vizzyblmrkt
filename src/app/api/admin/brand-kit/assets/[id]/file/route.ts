import { getBrandAsset } from "@/lib/admin/brandAssets";
import { getAdminContext } from "@/lib/auth/session";
import { folderOf, readBrandAsset } from "@/lib/tenant/brandAssetStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A brand asset's file, for people signed in to its brand: the only address a private screenshot
 * has. No switch: one added while CAROUSELS_ENABLED was on still opens after it's turned off.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  const asset = await getBrandAsset(ctx, (await params).id);
  const file = asset && (await readBrandAsset(ctx.tenantId, folderOf(asset), asset.filename));
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.bytes.length),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
