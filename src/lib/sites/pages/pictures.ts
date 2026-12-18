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
  const ids = [...new Set(drafts.flatMap(pictureIdsOf))];
  if (ids.length === 0) return {};
  const repo = forTenant(ctx, deps.db);
  const rows = await Promise.all(ids.map((id) => repo.brandAssets.getById(id).catch(() => null)));
  const out: PagePictures = {};
  for (const row of rows) {
    if (!row || row.category !== "page" || !row.width || !row.height) continue;
    out[row.id] = { src: brandAssetPublicUrl(ctx.tenantId, "page", row.filename), width: row.width, height: row.height, byteSize: row.byteSize };
  }
  return out;
}
