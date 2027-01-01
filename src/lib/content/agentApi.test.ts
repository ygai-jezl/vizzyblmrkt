import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { wrenfold } from "@/lib/pressReleases/testing/wrenfold";
import { agentContentContext, agentContentPlan, contentAgentGate } from "./agentApi";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "agent" };
const T = "2026-09-01T00:00:00.000Z";

function world() {
  const db = new FakeFirestore();
  db.seed("workspaces", "ws1", { tenantId: "ten_A", name: "The Weekly Plate", audience: "Busy home cooks", brandVoice: "Warm", createdAt: T });
  db.seed("workspaces", "ws2", { tenantId: "ten_A", name: "Old", archivedAt: T, createdAt: T });
  db.seed("workspaces", "wsB", { tenantId: "ten_B", name: "Not yours", createdAt: T });
  db.seed("workspaces/ws1/content_plans", "p1", {
    id: "p1",
    tenantId: "ten_A",
    workspaceId: "ws1",
    name: "Five 15-minute dinners",
    status: "generating",
    authoredBy: "agent",
    strategy: { objective: "newsletter_signups" },
    scope: {},
    knowledge: {},
    topology: { hubChannel: "newsletter", spokeChannels: ["linkedin"] },
    graph: {
      nodes: [
        { id: "hub", type: "hub", channel: "newsletter", role: "Hub", position: { x: 0, y: 0 }, body: "Hub copy", status: "generated" },
        { id: "s1", type: "spoke", channel: "linkedin", role: "Spoke", position: { x: 1, y: 0 }, body: "", status: "empty" },
      ],
      edges: [],
    },
    createdAt: T,
    updatedAt: T,
  });
  db.seed("workspaces/ws1/templates", "t1", {
    id: "t1", tenantId: "ten_A", workspaceId: "ws1", title: "Hook", body: "x", category: "educate", group: "Hooks", channel: "linkedin", createdAt: T, updatedAt: T,
  });
  return db;
}

afterEach(() => vi.unstubAllEnvs());

describe("content agent API", () => {
  it("is gated by its own flag and the canvas token", () => {
    const req = new Request("https://x.test/api/agent/content/context", { headers: { "x-canvas-context": "nope" } });
    vi.stubEnv("CONTENT_CHAT_AUTHORING_ENABLED", "false");
    expect(contentAgentGate(req)).toMatchObject({ ok: false, result: { status: 503 } });
    vi.stubEnv("CONTENT_CHAT_AUTHORING_ENABLED", "true");
    vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-canvas-key");
    expect(contentAgentGate(req)).toMatchObject({ ok: false, result: { status: 401 } });
  });

  it("lists live programmes (the one in view first) with templates and recent plans — no personal data", async () => {
    const r = await agentContentContext(ctx, { workspaceId: "ws1" }, world());
    const body = r.body as { programmes: Array<Record<string, unknown>>; allowed: Record<string, unknown[]> };
    expect(body.programmes.map((p) => p.id)).toEqual(["ws1"]);
    expect(body.programmes[0]).toMatchObject({
      inView: true,
      hasOwnVoice: true,
      templates: { linkedin: 1 },
      recentPlans: [{ id: "p1", pieces: 2, written: 1, approved: 0, authoredBy: "agent" }],
    });
    expect(body.allowed.hubChannels).toEqual(["newsletter", "blog"]);
    expect(body.allowed.spokeChannels).toContain("linkedin");
    expect(JSON.stringify(r.body)).not.toContain("@");
  });

  it("offers a LinkedIn post on its own only to a brand that may make carousels", async () => {
    const hubs = async () => ((await agentContentContext(ctx, {}, world())).body as { allowed: { hubChannels: string[] } }).allowed.hubChannels;
    vi.stubEnv("CAROUSELS_ENABLED", "true");
    expect(await hubs()).toEqual(["newsletter", "blog", "linkedin"]);
    // Held back to granted brands, and this one isn't one of them.
    vi.stubEnv("GRANTED_ONLY_FEATURES", "carousels");
    expect(await hubs()).toEqual(["newsletter", "blog"]);
  });

  it("offers a press release only to a brand that may write them", async () => {
    const hubs = async () => ((await agentContentContext(ctx, {}, world())).body as { allowed: { hubChannels: string[] } }).allowed.hubChannels;
    vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
    expect(await hubs()).toEqual(["newsletter", "blog", "press_release"]);
    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    expect(await hubs()).toEqual(["newsletter", "blog"]);
  });

  it("offers the brand map's questions to write next, with its chat switch on", async () => {
    const db = world();
    db.seed("brand_maps", "bm_ten_A", {
      tenantId: "ten_A",
      rev: 1,
      identity: { name: "Acme" },
      subjects: [{ id: "sub_aaaaaaaa", name: "Share of voice", questions: [{ id: "q_aaaaaaaa", text: "What is share of voice?", intent: "definition" }] }],
      names: [],
      suggestions: [],
      dismissed: [],
      createdAt: T,
      updatedAt: T,
    });
    expect(((await agentContentContext(ctx, {}, db)).body as Record<string, unknown>).brandMap).toBeUndefined();
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_CHAT_ENABLED", "true");
    vi.stubEnv("CREATE_BLOG_BRAND_MAP_ENABLED", "true");
    expect(((await agentContentContext(ctx, {}, db)).body as Record<string, unknown>).brandMap).toEqual({
      statesKnown: false,
      subjects: [{ id: "sub_aaaaaaaa", name: "Share of voice", questions: [{ id: "q_aaaaaaaa", text: "What is share of voice?" }] }],
    });
    vi.stubEnv("BRAND_MAP_PAGES_ENABLED", "true");
    expect(((await agentContentContext(ctx, {}, db)).body as { brandMap: { subjects: Array<{ questions: unknown[] }> } }).brandMap.subjects[0]!.questions).toEqual([
      { id: "q_aaaaaaaa", text: "What is share of voice?", state: "open" },
    ]);
  });

  it("shows one plan's pieces, and nothing from another tenant", async () => {
    const db = world();
    const r = await agentContentPlan(ctx, "ws1", "p1", db);
    expect(r.status).toBe(200);
    expect((r.body as { pieces: Array<{ id: string; status: string }> }).pieces.map((p) => `${p.id}:${p.status}`)).toEqual([
      "hub:generated",
      "s1:empty",
    ]);
    expect((await agentContentPlan(ctx, "wsB", "p1", db)).status).toBe(404);
    expect((await agentContentPlan(ctx, "ws1", "missing", db)).status).toBe(404);
  });

  it("reads what a post's carousel says, slide by slide, and what each slide still needs", async () => {
    const db = world();
    const slides = [
      { id: "a", kind: "cover", headline: "Dinner in\n*15 minutes*", line: "Five to try this week.", corner: "", alt: "A pan of lemon pasta" },
      { id: "b", kind: "phone", headline: "", cut: undefined },
      { id: "c", kind: "numbers", title: "Quick", figures: [{ value: "5", label: "dinners", source: "This week's plan" }] },
    ];
    const plan = db.raw("workspaces/ws1/content_plans", "p1") as { graph: { nodes: Array<Record<string, unknown>> } };
    const withCarousel = (carousel: unknown, carouselSkills?: unknown) => db.seed("workspaces/ws1/content_plans", "p1", { ...plan, graph: { ...plan.graph, nodes: plan.graph.nodes.map((n) => (n.id === "s1" ? { ...n, carousel, carouselSkills } : n)) } });
    const pieces = async () => ((await agentContentPlan(ctx, "ws1", "p1", db)).body as { pieces: Array<Record<string, unknown>> }).pieces;
    withCarousel({ version: 3, title: "Five quick dinners", slides, firstComment: "The recipes are on our site." });
    expect((await pieces())[1]).not.toHaveProperty("carousel");

    vi.stubEnv("CAROUSELS_ENABLED", "true");
    const [hub, post] = await pieces();
    expect(hub).not.toHaveProperty("carousel");
    expect(post!.carousel).toEqual({
      name: "Five quick dinners",
      slides: [
        { number: 1, kind: "cover", words: ["Dinner in 15 minutes", "Five to try this week."], shows: "A pan of lemon pasta", stillNeeds: [] },
        { number: 2, kind: "phone", words: [], shows: null, stillNeeds: ["picture"] },
        { number: 3, kind: "numbers", words: ["Quick", "5 dinners"], shows: null, stillNeeds: [] },
      ],
      firstComment: "The recipes are on our site.",
    });
    // Which of the brand's skills its words follow, by our record, while writers follow skills.
    withCarousel({ version: 3, title: "Five quick dinners", slides: slides.slice(0, 1) }, { used: [{ skillId: `bs_${"1".repeat(32)}`, version: 1, name: "Recipe posts" }] });
    expect((await pieces())[1]!.carousel).not.toHaveProperty("followedSkills");
    vi.stubEnv("BRAND_SKILLS_ENABLED", "true");
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "true");
    expect((await pieces())[1]!.carousel).toMatchObject({ followedSkills: ["Recipe posts"] });
    // Somebody took every slide away: the post has no carousel.
    withCarousel({ version: 4, title: "Five quick dinners", slides: [] });
    expect((await pieces())[1]).not.toHaveProperty("carousel");
  });

  it("reads a press release whole, with what is left to do on it", async () => {
    const db = world();
    vi.useFakeTimers({ now: new Date("2027-02-04T09:00:00.000Z"), toFake: ["Date"] });
    const plan = db.raw("workspaces/ws1/content_plans", "p1")!;
    const [hub] = (plan as { graph: { nodes: object[] } }).graph.nodes;
    const release = wrenfold({ blocks: [{ ...wrenfold().blocks[0]!, agreed: null } as never], unsure: ["12"] });
    const body = `${"A long release. ".repeat(200)}The end.`;
    const keep = (node: object) => db.seed("workspaces/ws1/content_plans", "p1", { ...plan, topology: { hubChannel: "press_release" }, graph: { nodes: [{ ...hub, channel: "press_release", body, ...node }], edges: [] } });
    const piece = async () => ((await agentContentPlan(ctx, "ws1", "p1", db)).body as { pieces: Array<Record<string, unknown>> }).pieces[0]!;
    keep({ release });
    expect(await piece()).toMatchObject({
      body,
      release: { toDo: ["Ida Marsh hasn't agreed to this quote yet."], look: [expect.stringContaining("Check “in 12 villages”."), "The first line says 3 February, which has passed."] },
    });
    // One this copy of the app can't read the parts of still has its words.
    keep({});
    expect(await piece()).toMatchObject({ body });
    expect(await piece()).not.toHaveProperty("release");
    vi.useRealTimers();
  });

  it("gives a live blog article's true dates with true dates on, and nothing more with them off", async () => {
    const db = world();
    db.seed("workspaces/ws1/content_plans", "pb", {
      id: "pb",
      tenantId: "ten_A",
      workspaceId: "ws1",
      name: "Aligners",
      status: "ready",
      authoredBy: "human",
      strategy: { objective: "brand_visibility" },
      scope: {},
      knowledge: {},
      topology: { hubChannel: "blog", spokeChannels: [] },
      graph: {
        nodes: [
          {
            id: "hub",
            type: "hub",
            channel: "blog",
            role: "Hub",
            position: { x: 0, y: 0 },
            body: "# How long do aligner results last?",
            status: "approved",
            blog: {
              live: { url: "https://clinic.example/blog/aligners", at: "2026-11-02T09:00:00.000Z", by: "check" },
              dates: { published: { at: "2026-11-01", source: "page" }, updated: { at: "2026-11-20T10:00:00.000Z", source: "page" } },
            },
          },
        ],
        edges: [],
      },
      createdAt: T,
      updatedAt: T,
    });
    const hub = async () => ((await agentContentPlan(ctx, "ws1", "pb", db)).body as { pieces: Array<Record<string, unknown>> }).pieces[0]!;
    expect(await hub()).not.toHaveProperty("published");
    vi.stubEnv("BLOG_DATES_ENABLED", "true");
    expect(await hub()).toMatchObject({ published: { at: "2026-11-01", from: "page" }, updated: { at: "2026-11-20T10:00:00.000Z", from: "page" } });
  });
});
