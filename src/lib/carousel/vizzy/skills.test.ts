import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bucket } from "@/lib/carousel/testing/pretendBucket";
import { memoryFiles, writeSkill } from "@/lib/brandSkills/testing/skills";
import { markNotForPiece } from "@/lib/brandSkills/uses";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema, type ContentNode } from "@/lib/types/contentPlan";

// A carousel's words follow the brand's guidelines and its skills (Work tasks 86 and 90), over the real stores, with a pretend database and model.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
vi.mock("@/lib/plans/brandAccess", () => ({ brandCanUse: async () => true }));
vi.mock("@/lib/search/writeThrough", () => ({ indexPlanAfterSave: vi.fn() }));
vi.mock("firebase-admin/app", async () => (await import("@/lib/carousel/testing/pretendBucket")).app);
vi.mock("firebase-admin/storage", async () => (await import("@/lib/carousel/testing/pretendBucket")).storage);
// How a slide is painted has its own tests (files.test.ts), and takes most of a second.
vi.mock("@/lib/carousel/draw/paint", async () => {
  const painted = await sharp({ create: { width: 216, height: 270, channels: 3, background: "#ffffff" } }).png().toBuffer();
  return { paintSlide: async () => painted };
});

const { draftCarousel } = await import("./draft");
const { changeCarousel } = await import("./change");

const T = "2026-12-01T09:00:00.000Z";
const ctx = { tenantId: "ten_A", region: "us", source: "capability", role: "member" } as unknown as TenantContext;
const theirs: TenantContext = { ...ctx, tenantId: "ten_B" };
const db = () => store.db as FakeFirestore;
const place = { workspaceId: "ws_1", planId: "plan_1", nodeId: "hub" };
const node = () => {
  const raw = db().raw("workspaces/ws_1/content_plans", "plan_1") as { graph: { nodes: ContentNode[] }; "graph.nodes"?: ContentNode[] };
  return (raw["graph.nodes"] ?? raw.graph.nodes)[0]!;
};
const seedPost = (more: object = {}) =>
  db().seed("workspaces/ws_1/content_plans", "plan_1", ContentPlanSchema.parse({
    id: "plan_1", tenantId: "ten_A", workspaceId: "ws_1", name: "Spring loaves", strategy: { objective: "brand_visibility" }, scope: {}, knowledge: {}, topology: { hubChannel: "linkedin" },
    graph: { nodes: [{ id: "hub", type: "hub", channel: "linkedin", role: "LinkedIn post", position: { x: 0, y: 0 }, brief: "Say when to order", body: "We bake 310 loaves a day. Order by Friday.", status: "generated", ...more }], edges: [] }, createdAt: T, updatedAt: T,
  }));
const skill = (name: string, instructions: string, who = ctx) => writeSkill(who, { name, jobs: ["posts"], instructions }, { db: db(), files: memoryFiles() });

const slide = (more: object) => ({ kind: "words", headline: "We knead by hand.", line: "", points: [], figures: [], ask: "", screens: [], ...more });
const STORY = JSON.stringify({ title: "A day", slides: [slide({ kind: "cover", headline: "Your bread was *up before you.*" }), slide({}), slide({ headline: "Then we wait." }), slide({ headline: "Then we bake." }), slide({ kind: "close", headline: "Fresh tomorrow.", ask: "Order by Friday." })] });
const says = { pick: "" as string | null };
const isPick = (prompt: string) => prompt.startsWith("A brand's team wrote skills");
const ask = vi.fn(async (prompt: string, _options?: unknown) => (isPick(prompt) ? says.pick : prompt.startsWith("Write a LinkedIn carousel") ? STORY : prompt.startsWith("You look over") ? `{"slides":[]}` : JSON.stringify(slide({ headline: "We knead every loaf." }))));
const picks = () => ask.mock.calls.map(([prompt]) => prompt).filter(isPick);
const written = () => ask.mock.calls.map(([prompt]) => prompt).filter((prompt) => /^(Write a LinkedIn carousel|This is one slide)/.test(prompt)).at(-1)!;
const deps = { ask: ask as never, knowledge: async () => null, counted: vi.fn(async () => undefined) as never };
const draft = async (more: object = {}) => {
  const made = await draftCarousel(ctx, { workspace: { id: "ws_1" }, planId: "plan_1", nodeId: "hub", ask: "Show a day", ...more }, deps);
  if (!made.ok) throw new Error(made.error);
  return made.value;
};
const change = async () => {
  const made = await changeCarousel(ctx, { workspace: { id: "ws_1" }, planId: "plan_1", nodeId: "hub", change: { what: "words", slide: 2, ask: "Say every loaf" } }, deps);
  if (!made.ok) throw new Error(made.error);
  return made.value;
};

beforeEach(() => {
  for (const name of ["BRAND_SKILLS_ENABLED", "BRAND_SKILLS_WRITERS_ENABLED"]) vi.stubEnv(name, "true");
  vi.stubEnv("EMAIL_ASSET_BUCKET", "example-assets");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  says.pick = `{"pieces":[{"piece":1,"skills":[1]}]}`;
  ask.mockClear();
  bucket.empty();
  store.db = new FakeFirestore();
  seedBrand(db(), "ten_A", { tenantName: "Crumbwick" });
  seedBrand(db(), "ten_B", { tenantName: "Elsewhere" });
  db().seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_A", name: "Bakery news" });
  seedPost();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a carousel and the brand's skills", () => {
  it("follows the one that fits, keeps which with the post, and never sees another brand's", async () => {
    await skill("Their carousels", "Shout.", theirs);
    const id = await skill("Our carousels", "End on: See you at the counter.");
    const { skills, carousel } = await draft();
    expect(written()).toContain("End on: See you at the counter.");
    expect(ask.mock.calls.map(([prompt]) => prompt).join()).not.toMatch(/Their carousels|Shout\./);
    for (const words of ["A LinkedIn carousel", "Spring loaves", "Show a day", "Say when to order"]) expect(picks()[0]).toContain(words);
    expect(picks()[0]).not.toContain("310 loaves");
    expect(skills).toMatchObject({ used: [{ skillId: id, version: 1, name: "Our carousels", useId: expect.stringMatching(/^bsu_/) }], unread: false, ask: "Show a day" });
    expect(carousel.slides).toHaveLength(5);
    expect(node().carouselSkills).toEqual(skills);
    expect(db().dump("brand_skill_uses")).toMatchObject([{ job: "posts", by: "writer", skillId: id }]);
  });

  it("goes by the words of a post that has no brief", async () => {
    await skill("Our carousels", "End on: See you at the counter.");
    seedPost({ brief: "" });
    await draft();
    expect(picks()[0]).toContain("The post: We bake 310 loaves a day.");
  });

  it("follows the same ones when a slide is changed, without choosing again, also after the post's words were", async () => {
    await skill("Our carousels", "End on: See you at the counter.");
    await draft();
    const { carousel, carouselSkills } = node();
    seedPost({ body: "We bake 320 loaves a day.", carousel, carouselSkills });
    expect((await change()).skills).toEqual({ names: ["Our carousels"], unread: false });
    expect(written()).toMatch(/^This is one slide/);
    expect(written()).toContain("End on: See you at the counter.");
    expect(picks()).toHaveLength(1);
    expect(node().carouselSkills).toMatchObject({ used: [{ name: "Our carousels" }] });
    expect(db().dump("brand_skill_uses")).toHaveLength(1);
  });

  it("leaves out one that somebody said isn't for the slides, and not one that only isn't for the post", async () => {
    const id = await skill("Our carousels", "End on: See you at the counter.");
    await draft();
    expect(await markNotForPiece(ctx, id, null, { ...place, part: "carousel" }, { db: db() })).toMatchObject({ ok: true });
    expect((await change()).skills).toEqual({ names: [], unread: false });
    await draft({ replace: true });
    expect(written()).not.toContain("See you at the counter");
    expect(node().carouselSkills).toMatchObject({ used: [], not: [id] });
    seedPost({ skills: { not: [id] } });
    expect((await draft()).skills).toMatchObject({ used: [{ skillId: id }] });
  });

  it("goes by the change that is asked for when the slides were made by hand", async () => {
    await skill("Our carousels", "End on: See you at the counter.");
    await draft();
    seedPost({ carousel: node().carousel, carouselSkills: { not: ["bs_other"], ask: "" } });
    await change();
    expect(picks().at(-1)).toContain("Say every loaf");
  });

  it("is written without them when they can't be checked, and says so", async () => {
    await skill("Our carousels", "End on: See you at the counter.");
    says.pick = null;
    expect((await draft()).skills).toMatchObject({ used: [], unread: true });
    expect(node().carousel!.slides).toHaveLength(5);
    expect((await change()).skills).toEqual({ names: [], unread: true });
  });

  it("reads and keeps nothing with the switch off", async () => {
    await skill("Our carousels", "End on: See you at the counter.");
    vi.stubEnv("BRAND_SKILLS_WRITERS_ENABLED", "false");
    expect((await draft()).skills).toBeNull();
    expect([picks(), node()]).toEqual([[], expect.not.objectContaining({ carouselSkills: expect.anything() })]);
    expect(written()).not.toMatch(/skill/i);
    expect(await change()).not.toHaveProperty("skills");
  });
});

describe("a carousel and the brand's guidelines", () => {
  it("follows their tone, do's and don'ts beside the brand voice, in the slides and in a change to one", async () => {
    seedBrand(db(), "ten_A", { tenantName: "Crumbwick", brandVoice: { summary: "Warm", donts: ["Say artisan"] }, brandKit: { tone: "Cheeky", voice: "Like a neighbour", dos: ["Name the loaf", " "], donts: ["Use capitals"], palette: [{ hex: "#112233" }] } });
    await draft();
    const all = ["Don't: Say artisan", "<guidelines>\nTone: Cheeky\nVoice: Like a neighbour\nDo: Name the loaf\nDon't: Use capitals\n</guidelines>"];
    for (const words of all) expect(written()).toContain(words);
    await change();
    expect(written()).toMatch(/^This is one slide/);
    for (const words of all) expect(written()).toContain(words);
  });
});
