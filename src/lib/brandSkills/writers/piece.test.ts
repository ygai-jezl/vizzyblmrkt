import { describe, expect, it } from "vitest";
import { ContentPlanSchema, type ContentNode } from "@/lib/types/contentPlan";
import { aboutNode, jobOfNode } from "./piece";

const T = "2020-01-01T00:00:00.000Z";
const plan = (nodes: Record<string, unknown>[] = [], over: Record<string, unknown> = {}) =>
  ContentPlanSchema.parse({ id: "p", tenantId: "t", workspaceId: "w", name: "Spring restock", strategy: { objective: "product_launch" }, scope: { spark: "Monstera is back" }, knowledge: {}, topology: {}, graph: { nodes, edges: [] }, createdAt: T, updatedAt: T, ...over });
const node = (over: Partial<ContentNode>) => ({ id: "n1", type: "spoke", channel: "linkedin", role: "LinkedIn Post", position: { x: 0, y: 0 }, brief: "Say it is back in the 19 cm pot.", ...over }) as ContentNode;

describe("a piece's job", () => {
  it.each([
    ["hub", "blog", "articles"],
    ["spoke", "blog", "articles"],
    ["hub", "newsletter", "newsletters"],
    ["promo_pre", "newsletter", "newsletters"],
    ["email", "email", "emails"],
    ["spoke", "linkedin", "posts"],
    ["promo_post", "x", "posts"],
    ["hub", "ebook", null],
    ["wait", "email", null],
    ["trigger", "email", null],
    ["condition", "email", null],
  ] as const)("%s on %s is %s", (type, channel, job) => expect(jobOfNode({ type, channel })).toBe(job));
});

describe("what the pick reads about a piece", () => {
  it("is what was asked for", () => {
    const about = aboutNode(plan(), node({}));
    for (const words of ["LinkedIn Post", "Spring restock", "product launch", "19 cm pot", "Monstera is back"]) expect(about).toContain(words);
    expect(about).not.toContain("Question it answers");
    const blog = { primaryQuestion: "How often do you water a monstera?" };
    expect(aboutNode(plan([], { blog }), node({ type: "hub", channel: "blog", role: "Article" }))).toContain("Question it answers: How often do you water a monstera?");
    expect(aboutNode(plan([], { blog }), node({}))).not.toContain("Question it answers");
  });

  it("doesn't change when the piece is written, so the same brief finds the same pick", () => {
    const written = node({ body: "A fresh draft.", subject: "Back in stock", status: "generated" });
    expect(aboutNode(plan(), written)).toBe(aboutNode(plan(), node({})));
  });
});
