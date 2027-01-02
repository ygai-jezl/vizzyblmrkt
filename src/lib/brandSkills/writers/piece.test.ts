import { describe, expect, it } from "vitest";
import { ContentPlanSchema, type ContentNode } from "@/lib/types/contentPlan";
import { aboutEmail, aboutIntro, aboutJourneyEmail, aboutNode, jobOfNode } from "./piece";

const T = "2020-01-01T00:00:00.000Z";
const plan = (nodes: Record<string, unknown>[] = [], over: Record<string, unknown> = {}) =>
  ContentPlanSchema.parse({ id: "p", tenantId: "t", workspaceId: "w", name: "Spring restock", strategy: { objective: "product_launch" }, scope: { spark: "Monstera is back" }, knowledge: {}, topology: {}, graph: { nodes, edges: [] }, createdAt: T, updatedAt: T, ...over });
const node = (over: Partial<ContentNode>) => ({ id: "n1", type: "spoke", channel: "linkedin", role: "LinkedIn Post", position: { x: 0, y: 0 }, brief: "Say it is back in the 19 cm pot.", ...over }) as ContentNode;

describe("a piece's job", () => {
  it.each([
    ["hub", "blog", "articles"],
    ["spoke", "blog", "articles"],
    ["hub", "press_release", "articles"],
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
    expect(aboutNode(plan(), node({ type: "hub", channel: "press_release", role: "Press release" }))).toMatch(/^Press release\.\n/);
  });

  it("doesn't change when the piece is written, so the same brief finds the same pick", () => {
    const written = node({ body: "A fresh draft.", subject: "Back in stock", status: "generated" });
    expect(aboutNode(plan(), written)).toBe(aboutNode(plan(), node({})));
  });
});

describe("what the pick reads about an email or an intro no workflow holds", () => {
  it("is what was asked for, each part to its own limit, with nothing said of a part left empty", () => {
    expect(aboutEmail({ what: "A one-off email to a waitlist.", launch: "Meadow Clinic", brief: "Flu clinic opens" })).toBe("A one-off email to a waitlist.\nFor: Meadow Clinic\nBrief: Flu clinic opens");
    expect(aboutEmail({ what: "Email 1 of 3.", launch: "x".repeat(900), step: "Reminder to book", brief: "The end" })).toMatch(/\nFor: x{300}\nThis email: Reminder to book\nBrief: The end$/);
    expect(aboutEmail({ what: "An email.", launch: "", brief: " " })).toBe("An email.");
  });

  it("says what each of a journey's emails is for, which the one brief can't", () => {
    const of = (n: number, purpose: string) => aboutJourneyEmail({ product: "Sandbox", label: `Email ${n}`, purpose, n, of: 2, brief: "Warm" });
    expect(of(1, "Welcome them")).toContain("Email 1 of 2 in a journey for people who use a product.\nProduct: Sandbox\nThis email: Email 1\nIts job: Welcome them\nBrief for the whole journey: Warm");
    expect(of(2, "Nudge them")).toContain("Its job: Nudge them");
  });

  it("says how an intro goes and who reads it, by their firm", () => {
    const intro = { channel: "email" as const, viaSomeone: false, firm: "Meadow Seed Fund", fund: ["Invests at: Seed", "Sectors: Health"], deck: "Seed deck" };
    expect(aboutIntro(intro)).toBe("A first intro to an investor, by email.\nTheir firm: Meadow Seed Fund\nAbout the fund: Invests at: Seed; Sectors: Health\nDeck: Seed deck");
    expect(aboutIntro({ ...intro, channel: "linkedin", viaSomeone: true, firm: "", fund: [], deck: "" })).toBe("A first intro to an investor, as a LinkedIn connection note, sent to someone who can introduce the founder.");
  });
});
