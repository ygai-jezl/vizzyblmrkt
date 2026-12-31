import { NextResponse } from "next/server";
import { getAdminContext } from "@/lib/auth/session";
import { mayMakeCarousels } from "@/lib/carousel/access";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { SCREENSHOT_WORDS } from "@/lib/carousel/words";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { isAllowedScreenshotType, sniffImageMime } from "@/lib/workspace/assetStore";
import { readImageSize, stripImageMetadata } from "@/lib/email/imageSize";
import { folderOf, storeBrandAsset, MAX_ASSET_BYTES } from "@/lib/tenant/brandAssetStore";
import {
  recordBrandAsset,
  countBrandAssetsUpTo,
  MAX_ASSETS_PER_CATEGORY,
} from "@/lib/admin/brandAssets";
import { BrandAssetCategorySchema, SCREENSHOT_SHOWS_MAX } from "@/lib/types/brandAsset";

export const runtime = "nodejs";

const PNG_OR_JPEG = new Set(["image/png", "image/jpeg"]);
export const dynamic = "force-dynamic";

/**
 * Upload an ICON or GRAPHIC (PNG / JPG / WebP) into the tenant's brand-global asset library. The
 * `category` form field routes it to `brand/{tenantId}/{category}s/...` and a `brand_assets` row is
 * recorded. Same-origin only; type is trusted from the
 * magic-byte sniff inside storeBrandAsset, not the client. Raster-only so the bytes can be fed to
 * the image model as visual references.
 *
 * While CAROUSELS_ENABLED is on, a new screenshot is private to its brand, a slide must be able to
 * open it, and a brand that may make carousels can say what it shows (`shows`) and that its data is
 * made up (`madeUp`).
 */
export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  const category = BrandAssetCategorySchema.safeParse(form?.get("category"));
  if (!category.success) return NextResponse.json({ error: "invalid_category" }, { status: 400 });
  // Screenshots are product screens for template styles: PNG/JPEG only (the template renderer
  // can't read WebP).
  const screenshot = category.data === "screenshot";
  const file = form?.get("file");
  if (!file || !(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  if (file.size > MAX_ASSET_BYTES) {
    return NextResponse.json(
      { error: "too_large", message: "Image is too large (max 8 MB)." },
      { status: 413 },
    );
  }
  if (!isAllowedScreenshotType(file.type) || (screenshot && !PNG_OR_JPEG.has(file.type))) {
    return NextResponse.json(
      { error: "bad_type", message: screenshot ? "Upload a PNG or JPG screenshot." : "Upload a PNG, JPG or WebP image." },
      { status: 400 },
    );
  }

  // Per-category cap from ONE index-free read (works while the composite index builds). A transient
  // read failure (null) skips the cap rather than blocking the upload.
  let existingCount: number | null = null;
  try {
    existingCount = await countBrandAssetsUpTo(ctx, category.data, MAX_ASSETS_PER_CATEGORY + 1);
  } catch {
    existingCount = null;
  }
  if (existingCount !== null && existingCount >= MAX_ASSETS_PER_CATEGORY) {
    return NextResponse.json(
      {
        error: "limit_reached",
        message: `You can store up to ${MAX_ASSETS_PER_CATEGORY} ${category.data}s. Delete one to add another.`,
      },
      { status: 409 },
    );
  }

  const carousels = screenshot && isCarouselsEnabled();
  const kept = { category: category.data, ...(carousels ? { private: true } : {}) };
  let bytes = Buffer.from(await file.arrayBuffer());
  let size: { width: number; height: number } | null = null;
  if (screenshot) {
    // Trust the SNIFFED type, not the declared one; store without metadata (EXIF, text chunks,
    // XMP) since product screens can carry more than they show; record the pixel size.
    const sniffed = sniffImageMime(bytes);
    if (!sniffed || !PNG_OR_JPEG.has(sniffed)) {
      return NextResponse.json({ error: "bad_type", message: "Upload a PNG or JPG screenshot." }, { status: 400 });
    }
    if (carousels) {
      const upright = await turnedUpright(bytes);
      if ("error" in upright) return NextResponse.json(upright, { status: upright.error === "busy" ? 429 : 400 });
      bytes = upright.bytes;
    }
    const stripped = stripImageMetadata(bytes);
    if (stripped) bytes = Buffer.from(stripped);
    size = readImageSize(bytes);
    if (!size) {
      return NextResponse.json({ error: "bad_type", message: "That screenshot couldn't be read. Try another PNG or JPG." }, { status: 400 });
    }
  }
  const stored = await storeBrandAsset(ctx.tenantId, folderOf(kept), bytes, file.type);
  if (!stored.ok) {
    if (stored.reason === "too_large") {
      return NextResponse.json(
        { error: stored.reason, message: "Image is too large (max 8 MB)." },
        { status: 413 },
      );
    }
    if (stored.reason === "bad_type") {
      return NextResponse.json(
        { error: stored.reason, message: "Upload a PNG, JPG or WebP image." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: stored.reason, message: "Couldn't save the asset — try again." },
      { status: stored.reason === "no_asset_bucket" ? 503 : 502 },
    );
  }

  const rawName = typeof file.name === "string" ? file.name : "";
  const title = (rawName.split(/[/\\]/).pop() || category.data).slice(0, 200);

  let asset;
  try {
    asset = await recordBrandAsset(
      { tenantId: ctx.tenantId, region: ctx.region },
      {
        ...kept,
        ...(carousels && (await mayMakeCarousels(ctx)) ? factsOf(form!) : {}),
        filename: stored.filename,
        mimeType: stored.mimeType,
        title,
        byteSize: bytes.length,
        ...(size ? { width: size.width, height: size.height } : {}),
      },
    );
  } catch (err) {
    console.warn("[brandKit] asset upload record failed:", err);
    return NextResponse.json(
      { error: "record_failed", message: "Couldn't save the asset to your library — try again." },
      { status: 502 },
    );
  }

  return NextResponse.json({ asset });
}

/** What whoever adds a screenshot says about it. */
function factsOf(form: FormData): { shows?: string; madeUp?: true } {
  const shows = form.get("shows");
  return {
    ...(typeof shows === "string" && shows.trim() ? { shows: shows.trim().slice(0, SCREENSHOT_SHOWS_MAX) } : {}),
    ...(form.get("madeUp") === "true" ? { madeUp: true } : {}),
  };
}

/** The screenshot as a slide can show it. A phone's photo is often stored on its side, and the note to turn it goes with the rest of its metadata. */
async function turnedUpright(bytes: Buffer): Promise<{ bytes: Buffer<ArrayBuffer> } | { error: string; message: string }> {
  const [{ uprightFile }, { DrawingBusyError }] = await Promise.all([import("@/lib/carousel/draw/images"), import("@/lib/carousel/draw/queue")]);
  try {
    return { bytes: Buffer.from(await uprightFile(bytes)) };
  } catch (err) {
    return err instanceof DrawingBusyError ? { error: "busy", message: SCREENSHOT_WORDS.busy } : { error: "cant_open", message: SCREENSHOT_WORDS.cantOpen };
  }
}
