import { getBrandAsset } from "@/lib/admin/brandAssets";
import { folderOf, readBrandAsset } from "@/lib/tenant/brandAssetStore";
import type { TenantContext } from "@/lib/tenant/types";
import { isLibraryAsset } from "@/lib/types/brandAsset";
import { densityOf } from "./crop";
import { uprightSize } from "./draw/images";
import type { OpenPicture } from "./files";

/** Opens a brand's own pictures for its slides, by their ids in Brand: a screenshot, or a graphic or icon. Null for one that's gone, or that no slide could show. */
export const brandPictures =
  (ctx: TenantContext): OpenPicture =>
  async (id) => {
    const asset = await getBrandAsset(ctx, id);
    if (!asset || !isLibraryAsset(asset.category)) return null;
    const file = await readBrandAsset(ctx.tenantId, folderOf(asset), asset.filename);
    const size = file && (await uprightSize(file.bytes).catch(() => null));
    if (!size) return null;
    return { image: file.bytes, ...size, density: densityOf(size), ...(asset.shows ? { shows: asset.shows } : {}), ...(asset.madeUp ? { madeUp: true } : {}) };
  };
