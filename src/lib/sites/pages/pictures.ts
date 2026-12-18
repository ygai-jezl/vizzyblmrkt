import { brandAssetPublicUrl } from "@/lib/content/brandKit";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { pictureIdsOf, type PageDraft } from "../blocks/schema";
import type { PagePictures } from "../blocks/pictures";

/**
 * The page pictures these drafts hold, by id, read from the brand's own page pictures alone
 * (`brand_assets`, kind `page`): an id that isn't one of them (another brand's, a library icon, or a
 * picture deleted since) is left out, so the page draws without it.
 */
export async function pagePictures(ctx: TenantContext, drafts: readonly PageDraft[], deps: { db?: FirestoreLike } = {}): Promise<PagePictures> {
  return (await lookUpPagePictures(ctx, drafts, deps)).pictures;
}

/**
 * As pagePictures, and which ids are surely not one of the brand's page pictures (`gone`: read, and
 * not there or not a page picture). An id whose read failed is in neither, so a brief error never
 * reads as a deleted picture.
 */
export async function lookUpPagePictures(ctx: TenantContext, drafts: readonly PageDraft[], deps: { db?: FirestoreLike } = {}): Promise<{ pictures: PagePictures; gone: string[] }> {
  const ids = [...new Set(drafts.flatMap(pictureIdsOf))];
  if (ids.length === 0) return { pictures: {}, gone: [] };
  const repo = forTenant(ctx, deps.db);
  // Each read: { row } when it answered (row null when there's no such picture), null when it failed.
  const reads = await Promise.all(ids.map((id) => repo.brandAssets.getById(id).then((row) => ({ row }), () => null)));
  const pictures: PagePictures = {};
  const gone: string[] = [];
  reads.forEach((read, i) => {
    if (!read) return;
    const row = read.row;
    if (!row || row.category !== "page" || !row.width || !row.height) {
      gone.push(ids[i]!);
      return;
    }
    pictures[row.id] = { src: brandAssetPublicUrl(ctx.tenantId, "page", row.filename), width: row.width, height: row.height, byteSize: row.byteSize };
  });
  return { pictures, gone };
}
