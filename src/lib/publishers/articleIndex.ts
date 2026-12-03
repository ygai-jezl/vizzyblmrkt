import { publisherArticleRef, publisherArticleSource } from "@/lib/search/family";
import { indexFamily, removeFamily, type FamilyDeps } from "@/lib/search/familyIndex";
import { isSearchFamilyIndexEnabled } from "@/lib/search/flags";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Publisher, PublisherArticle } from "@/lib/types/publisher";
import { deletePublisherArticles, publisherArticleIds, type ArticleStoreDeps } from "./articleStore";
import { addArticlesLeft, dropArticlesLeft, readBrandState } from "./brandState";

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

/**
 * removePublisherArticles that never throws: when it fails (a passing failure of the database or
 * the search index), the publisher is kept on the brand's state (articlesLeft) and the daily clean
 * up removes its articles later. Its records are the brand's own and keyed by the publisher's id,
 * so nothing else ever shows them meanwhile.
 */
export async function removePublisherArticlesOrLater(ctx: TenantContext, publisherId: string, deps: ArticleStoreDeps & FamilyDeps = {}): Promise<void> {
  try {
    await removePublisherArticles(ctx, publisherId, deps);
  } catch (err) {
    console.warn(`[publishers] ${ctx.tenantId}/${publisherId} articles not removed yet: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    await addArticlesLeft(ctx, publisherId, deps).catch(() => undefined);
  }
}

/**
 * The daily clean up's part for publisher articles: the articles of publishers stopped while they
 * couldn't be removed (articlesLeft) go now, with their entries in brand search, whatever any switch
 * says. A publisher that still exists (Stop watching failed after it was listed) keeps its articles
 * and leaves the list. Returns how many publishers' articles went.
 */
export async function cleanArticlesLeft(ctx: TenantContext, deps: ArticleStoreDeps & FamilyDeps = {}): Promise<number> {
  const left = (await readBrandState(ctx, deps))?.articlesLeft ?? [];
  const done: string[] = [];
  let removed = 0;
  for (const id of left) {
    try {
      // Still watched: its articles stay. A look that fails throws, so the id stays for next time.
      if (await forTenant(ctx, deps.db).publishers.getById(id)) {
        done.push(id);
        continue;
      }
      await removePublisherArticles(ctx, id, deps);
      done.push(id);
      removed += 1;
    } catch (err) {
      console.warn(`[publishers] ${ctx.tenantId}/${id} articles still not removed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }
  await dropArticlesLeft(ctx, done, deps);
  return removed;
}
