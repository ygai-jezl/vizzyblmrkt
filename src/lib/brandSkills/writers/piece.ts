import { channelLabel } from "@/lib/content/channels";
import type { BrandSkillJob } from "@/lib/types/brandSkill";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";

/** What the skill pick is told about a piece in a content workflow (BRAND_SKILLS_WRITERS_ENABLED). Pure. */

/** The job a piece belongs to, or null for one no writer drafts on its own (a step, or an eBook, which has its own studio). */
export function jobOfNode(node: Pick<ContentNode, "type" | "channel">): BrandSkillJob | null {
  if (node.type === "trigger" || node.type === "wait" || node.type === "condition" || node.channel === "ebook") return null;
  if (node.type === "email") return "emails";
  if (node.channel === "newsletter") return "newsletters";
  return node.channel === "blog" ? "articles" : "posts";
}

/** The article itself, the one piece with a brief and an outline of its own. */
export const isArticle = (node: Pick<ContentNode, "type" | "channel">) => node.type === "hub" && node.channel === "blog";

/**
 * The piece in words: only what a person or Vizzy asked for, never what a writer made, so writing
 * the same brief again finds the same pick, and an article's outline and its text share one. An
 * issue of the brand's newsletter often has no brief: what it is about is the clippings saved for it.
 */
export function aboutNode(plan: Pick<ContentPlan, "name" | "scope" | "strategy" | "blog">, node: Pick<ContentNode, "type" | "channel" | "role" | "brief">, clippings = ""): string {
  const said: Array<[string, string | null | undefined]> = [
    ["For", plan.name],
    ["Aim", plan.strategy.objective.replace(/_/g, " ")],
    ["Question it answers", isArticle(node) ? plan.blog?.primaryQuestion : ""],
    ["Brief", node.brief],
    ["Angle", plan.scope.spark],
    ["Saved for it", clippings],
  ];
  return [`${node.role}, ${channelLabel(node.channel)}.`, ...said.flatMap(([what, words]) => (words?.trim() ? [`${what}: ${words.trim()}`] : []))].join("\n");
}
