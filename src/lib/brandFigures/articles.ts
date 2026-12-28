import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_FIGURE_LIMITS } from "@/lib/types/brandFigure";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";
import { stillStated } from "./stated";
import type { FigureDeps } from "./store";

/** A plan's blog article, when it has one. */
export const blogHubOf = (plan: Partial<Pick<ContentPlan, "graph">>): ContentNode | undefined => plan.graph?.nodes.find((n) => n.type === "hub" && n.channel === "blog");

type Article = Pick<ContentNode, "body" | "blog"> | null | undefined;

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
  const now = a.after ? stillStated(a.after.body, a.after.blog?.ownFigures, a.after.blog?.language || "en") : null;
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
        .catch((err) => console.warn(`[brand-figures] an article's figures couldn't be listed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`)),
    ),
  );
}
