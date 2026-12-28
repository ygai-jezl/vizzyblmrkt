import type { ContentNode } from "@/lib/types/contentPlan";
import { outlineArticle } from "./outline";

/**
 * What a blog article's hero is made for: its H1, else the meta title, else the node's label.
 * An H1 that states one of the brand's own figures is left out: an image can't say whose number it
 * is, and doesn't change when the figure does. Client-safe, so the hero card can say when the title
 * has changed since the hero was made.
 */
export function heroTitle(node: Pick<ContentNode, "body" | "blog" | "role">): string {
  const counted = node.blog?.ownFigures?.lines.some((l) => /^\s{0,3}#\s/.test(l.text) && node.body.includes(l.text));
  const h1 = counted ? "" : outlineArticle(node.body).title?.trim();
  return (h1 || node.blog?.metaTitle?.trim() || node.role).replace(/\s+/g, " ").slice(0, 200);
}
