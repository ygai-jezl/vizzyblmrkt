import { readBrandAsset } from "@/lib/tenant/brandAssetStore";
import { BrandAssetKindSchema } from "@/lib/types/brandAsset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PUBLIC proxy for tenant brand ASSETS (icons/graphics, and the email header images that inboxes
 * load). Like brand logos, the read credential is the UNGUESSABLE uuid filename, not auth. No
 * flag: a banner in an email already sent keeps loading. The key is reconstructed as
 * `brand/{tenantId}/{category}s/{filename}` from a validated `category` enum + exactly TWO safe
 * path segments (tenantId charset-guarded + the image-only filename regex enforced inside
 * readBrandAsset) — so it can never traverse to the sibling logos/fonts or the private brand PDFs.
 * Streams bytes with the stored content-type.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ category: string; path: string[] }> },
) {
  const { category, path } = await params;
  const parsedCategory = BrandAssetKindSchema.safeParse(category);
  if (!parsedCategory.success) return new Response("Not found", { status: 404 });
  if (!Array.isArray(path) || path.length !== 2) {
    return new Response("Not found", { status: 404 });
  }
  const [tenantId, filename] = path;
  if (!tenantId || !filename) {
    return new Response("Not found", { status: 404 });
  }
  if (!/^[A-Za-z0-9_-]+$/.test(tenantId)) {
    return new Response("Not found", { status: 404 });
  }
  const asset = await readBrandAsset(tenantId, parsedCategory.data, filename);
  if (!asset) return new Response("Not found", { status: 404 });
  // A page picture can be deleted for privacy (a face, a customer's details), so copies saved by
  // browsers and caches last a day, not a year. Its name never changes, so a day costs little.
  const cache = parsedCategory.data === "page" ? "public, max-age=86400" : "public, max-age=31536000, immutable";
  return new Response(new Uint8Array(asset.bytes), {
    status: 200,
    headers: {
      "Content-Type": asset.contentType,
      "Content-Length": String(asset.bytes.length),
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
