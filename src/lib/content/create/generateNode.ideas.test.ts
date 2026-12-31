import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agents/gemini", async (importOriginal) => ({ ...(await importOriginal<object>()), generateText: vi.fn() }));
vi.mock("@/lib/tenant", async (importOriginal) => ({ ...(await importOriginal<object>()), getTenantById: vi.fn(async () => ({ tenantName: "Acme" })) }));

import { generateText } from "@/lib/agents/gemini";
import { checkPlanBlogFacts } from "@/lib/content/blog/hubActions";
import { SAMPLE_BRIEF } from "@/lib/content/blog/testing/sampleArticle";
import { mergeOffer } from "@/lib/ideas/offer";
import { madeUp } from "@/lib/ideas/testing/sevenIdeas";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { BlogArticleMetaSchema, ContentPlanSchema, type ContentNode, type ContentPlan } from "@/lib/types/contentPlan";
import { generateNode } from "./generateNode";

// Whoever writes about the brand has its own ideas as facts, and so does the check that follows
// (IDEA_OFFER_ENABLED): without them a price it wrote would be taken out as nobody's.

const ctx: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_1", role: "admin" };
const BISCUITS = "- Vegan dog biscuits (being tested: people can join its waiting list, and it may not be on sale yet). What it is: Biscuits for dogs, baked with peas and oats.";
const NOW = "2026-12-20T10:00:00.000Z";
const asked = vi.mocked(generateText);
const noRag = vi.fn(async () => null);
const noExamples = vi.fn(async () => null) as never;

let db: FakeFirestore;

const node = (over: Partial<ContentNode>): ContentNode =>
  ({ id: "n1", type: "hub", channel: "newsletter", role: "Hub", position: { x: 0, y: 0 }, brief: "Say what we make.", body: "", placeholderValues: {}, status: "empty", warnings: [], subjectVariants: [], ...over }) as ContentNode;
const planOf = (nodes: ContentNode[], over: Partial<ContentPlan> = {}): ContentPlan =>
  ContentPlanSchema.parse({
    id: "p1", tenantId: ctx.tenantId, workspaceId: "ws1", name: "Biscuits", status: "generating",
    strategy: { objective: "newsletter_signups" }, scope: { topics: [], spark: "Dogs eat plants too." }, knowledge: { proofAssets: ["Baked in Leeds"] },
    topology: { hubChannel: "newsletter", spokeChannels: ["x"] }, graph: { nodes, edges: [] }, createdAt: NOW, updatedAt: NOW, ...over,
  });
const write = (n: ContentNode, p = planOf([n]), more = {}, draftBlog?: unknown) =>
  generateNode({ ctx, workspaceId: "ws1", plan: p, node: n, db, ...more }, noRag as never, noExamples, draftBlog as never);
const lastPrompt = () => String(asked.mock.calls.at(-1)?.[0] ?? "");

beforeEach(() => {
  db = new FakeFirestore();
  const { name, offer } = madeUp("biscuits");
  db.seed("campaigns", "biscuits", { id: "biscuits", tenantId: ctx.tenantId, waitlistName: name, createdAt: NOW, idea: { status: "testing", offer: mergeOffer(undefined, offer, { userId: "usr_1", nowIso: NOW }) } } as never);
  asked.mockReset();
  asked.mockResolvedValue(JSON.stringify({ title: "T", subject: "S", body: "Biscuits for dogs." }));
  vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
  vi.stubEnv("IDEA_OFFER_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

const hub = node({ id: "hub", body: "A pillar about biscuits.", status: "generated" });
const POST = node({ id: "s1", type: "spoke", channel: "x", role: "Spoke" });
const EMAIL = node({ id: "e1", type: "email", role: "Email 1" });
const ISSUE = { newsletterName: "Acme weekly", clippings: "", titles: "Biscuits" };
const PIECES = [
  ["a hub", () => write(node({ id: "hub" }))],
  ["a post", () => write(POST, planOf([hub, POST]))],
  ["an email", () => write(EMAIL, planOf([EMAIL], { strategy: { objective: "email_sequence", sequenceType: "welcome" } as never }))],
  ["a newsletter", () => write(node({ id: "hub" }), undefined, { issue: ISSUE })],
] as const;

describe("what a writer is told of the brand's ideas", () => {
  it.each(PIECES)("%s is told what each is, its price and its proof, and the draft says it read them", async (_name, run) => {
    const patch = await run();
    const prompt = lastPrompt();
    expect(prompt).toContain(BISCUITS);
    expect(prompt).toContain("What it costs: £12 a box. What it can prove: vegan (Every ingredient is a plant");
    // The operator's proof stays, in its own place before them.
    expect(prompt.indexOf("Baked in Leeds")).toBeGreaterThan(-1);
    expect(prompt.indexOf("Baked in Leeds")).toBeLessThan(prompt.indexOf("<brand_ideas>"));
    // What a yes is stays inside the team.
    expect(prompt).not.toContain(madeUp("biscuits").offer.yes!.words);
    expect(patch.madeBy!.sources).toEqual(expect.arrayContaining(["proof", "ideas"]));
  });

  it.each(PIECES)("%s reads as it did while the switch is off, whatever the idea holds", async (_name, run) => {
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    const patch = await run();
    const withIdea = lastPrompt();
    db = new FakeFirestore();
    await run();
    expect(lastPrompt()).toBe(withIdea);
    expect(withIdea).not.toMatch(/brand_ideas|peas and oats/);
    expect(patch.madeBy!.sources).not.toContain("ideas");
  });

  it("reads nothing of theirs for a brand with no idea out yet, and still writes when they can't be read, and says so", async () => {
    db = new FakeFirestore();
    expect((await write(node({ id: "hub" }))).madeBy!.sources).not.toContain("ideas");
    expect(lastPrompt()).not.toContain("brand_ideas");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(db, "collection").mockImplementation(() => {
      throw new Error("unavailable");
    });
    for (const [name, run] of PIECES) {
      const patch = await run();
      expect(patch, name).toMatchObject({ status: "generated" });
      expect(patch.warnings, name).toContain("ideas_unread");
    }
    expect(warn.mock.calls.flat().join(" ")).toContain("the brand's ideas couldn't be read");
    // Off, nobody is told of ideas they can't see.
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    expect((await write(node({ id: "hub" }))).warnings).not.toContain("ideas_unread");
    warn.mockRestore();
  });
});

describe("an article and the check that follows it", () => {
  const article = (over: Partial<ContentNode> = {}) => node({ id: "hub", channel: "blog", ...over });
  const blogPlan = (n: ContentNode) => planOf([n], { topology: { hubChannel: "blog", spokeChannels: [] } as never, blog: SAMPLE_BRIEF });
  beforeEach(() => vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true"));

  it("hands the article writer the ideas beside the operator's proof", async () => {
    const draftBlog = vi.fn(async (_input: { proofBlock: string }) => ({ body: "# T\n\nText.", meta: BlogArticleMetaSchema.parse({ metaTitle: "T" }), warnings: [], report: {}, promptId: "content.blog_draft" }));
    const n = article();
    const patch = await write(n, blogPlan(n), {}, draftBlog);
    const { proofBlock } = draftBlog.mock.calls[0]![0];
    expect(proofBlock).toContain("Baked in Leeds");
    expect(proofBlock).toContain(BISCUITS);
    expect(patch.madeBy!.sources).toEqual(expect.arrayContaining(["proof", "ideas"]));
  });

  it("doesn't check an article while the ideas can't be read, as it would call the brand's own price wrong", async () => {
    const n = article({ body: "# T\n\nA box costs £12.", status: "generated" });
    const generate = vi.fn(async (_prompt: string) => "OK");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = new FakeFirestore();
    const open = down.collection.bind(down);
    vi.spyOn(down, "collection").mockImplementation((name) => {
      if (name === "campaigns") throw new Error("unavailable");
      return open(name);
    });
    const r = await checkPlanBlogFacts(ctx, { workspace: { id: "ws1", name: "Acme", audience: null }, plan: blogPlan(n), nodeId: "hub" }, { db: down, generate, retrieve: (async () => null) as never, now: () => new Date(NOW) });
    expect(r).toEqual({ ok: false, status: 502, error: "check_unavailable" });
    expect(generate).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("knows the price an article gives as the brand's own, and only while the switch is on", async () => {
    const body = "# What do vegan dog biscuits cost?\n\nA box of our vegan dog biscuits costs £12.";
    const check = async () => {
      const n = article({ body, status: "generated" });
      const plan = blogPlan(n);
      db.seed("workspaces/ws1/content_plans", plan.id, plan as never);
      const generate = vi.fn(async (_prompt: string) => "OK");
      const r = await checkPlanBlogFacts(ctx, { workspace: { id: "ws1", name: "Acme", audience: null }, plan, nodeId: "hub" }, { db, generate, retrieve: (async () => null) as never, now: () => new Date(NOW) });
      expect(r).toMatchObject({ ok: true, checked: true });
      const saved = (db.raw("workspaces/ws1/content_plans", "p1")!.graph as ContentPlan["graph"]).nodes[0]!;
      return { prompt: generate.mock.calls[0]![0], unsupported: saved.blog!.unsupportedFigures };
    };
    const on = await check();
    expect(on.prompt).toContain(BISCUITS);
    expect(on.unsupported).toEqual([]);
    vi.stubEnv("IDEA_OFFER_ENABLED", "");
    const off = await check();
    expect(off.prompt).not.toContain("brand_ideas");
    expect(off.unsupported.join(" ")).toContain("12");
  });
});
