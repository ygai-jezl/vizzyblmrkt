import { z } from "zod";
import { ScreenMapSchema } from "@/lib/carousel/vizzy/parts";

/**
 * A tenant's uploaded brand ASSET — an ICON or GRAPHIC (Brand Kit → Icons / Graphics). Icons and
 * graphics are structurally identical raster assets, so they share ONE collection discriminated
 * by `category`. Like brand logos, they are BRAND-GLOBAL: the bytes live at a tenant-level GCS
 * key (`brand/{tenantId}/{category}s/{uuid}.{ext}`) and are served by the PUBLIC /api/brand-asset
 * proxy (unguessable-uuid credential). Raster-only (PNG/JPG/WebP) so the bytes are directly
 * ingestible as visual references by the image model (deep reference integration). Stored in the
 * tenant's REGIONAL DB at the top-level `brand_assets/{id}` collection; the served URL is DERIVED.
 *
 * NOT to be confused with `src/lib/tenant/brandAsset.ts` (the brand-guideline PDF store).
 */
/**
 * `screenshot`: screens of the brand's product that template styles
 * build from (Product noir). PNG/JPEG only (the template renderer can't read WebP), stored
 * without metadata and with their pixel size, and never sent to the image model as a reference.
 */
export const BrandAssetCategorySchema = z.enum(["icon", "graphic", "screenshot"]);
export type BrandAssetCategory = z.infer<typeof BrandAssetCategorySchema>;

/**
 * Everything the store holds: the Brand libraries above, plus `header` — an email header
 * image (Brand › Email style). Header rows belong to Email style, not a library: they're
 * uploaded and deleted only through its admin routes (PNG/JPEG only), carry their pixel size,
 * are never listed in Icons/Graphics and are never fed to the image model. The generic
 * library routes keep parsing BrandAssetCategorySchema, so they refuse `header`.
 */
export const BrandAssetKindSchema = z.enum(["icon", "graphic", "screenshot", "header", "page"]);
export type BrandAssetKind = z.infer<typeof BrandAssetKindSchema>;

/**
 * `page`: a picture for an idea page (the Hero's picture and the Image band), uploaded or copied
 * from Images on the page editor's picture picker. Like `header`, it isn't a library: only the
 * page picture routes list, add and delete it (admins only, and never while a page uses it), it
 * is stored without its metadata and with its pixel size, it is served publicly by
 * /api/brand-asset/page/…, and it is never fed to the image model.
 */
export function isLibraryAsset(kind: BrandAssetKind): kind is BrandAssetCategory {
  return BrandAssetCategorySchema.safeParse(kind).success;
}

export const SCREENSHOT_SHOWS_MAX = 200;

export const BrandAssetSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  category: BrandAssetKindSchema,
  /** Bare stored filename (`<uuid>.<ext>`); the full GCS key is reconstructed server-side. */
  filename: z.string().max(300),
  mimeType: z.string().max(60),
  /** User-facing display name (defaults to the uploaded filename). */
  title: z.string().max(200),
  byteSize: z.number().int().nonnegative(),
  /** The file's pixel size, read from its own header at upload. Header, screenshot and page rows only. */
  width: z.number().int().min(1).optional(),
  height: z.number().int().min(1).optional(),
  /** A screenshot's: what it shows, in the brand's own words. Slides that show it carry them, for people who can't see it and for agents. */
  shows: z.string().max(SCREENSHOT_SHOWS_MAX).optional(),
  /** A screenshot's: its names and numbers are made up, so every slide that shows it says so. */
  madeUp: z.boolean().optional(),
  /** Kept where only the brand's own people can open it. Every screenshot a brand that may make carousels adds is; links to earlier ones still open. */
  private: z.boolean().optional(),
  /** A private screenshot's: an image style such as Product noir may show it. Those show it whole, with nothing covered, in images anyone can see. */
  inImages: z.boolean().optional(),
  /** A screenshot's: how many of its pixels across make one of the page's, when its file or the browser that took it said so. */
  density: z.number().min(1).max(4).optional(),
  /** The browser only knows the screen it was on itself, and what it took may have been on another one. */
  densityGuessed: z.boolean().optional(),
  /** A screenshot's: the parts of it a slide can show, by name (CAROUSELS_ENABLED). Vizzy's own notes, which no page is sent. */
  screenMap: ScreenMapSchema.optional(),
  createdAt: z.string(),
});
export type BrandAsset = z.infer<typeof BrandAssetSchema>;

/** Whether an image may show this screenshot: a private one only when somebody has said so. */
export const mayBeInImages = (asset: Pick<BrandAsset, "private" | "inImages">): boolean => !asset.private || asset.inImages === true;

/** The asset as a page gets it, without Vizzy's notes. */
export function assetForPage({ screenMap: _notes, ...asset }: BrandAsset): BrandAsset {
  return asset;
}
