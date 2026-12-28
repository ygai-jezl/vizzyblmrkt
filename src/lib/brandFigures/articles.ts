import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_FIGURE_LIMITS } from "@/lib/types/brandFigure";
import { asWriterFigures } from "./forWriting";
import type { OwnStated } from "./render";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import { movedByHand, respelled, stillStated } from "./stated";
import { figureKey, listFigures, type FigureDeps } from "./store";
import { figureNumber } from "./words";

/** A plan's blog article, when it has one. */
export const blogHubOf = (plan: Partial<Pick<ContentPlan, "graph">>): ContentNode | undefined => plan.graph?.nodes.find((n) => n.type === "hub" && n.channel === "blog");

type Article = Pick<ContentNode, "body" | "blog"> | null | undefined;

const soft = (err: unknown) => console.warn(`[brand-figures] an article's figures couldn't be listed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);

/**
 * What an article states as its words are now: a figure a person took out is gone from its record,
 * and one they moved to another month themselves is that month's, withdrawn since or not. Worked out each time it is asked,
 * as an open page can save its own older copy of the record. Reads the brand's figures only when a
 * line isn't as code wrote it. Null when it states none; throws when they can't be read.
 */
export async function statedNow(ctx: TenantContext, article: Pick<ContentNode, "body" | "blog">, deps: FigureDeps = {}): Promise<OwnStated | null> {
  if (!article.blog?.ownFigures) return null;
  const language = article.blog.language || "en";
  const stated = respelled(article.body, article.blog.ownFigures, language);
  if (stated.lines.every((l) => article.body.includes(l.text))) return stillStated(article.body, stated, language);
  const all = await listFigures(ctx, deps);
  const months = new Map(
    stated.figures.map((f) => {
      const was = all.find((x) => x.id === f.id);
      const others = was ? all.filter((x) => figureKey(x) === figureKey(was) && (x.id !== f.id || figureNumber(x, language) !== f.said)) : [];
      return [f.id, asWriterFigures(others.sort((a, b) => b.period.to.localeCompare(a.period.to)))];
    }),
  );
  return stillStated(article.body, movedByHand(article.body, stated, language, months), language);
}

/**
 * Keep each figure's list of the articles that state it in step with one article: after it is
 * written, checked, refreshed or restored, and when it is deleted (`after` null). Soft, as the
 * article is saved already and its own record (`blog.ownFigures`) is what checks read. Whatever the
 * switch says: an article that states a figure stays listed on it until it no longer does.
 */
export async function keepArticleFigures(
  ctx: TenantContext,
  a: { plan: Pick<ContentPlan, "id" | "workspaceId" | "name" | "blog">; before: Article; after: Article },
  deps: FigureDeps = {},
): Promise<void> {
  const article = a.after;
  const now = article
    ? await statedNow(ctx, article, deps).catch((err) => {
        soft(err);
        return stillStated(article.body, article.blog?.ownFigures, article.blog?.language || "en");
      })
    : null;
  const after = new Set((now?.figures ?? []).map((f) => f.id));
  const ids = new Set([...(a.before?.blog?.ownFigures?.figures ?? []).map((f) => f.id), ...after]);
  if (!ids.size) return;
  const ref = `${a.plan.workspaceId}/${a.plan.id}`;
  const title = (a.plan.name.trim() || a.plan.blog?.primaryQuestion.trim() || "An article").slice(0, BRAND_FIGURE_LIMITS.MAX_ARTICLE_TITLE);
  const at = (deps.now?.() ?? new Date()).toISOString();
  const repo = forTenant(ctx, deps.db).brandFigures;
  await Promise.all(
    [...ids].map((id) =>
      repo
        .claim(id, ({ articles }) => {
          const was = articles.find((x) => x.ref === ref);
          if (!after.has(id)) return was ? { articles: articles.filter((x) => x !== was) } : null;
          if (was?.title === title) return null;
          return { articles: [...articles.filter((x) => x !== was), { ref, title, at: was?.at ?? at }].slice(-BRAND_FIGURE_LIMITS.MAX_ARTICLES) };
        })
        .catch(soft),
    ),
  );
}

/** A deleted programme's articles state nothing any more, so none of them keeps another figure waiting. Soft, like the one above. */
export async function forgetWorkspaceArticles(ctx: TenantContext, workspaceId: string, deps: FigureDeps = {}): Promise<void> {
  const theirs = (f: { ref: string }) => f.ref.startsWith(`${workspaceId}/`);
  const repo = forTenant(ctx, deps.db).brandFigures;
  const stated = await listFigures(ctx, deps).catch((err) => (soft(err), []));
  await Promise.all(
    stated
      .filter((f) => f.articles.some(theirs))
      .map((f) => repo.claim(f.id, ({ articles }) => (articles.some(theirs) ? { articles: articles.filter((a) => !theirs(a)) } : null)).catch(soft)),
  );
}
