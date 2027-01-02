import { channelLabel } from "@/lib/content/channels";
import { PRESS_RELEASE_CHANNEL } from "@/lib/pressReleases/kind";
import type { BrandSkillJob } from "@/lib/types/brandSkill";
import type { ContentNode, ContentPlan } from "@/lib/types/contentPlan";

/** What the skill pick is told about a piece (BRAND_SKILLS_WRITERS_ENABLED): one in a content workflow, an email outside one, or an intro. Pure. */

/** The job a piece belongs to, or null for one no writer drafts on its own (a step, or an eBook, which has its own studio). */
export function jobOfNode(node: Pick<ContentNode, "type" | "channel">): BrandSkillJob | null {
  if (node.type === "trigger" || node.type === "wait" || node.type === "condition" || node.channel === "ebook") return null;
  if (node.type === "email") return "emails";
  if (node.channel === "newsletter") return "newsletters";
  // A press release goes by the skills a brand keeps for articles.
  return node.channel === "blog" || node.channel === PRESS_RELEASE_CHANNEL ? "articles" : "posts";
}

/** The article itself, the one piece with a brief and an outline of its own. */
export const isArticle = (node: Pick<ContentNode, "type" | "channel">) => node.type === "hub" && node.channel === "blog";

/** The most a newsletter issue's clippings can add to that. */
export const CLIPPINGS_CHARS = 1_500;

/**
 * The piece in words: only what a person or Vizzy asked for, never what a writer made, so writing
 * the same brief again finds the same pick, and an article's outline and its text share one. An
 * issue of the brand's newsletter often has no brief: what it is about is the clippings saved for it.
 */
export function aboutNode(plan: Pick<ContentPlan, "name" | "scope" | "strategy" | "blog">, node: Pick<ContentNode, "type" | "channel" | "role" | "brief">, clippings = ""): string {
  return inWords(node.channel === PRESS_RELEASE_CHANNEL ? `${node.role}.` : `${node.role}, ${channelLabel(node.channel)}.`, [
    ["For", plan.name],
    ["Aim", plan.strategy.objective.replace(/_/g, " ")],
    ["Question it answers", isArticle(node) ? plan.blog?.primaryQuestion : ""],
    ["Brief", node.brief, 2_000],
    ["Saved for it", clippings, CLIPPINGS_CHARS],
    ["Angle", plan.scope.spark, 4_000],
  ]);
}

/** The carousel on a LinkedIn post (CAROUSELS_ENABLED): what was asked for, and the post it goes with, by its brief. A post somebody wrote themselves has none, so there its words say what it is about. */
export const aboutCarousel = (plan: Pick<ContentPlan, "name" | "scope" | "strategy">, node: Pick<ContentNode, "brief" | "body">, ask: string): string =>
  inWords("A LinkedIn carousel: the slides that go with a social post on LinkedIn.", [
    ["For", plan.name],
    ["Aim", plan.strategy.objective.replace(/_/g, " ")],
    ["Asked for", ask, 1_500],
    ["The post", node.brief?.trim() || node.body, 2_000],
    ["Angle", plan.scope.spark, 3_000],
  ]);

type Said = readonly [what: string, words: string | null | undefined, most?: number];
/** Each part has its own limit, the brief and the angle in full, so a long one never pushes another out of what the pick reads. */
const inWords = (is: string, said: readonly Said[]): string => [is, ...said.flatMap(([what, words, most = 300]) => (words?.trim() ? [`${what}: ${words.trim().slice(0, most)}`] : []))].join("\n");

/** An email written on its own: one off to a waitlist, an invite, or a launch's welcome email (`step`, its place in the journey). */
export const aboutEmail = (e: { what: string; launch: string; step?: string; brief: string }): string => inWords(e.what, [["For", e.launch], ["This email", e.step], ["Brief", e.brief, 4_000]]);

/** One email of a connected product's journey. What each is for tells a reminder from a welcome, which the brief for the whole journey can't. */
export const aboutJourneyEmail = (e: { product: string; label: string; purpose: string; n: number; of: number; brief: string }): string =>
  inWords(`Email ${e.n} of ${e.of} in a journey for people who use a product.`, [["Product", e.product], ["This email", e.label], ["Its job", e.purpose, 600], ["Brief for the whole journey", e.brief, 1_000]]);

/** A first intro to an investor. Never who it is to by name: their firm and its records are what a skill goes by. */
export const aboutIntro = (i: { channel: "email" | "linkedin"; viaSomeone: boolean; firm: string; fund: readonly string[]; deck: string }): string =>
  inWords(`A first intro to an investor, ${i.channel === "linkedin" ? "as a LinkedIn connection note" : "by email"}${i.viaSomeone ? ", sent to someone who can introduce the founder" : ""}.`, [
    ["Their firm", i.firm],
    ["About the fund", i.fund.join("; "), 1_500],
    ["Deck", i.deck],
  ]);
