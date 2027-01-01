import { getBrandAsset } from "@/lib/admin/brandAssets";
import { folderOf, readBrandAsset } from "@/lib/tenant/brandAssetStore";
import type { TenantContext } from "@/lib/tenant/types";
import { isLibraryAsset, type BrandAsset } from "@/lib/types/brandAsset";
import { densityOf, type OpenPicture, type Picture } from "./crop";
import { uprightSize } from "./draw/images";
import { rememberer } from "./remember";

type Size = { width: number; height: number };

/** Opens a brand's own pictures for its slides, by their ids in Brand: a screenshot, or a graphic or icon. Null for one that's gone, or that no slide could show. */
export const brandPictures =
  (ctx: TenantContext): OpenPicture =>
  async (id) => {
    const asset = await pictureAsset(ctx, id);
    const file = asset && (await readBrandAsset(ctx.tenantId, folderOf(asset), asset.filename));
    const size = file && (await uprightSize(file.bytes).catch(() => null));
    return size ? pictureOf(asset, file.bytes, size) : null;
  };

/** The same pictures without their files, which is all it takes to lay a slide out. */
export const measuredPictures =
  (ctx: TenantContext): OpenPicture =>
  async (id) => {
    const asset = await pictureAsset(ctx, id);
    const size = asset && (await sizeOf(ctx, asset));
    return size ? pictureOf(asset, new Uint8Array(), size) : null;
  };

async function pictureAsset(ctx: TenantContext, id: string): Promise<BrandAsset | null> {
  const asset = await getBrandAsset(ctx, id);
  return asset && isLibraryAsset(asset.category) ? asset : null;
}

const pictureOf = ({ shows: said, screenMap, madeUp, density, densityGuessed }: BrandAsset, image: Uint8Array, size: Size): Picture => {
  // In the brand's words, or else as Vizzy saw it. It's read out to anyone, so never what was said of a screen with somebody's details on it.
  const shows = said || (screenMap && (madeUp || !screenMap.parts.some(({ people }) => people)) ? screenMap.about : undefined);
  return {
    image,
    ...size,
    density: density ?? densityOf(size),
    ...(density && !densityGuessed ? {} : { guessed: true }),
    ...(shows ? { shows } : {}),
    ...(madeUp ? { madeUp: true } : {}),
  };
};

/** A file never changes under its name, so it's opened once to see whether a slide can show it, and how large it is. */
const sizes = rememberer<Size | null>(500);

/** A private screenshot was opened when it came in, and its size kept. */
async function sizeOf(ctx: TenantContext, asset: BrandAsset): Promise<Size | null> {
  const { private: checked, width, height, filename } = asset;
  if (checked && width && height) return { width, height };
  return sizes(`${ctx.tenantId}/${filename}`, async () => {
    const file = await readBrandAsset(ctx.tenantId, folderOf(asset), filename);
    return file ? { keep: await uprightSize(file.bytes).catch(() => null) } : null;
  });
}
