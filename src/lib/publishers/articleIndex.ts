import { publisherArticleRef, publisherArticleSource } from "@/lib/search/family";
import { indexFamily, removeFamily, type FamilyDeps } from "@/lib/search/familyIndex";
import { isSearchFamilyIndexEnabled } from "@/lib/search/flags";
import type { TenantContext } from "@/lib/tenant/types";
import type { Publisher, PublisherArticle } from "@/lib/types/publisher";
import { deletePublisherArticles, publisherArticleIds, type ArticleStoreDeps } from "./articleStore";

/**
 * Publisher articles in brand search (PUBLISHER_ARTICLES_ENABLED): each one read is kept under its
 * own kind, `publisher` (ref `{publisherId}/{articleId}`), found only when a reader names it, never
 * under `competitor` and never in brand_map_vectors. It follows the switches competitor articles
 * follow: written only with SEARCH_FAMILY_INDEX_ENABLED (and SEARCH_INDEX_ENABLED, which the
 * indexer checks), and removed at once, forced, whatever any switch says.
 */

/** Index one article read (best effort: the read is kept even when this fails). True when its vector was kept. */
export async function indexPublisherArticle(
  ctx: TenantContext,
  p: Pick<Publisher, "id" | "name">,
  a: Pick<PublisherArticle, "id" | "title" | "summary" | "question" | "angle">,
  deps: FamilyDeps = {},
): Promise<boolean> {
  if (!isSearchFamilyIndexEnabled()) return false;
  const src = publisherArticleSource(p, a);
  if (!src) return false;
  return Boolean((await indexFamily(ctx, [src], deps))[0]?.vector);
}

/**
 * Stop watching: a publisher's articles go, and their entries in brand search with them, at once
 * and forced, whatever any switch says. Returns how many records went.
 */
export async function removePublisherArticles(ctx: TenantContext, publisherId: string, deps: ArticleStoreDeps & FamilyDeps = {}): Promise<number> {
  const { all, read } = await publisherArticleIds(ctx, publisherId, deps);
  if (!all.length) return 0;
  // Their entries first, while the records still say which were read.
  await removeFamily(ctx, "publisher", read.map((id) => publisherArticleRef(publisherId, id)), deps);
  return deletePublisherArticles(ctx, publisherId, deps);
}
